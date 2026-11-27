import React, { useState, useRef, useCallback } from 'react';
import axios from 'axios';
import './ImportacionAdmin.css';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:1337';
const conversionKey = item => `${item.documentId}:${item.destinoIdOriginal}:${item.varianteId}`;

// ─── Componente principal ──────────────────────────────────────────────────────
export default function ImportacionAdmin() {
  // Auth state
  const [token, setToken] = useState(() => localStorage.getItem('admin_jwt') || '');
  const [authError, setAuthError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Login form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  // Upload state
  const [archivo, setArchivo] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [progreso, setProgreso] = useState(0);

  // Modal de IDs duplicados (MODO ALTA)
  const [modalDuplicados, setModalDuplicados] = useState(null); // null | { duplicados: [{id_original, nombre}] }

  // Modal de Taxonomía Vacía
  const [modalTaxonomia, setModalTaxonomia] = useState(null); // null | { categorias, subcategorias, tipos }
  const [cargandoTaxonomia, setCargandoTaxonomia] = useState(false);
  const [eliminandoItem, setEliminandoItem] = useState(null); // id del ítem siendo eliminado

  // Productos padre viejos convertidos en variantes
  const [padresEliminados, setPadresEliminados] = useState([]);
  const [eliminandoPadres, setEliminandoPadres] = useState(false);
  const [errorEliminarPadres, setErrorEliminarPadres] = useState('');
  const [confirmandoConversion, setConfirmandoConversion] = useState('');
  const [errorConversion, setErrorConversion] = useState('');

  // Verificación state
  const [verificando, setVerificando] = useState(false);
  const [verificacionRes, setVerificacionRes] = useState(null);

  const fileInputRef = useRef(null);

  // ─── Autenticación ───────────────────────────────────────────────────────────
  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setLoginLoading(true);

    try {
      const res = await axios.post(`${API_URL}/api/importacion-admin/login`, {
        identifier: email,
        password,
      });

      const jwt = res.data?.jwt;
      if (!jwt) throw new Error('Respuesta inesperada del servidor.');

      localStorage.setItem('admin_jwt', jwt);
      setToken(jwt);
    } catch (err) {
      const msg = err.response?.data?.error?.message || err.message || 'Error de conexión';
      setAuthError(msg === 'Invalid identifier or password'
        ? 'Email o contraseña incorrectos.'
        : msg);
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('admin_jwt');
    setToken('');
    setArchivo(null);
    setResultado(null);
    setUploadError('');
    setVerificacionRes(null);
  };

  // ─── Drag & Drop ─────────────────────────────────────────────────────────────
  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setDragging(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragging(false);
  }, []);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (confirmandoConversion || eliminandoPadres || uploading) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) validarYSetArchivo(dropped);
  };

  const validarYSetArchivo = (file) => {
    if (confirmandoConversion || eliminandoPadres || uploading) return;
    setResultado(null);
    setUploadError('');
    if (!file.name.endsWith('.xlsx')) {
      setUploadError('Solo se aceptan archivos .xlsx (Plantilla_Marybe).');
      return;
    }
    setArchivo(file);
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) validarYSetArchivo(file);
  };

  // ─── Importación ─────────────────────────────────────────────────────────────
  const handleImportar = async () => {
    if (!archivo || confirmandoConversion || eliminandoPadres) return;
    setUploading(true);
    setUploadError('');
    setResultado(null);
    setPadresEliminados([]);
    setErrorEliminarPadres('');
    setErrorConversion('');
    setProgreso(0);

    const formData = new FormData();
    formData.append('archivo', archivo);

    try {
      const res = await axios.post(
        `${API_URL}/api/importacion-admin/upload`,
        formData,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'multipart/form-data',
          },
          onUploadProgress: (evt) => {
            if (evt.total) {
              setProgreso(Math.round((evt.loaded / evt.total) * 100));
            }
          },
        }
      );

      setResultado(res.data);
      setArchivo(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      // MODO ALTA: IDs duplicados (409 Conflict) → mostrar modal
      if (err.response?.status === 409 && err.response?.data?.errorModoAlta) {
        setModalDuplicados({ duplicados: err.response.data.duplicados || [] });
      } else if (err.response?.status === 401 || err.response?.status === 403) {
        handleLogout();
        setAuthError(
          err.response?.status === 403
            ? 'Tu usuario no tiene permisos de importación. Contactá al desarrollador.'
            : 'Sesión expirada. Iniciá sesión nuevamente.'
        );
      } else {
        const msg = err.response?.data?.error?.message || err.message || 'Error al importar';
        setUploadError(msg);
      }
    } finally {
      setUploading(false);
    }
  };

  const handleConfirmarConversion = async (conversion) => {
    setConfirmandoConversion(conversionKey(conversion));
    setErrorConversion('');
    try {
      const res = await axios.post(`${API_URL}/api/importacion-admin/confirmar-conversion`,
        { confirmar: true, conversion }, { headers: { Authorization: `Bearer ${token}` } });
      setResultado(prev => prev ? ({ ...prev, datos: { ...prev.datos,
        conversionesPendientes: prev.datos.conversionesPendientes.filter(item => conversionKey(item) !== conversionKey(conversion)),
        padresConvertidos: [...(prev.datos.padresConvertidos || []).filter(item => item.documentId !== conversion.documentId), res.data.conversion],
      } }) : prev);
    } catch (err) {
      setErrorConversion(err.response?.data?.error?.message || err.message || 'No se pudo confirmar la conversión.');
    } finally {
      setConfirmandoConversion('');
    }
  };

  const handleEliminarPadresMigrados = async (documentIds) => {
    if (!Array.isArray(documentIds) || documentIds.length === 0) return;
    setEliminandoPadres(true);
    setErrorEliminarPadres('');
    try {
      const res = await axios.post(
        `${API_URL}/api/importacion-admin/eliminar-padres-migrados`,
        { documentIds, recibos: Object.fromEntries(documentIds.map(id => [id,
          resultado.datos.padresConvertidos.find(item => item.documentId === id)?.reciboEliminacion,
        ])) },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const idsOk = (res.data?.eliminados || []).map(item => item.documentId);
      if (idsOk.length > 0) {
        setPadresEliminados(prev => Array.from(new Set([...prev, ...idsOk])));
      }
      if (res.data?.errores?.length > 0) {
        setErrorEliminarPadres(
          res.data.errores.map(e => `${e.documentId}: ${e.mensaje}`).join(' · ')
        );
      }
    } catch (err) {
      setErrorEliminarPadres(err.response?.data?.error?.message || err.message || 'No se pudieron eliminar los productos viejos.');
    } finally {
      setEliminandoPadres(false);
    }
  };

  // ─── Taxonomía Vacía ─────────────────────────────────────────────────────────
  const handleAbrirTaxonomia = async () => {
    setCargandoTaxonomia(true);
    try {
      const res = await axios.get(`${API_URL}/api/importacion-admin/taxonomia-vacia`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setModalTaxonomia(res.data);
    } catch (err) {
      if (err.response?.status === 401) {
        handleLogout();
        setAuthError('Sesión expirada. Iniciá sesión nuevamente.');
      } else {
        alert('Error al cargar taxonomía: ' + (err.response?.data?.error?.message || err.message));
      }
    } finally {
      setCargandoTaxonomia(false);
    }
  };

  const handleEliminarTaxonomia = async (tipo, item) => {
    const itemId = `${tipo}-${item.id}`;
    setEliminandoItem(itemId);
    try {
      let url;
      if (tipo === 'categoria') {
        url = `${API_URL}/api/importacion-admin/categoria/${item.id}`;
      } else if (tipo === 'subcategoria') {
        url = `${API_URL}/api/importacion-admin/subcategoria/${item.categoriaId}/${item.id}`;
      } else if (tipo === 'tipo') {
        url = `${API_URL}/api/importacion-admin/tipo/${item.categoriaId}/${item.subcatId}/${item.id}`;
      }

      await axios.delete(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      // Actualizar el estado local eliminando el ítem borrado
      setModalTaxonomia((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          categorias: tipo === 'categoria'
            ? prev.categorias.filter((c) => c.id !== item.id)
            : prev.categorias,
          subcategorias: tipo === 'subcategoria'
            ? prev.subcategorias.filter((s) => s.id !== item.id)
            : prev.subcategorias,
          tipos: tipo === 'tipo'
            ? prev.tipos.filter((t) => t.id !== item.id)
            : prev.tipos,
          total: (prev.total || 1) - 1,
        };
      });
    } catch (err) {
      alert('Error al eliminar: ' + (err.response?.data?.error?.message || err.message));
    } finally {
      setEliminandoItem(null);
    }
  };

  // ─── Verificación de Precios ─────────────────────────────────────────────────
  const handleVerificarPrecios = async () => {
    setVerificando(true);
    setVerificacionRes(null);
    try {
      const res = await axios.get(`${API_URL}/api/importacion-admin/verificar-precios`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setVerificacionRes(res.data);
    } catch (err) {
      if (err.response?.status === 401) {
        handleLogout();
        setAuthError('Sesión expirada. Iniciá sesión nuevamente.');
      } else {
        alert('Error al verificar precios: ' + (err.response?.data?.error?.message || err.message));
      }
    } finally {
      setVerificando(false);
    }
  };

  // ─── Render: Login ────────────────────────────────────────────────────────────
  if (!token) {
    return (
      <div className="ia-wrapper">
        {/* Partículas de fondo */}
        <div className="ia-bg-particles">
          {[...Array(12)].map((_, i) => (
            <div key={i} className={`ia-particle ia-particle--${i + 1}`} />
          ))}
        </div>

        <div className="ia-login-card">
          <div className="ia-login-brand">
            <div className="ia-brand-icon">
              <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
                <path d="M24 4L44 14V34L24 44L4 34V14L24 4Z" stroke="currentColor" strokeWidth="2" fill="none" />
                <path d="M24 12L36 18V30L24 36L12 30V18L24 12Z" fill="currentColor" opacity="0.2" />
                <path d="M24 20L30 23V29L24 32L18 29V23L24 20Z" fill="currentColor" />
              </svg>
            </div>
            <h1 className="ia-brand-title">Marybe</h1>
            <p className="ia-brand-sub">Panel de Importación</p>
          </div>

          <form className="ia-login-form" onSubmit={handleLogin} noValidate>
            <div className="ia-field">
              <label htmlFor="admin-email" className="ia-label">Email administrador</label>
              <div className="ia-input-wrap">
                <span className="ia-input-icon" aria-hidden="true">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" /><path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" /></svg>
                </span>
                <input
                  id="admin-email"
                  type="email"
                  className="ia-input"
                  placeholder="admin@marybe.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
            </div>

            <div className="ia-field">
              <label htmlFor="admin-password" className="ia-label">Contraseña</label>
              <div className="ia-input-wrap">
                <span className="ia-input-icon" aria-hidden="true">
                  <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5 9V7a7 7 0 0114 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" /></svg>
                </span>
                <input
                  id="admin-password"
                  type={showPass ? 'text' : 'password'}
                  className="ia-input"
                  placeholder="••••••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="ia-show-pass"
                  onClick={() => setShowPass(p => !p)}
                  aria-label={showPass ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPass
                    ? <svg viewBox="0 0 20 20" fill="currentColor"><path d="M10 12a2 2 0 100-4 2 2 0 000 4z" /><path fillRule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd" /></svg>
                    : <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.943 14.478 3 10 3a9.958 9.958 0 00-4.512 1.074l-1.78-1.781zm4.261 4.26l1.514 1.515a2.003 2.003 0 012.45 2.45l1.514 1.514a4 4 0 00-5.478-5.478z" clipRule="evenodd" /><path d="M12.454 16.697L9.75 13.992a4 4 0 01-3.742-3.741L2.335 6.578A9.98 9.98 0 00.458 10c1.274 4.057 5.064 7 9.542 7 .847 0 1.669-.105 2.454-.303z" /></svg>
                  }
                </button>
              </div>
            </div>

            {authError && (
              <div className="ia-alert ia-alert--error" role="alert">
                <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                {authError}
              </div>
            )}

            <button
              id="btn-login-admin"
              type="submit"
              className="ia-btn ia-btn--primary"
              disabled={loginLoading || !email || !password}
            >
              {loginLoading
                ? <><span className="ia-spinner" aria-hidden="true" /> Iniciando sesión...</>
                : 'Iniciar sesión'}
            </button>
          </form>

          <p className="ia-login-hint">
            Acceso restringido · Solo administradores
          </p>
        </div>
      </div>
    );
  }

  // ─── Render: Panel de Importación ────────────────────────────────────────────
  return (
    <>
    <div className="ia-wrapper">
      <div className="ia-bg-particles">
        {[...Array(12)].map((_, i) => (
          <div key={i} className={`ia-particle ia-particle--${i + 1}`} />
        ))}
      </div>

      <div className="ia-panel">
        {/* Header */}
        <header className="ia-panel-header">
          <div className="ia-panel-brand">
            <div className="ia-brand-icon ia-brand-icon--sm">
              <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
                <path d="M24 4L44 14V34L24 44L4 34V14L24 4Z" stroke="currentColor" strokeWidth="2" fill="none" />
                <path d="M24 20L30 23V29L24 32L18 29V23L24 20Z" fill="currentColor" />
              </svg>
            </div>
            <div>
              <h1 className="ia-panel-title">Panel de Importación</h1>
              <p className="ia-panel-sub">Marybe · Administración de Catálogo</p>
            </div>
          </div>
        </header>

        {/* Info card */}
        <div className="ia-info-card">
          <div className="ia-info-icon" aria-hidden="true">
            <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" /></svg>
          </div>
          <div className="ia-info-text">
            <strong>¿Cómo funciona?</strong>
            <span>Subí la <code>Plantilla_Marybe.xlsx</code> completada. Los productos nuevos se agregarán y los existentes se actualizarán automáticamente sin borrar nada.</span>
          </div>
        </div>

        {/* Zona de carga */}
        <div
          id="dropzone-excel"
          className={`ia-dropzone ${dragging ? 'ia-dropzone--dragging' : ''} ${archivo ? 'ia-dropzone--has-file' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => !archivo && fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          aria-label="Zona de carga de archivo Excel"
          onKeyDown={(e) => e.key === 'Enter' && !archivo && fileInputRef.current?.click()}
        >
          <input
            ref={fileInputRef}
            id="input-excel"
            type="file"
            disabled={uploading || !!confirmandoConversion || eliminandoPadres}
            accept=".xlsx"
            className="ia-file-input"
            onChange={handleFileChange}
            aria-label="Seleccionar archivo Excel"
          />

          {archivo ? (
            <div className="ia-file-preview">
              <div className="ia-file-icon" aria-hidden="true">
                <svg viewBox="0 0 48 48" fill="none">
                  <rect x="8" y="4" width="32" height="40" rx="4" fill="currentColor" opacity="0.15" />
                  <rect x="8" y="4" width="32" height="40" rx="4" stroke="currentColor" strokeWidth="2" />
                  <path d="M16 16h8M16 22h16M16 28h12M16 34h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <path d="M30 4v10h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </div>
              <div className="ia-file-info">
                <span className="ia-file-name">{archivo.name}</span>
                <span className="ia-file-size">{(archivo.size / 1024).toFixed(1)} KB</span>
              </div>
              <button
                id="btn-quitar-archivo"
                type="button"
                className="ia-btn-remove"
                onClick={(e) => { e.stopPropagation(); setArchivo(null); setUploadError(''); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                aria-label="Quitar archivo"
              >
                <svg viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
              </button>
            </div>
          ) : (
            <div className="ia-dropzone-prompt">
              <div className="ia-drop-icon" aria-hidden="true">
                <svg viewBox="0 0 64 64" fill="none">
                  <path d="M32 8v32M20 28l12-20 12 20" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M12 44v8a4 4 0 004 4h32a4 4 0 004-4v-8" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              </div>
              <p className="ia-drop-title">
                {dragging ? '¡Soltá el archivo acá!' : 'Arrastrá tu Excel o hacé clic'}
              </p>
              <p className="ia-drop-sub">Solo archivos <strong>.xlsx</strong> · Plantilla_Marybe</p>
            </div>
          )}
        </div>

        {/* Barra de progreso */}
        {uploading && (
          <div className="ia-progress-wrap" role="status" aria-label="Subiendo archivo">
            <div className="ia-progress-label">
              <span>Procesando importación...</span>
              <span>{progreso}%</span>
            </div>
            <div className="ia-progress-bar">
              <div className="ia-progress-fill" style={{ width: `${progreso}%` }} />
            </div>
          </div>
        )}

        {/* Error de upload */}
        {uploadError && (
          <div className="ia-alert ia-alert--error" role="alert">
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
            {uploadError}
          </div>
        )}

        {/* Resultado */}
        {resultado && (
          <div className="ia-resultado" role={resultado.parcial || resultado.ok === false ? 'alert' : 'status'}>
            <div className="ia-resultado-header">
              <svg className={`ia-resultado-icon ${resultado.parcial || resultado.ok === false ? 'ia-resultado-icon--warning' : 'ia-resultado-icon--ok'}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
              <h2 className="ia-resultado-title">{resultado.parcial || resultado.ok === false ? 'Importación parcial: revisá los errores' : '¡Importación exitosa!'}</h2>
            </div>
            {resultado.datos?.erroresList?.length > 0 && (
              <div className="ia-alert ia-alert--error">
                <div><strong>Productos con error:</strong></div>
                <ul>{resultado.datos.erroresList.map((error, index) => <li key={index}>{error}</li>)}</ul>
              </div>
            )}

            <div className="ia-stats-grid">
              <div className="ia-stat">
                <span className="ia-stat-value">{resultado.datos?.totalProductos ?? '—'}</span>
                <span className="ia-stat-label">Total en Excel</span>
              </div>
              <div className="ia-stat ia-stat--success">
                <span className="ia-stat-value">{resultado.datos?.creados ?? '—'}</span>
                <span className="ia-stat-label">✅ Nuevos creados</span>
              </div>
              <div className="ia-stat ia-stat--info">
                <span className="ia-stat-value">{resultado.datos?.actualizados ?? '—'}</span>
                <span className="ia-stat-label">🔄 Actualizados</span>
              </div>
              {resultado.datos?.sinCambios !== undefined && (
                <div className="ia-stat" style={{ backgroundColor: 'var(--color-bg-secondary)' }}>
                  <span className="ia-stat-value">{resultado.datos.sinCambios}</span>
                  <span className="ia-stat-label">⏩ Sin cambios</span>
                </div>
              )}
              <div className="ia-stat ia-stat--danger">
                <span className="ia-stat-value">{resultado.datos?.errores ?? '—'}</span>
                <span className="ia-stat-label">❌ Con error</span>
              </div>
              {(resultado.datos?.productosSinId > 0) && (
                <div className="ia-stat ia-stat--warning">
                  <span className="ia-stat-value">{resultado.datos.productosSinId}</span>
                  <span className="ia-stat-label">⚠️ Prod. sin ID</span>
                </div>
              )}
              {(resultado.datos?.variantesOmitidasSinPadre > 0 || resultado.datos?.variantesOmitidasSinId > 0) && (
                <div className="ia-stat ia-stat--warning">
                  <span className="ia-stat-value">{(resultado.datos.variantesOmitidasSinPadre || 0) + (resultado.datos.variantesOmitidasSinId || 0)}</span>
                  <span className="ia-stat-label">⚠️ Var. ignoradas</span>
                </div>
              )}
            </div>

            <p className="ia-resultado-time">
              Tiempo total: <strong>{resultado.datos?.tiempoSegundos}s</strong>
            </p>

            {resultado.datos?.conversionesPendientes?.length > 0 && (
              <section className="ia-migrados" aria-label="Revisar conversiones">
                <h4 className="ia-migrados-title">Revisar conversión de productos a variantes</h4>
                <p className="ia-migrados-desc">La importación no copió estas fotos. Revisá el origen y el destino antes de confirmar cada conversión. El producto viejo se conserva hasta que elijas eliminarlo.</p>
                {errorConversion && <p role="alert" className="ia-migrados-error">{errorConversion}</p>}
                <ul className="ia-migrados-list">
                  {resultado.datos.conversionesPendientes.map(item => {
                    const photoUrl = item.portada?.formats?.small?.url || item.portada?.url;
                    return (
                      <li key={conversionKey(item)} className="ia-migrados-item">
                        {photoUrl && <img className="ia-conversion-foto" src={new URL(photoUrl, API_URL).href} alt={`Foto a copiar de ${item.nombre}`} loading="lazy" />}
                        <div className="ia-migrados-info">
                          <strong>Origen: {item.nombre} (ID {item.id_original})</strong>
                          <span>SKU origen: {item.sku || 'Sin SKU'}</span>
                          <strong>Destino: {item.destinoNombre} (ID {item.destinoIdOriginal})</strong>
                          <span>Variante {item.varianteId} · SKU {item.varianteSku || 'Sin SKU'} · {item.volumen || 'Sin tamaño'} · {item.color || 'Sin color'}</span>
                        </div>
                        <div className="ia-conversion-acciones">
                          <button type="button" className="ia-migrados-btn" disabled={!!confirmandoConversion || !photoUrl || eliminandoPadres} onClick={() => handleConfirmarConversion(item)}>
                            {confirmandoConversion === conversionKey(item) ? 'Copiando foto...' : 'Confirmar conversión y copiar foto'}
                          </button>
                          <button type="button" className="ia-migrados-btn" disabled={!!confirmandoConversion} onClick={() => setResultado(prev => ({ ...prev, datos: { ...prev.datos,
                            conversionesPendientes: prev.datos.conversionesPendientes.filter(c => conversionKey(c) !== conversionKey(item)),
                          } }))}>Descartar</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {resultado.datos?.padresConvertidos?.length > 0 && (() => {
              const pendientes = resultado.datos.padresConvertidos.filter(
                item => !padresEliminados.includes(item.documentId) &&
                  !resultado.datos.conversionesPendientes?.some(c => c.documentId === item.documentId)
              );
              return (
                <div className="ia-migrados">
                  <div className="ia-migrados-header">
                    <h4 className="ia-migrados-title">
                      🖼️ Productos padre pasados a variantes ({resultado.datos.padresConvertidos.length})
                    </h4>
                    {pendientes.length > 1 && (
                      <button
                        type="button"
                        className="ia-migrados-btn ia-migrados-btn--bulk"
                        disabled={eliminandoPadres || !!confirmandoConversion}
                        onClick={() => handleEliminarPadresMigrados(pendientes.map(i => i.documentId))}
                      >
                        {eliminandoPadres ? 'Eliminando...' : `Eliminar todos los viejos (${pendientes.length})`}
                      </button>
                    )}
                  </div>
                  <p className="ia-migrados-desc">
                    Las variantes ya conservaron la portada del producto padre en la Media Library. Podés eliminar el producto padre viejo acá mismo:
                  </p>
                  {errorEliminarPadres && (
                    <p role="alert" className="ia-migrados-error">
                      {errorEliminarPadres}
                    </p>
                  )}
                  <ul className="ia-migrados-list">
                    {resultado.datos.padresConvertidos.map((item) => {
                      const eliminado = padresEliminados.includes(item.documentId);
                      return (
                        <li
                          key={item.documentId}
                          className={`ia-migrados-item${eliminado ? ' ia-migrados-item--eliminado' : ''}`}
                        >
                          <div className="ia-migrados-info">
                            <div className="ia-migrados-name-row">
                              <strong className="ia-migrados-name">{item.nombre || item.id_original}</strong>
                              {item.portadaHeredada && (
                                <span className="ia-migrados-badge">Portada heredada</span>
                              )}
                            </div>
                            <span className="ia-migrados-meta">
                              ID {item.id_original}{item.sku ? ` · SKU ${item.sku}` : ''}
                            </span>
                            <span className="ia-migrados-dest">
                              → Variante en {item.destinoNombre || item.destinoIdOriginal} (ID {item.destinoIdOriginal})
                            </span>
                          </div>
                          {eliminado ? (
                            <span className="ia-migrados-done">✅ Eliminado</span>
                          ) : (
                            <button
                              type="button"
                              className="ia-migrados-btn"
                              disabled={eliminandoPadres || !!confirmandoConversion || resultado.datos.conversionesPendientes?.some(c => c.documentId === item.documentId)}
                              onClick={() => handleEliminarPadresMigrados([item.documentId])}
                            >
                              Eliminar viejo
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })()}

            {resultado.datos?.log?.length > 0 && (
              <div className="ia-console-wrap">
                <div className="ia-console-header">
                  <span className="ia-console-dot"></span>
                  <span className="ia-console-dot"></span>
                  <span className="ia-console-dot"></span>
                  <span className="ia-console-title">Diagnóstico de importación</span>
                </div>
                <div className="ia-console">
                  {resultado.datos.log.map((line, i) => {
                    const isError = line.includes('❌');
                    const isWarning = line.includes('⚠️') || line.includes('🟡') || line.includes('IGNORAD');
                    const isSuccess = line.includes('✅');
                    return (
                      <div key={i} className={`ia-console-line ${isError ? 'ia-line-error' : ''} ${isWarning ? 'ia-line-warn' : ''} ${isSuccess ? 'ia-line-success' : ''}`}>
                        {line}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Botón principal */}
        <button
          id="btn-importar-excel"
          type="button"
          className="ia-btn ia-btn--primary ia-btn--full"
          onClick={handleImportar}
          disabled={!archivo || uploading || !!confirmandoConversion || eliminandoPadres}
        >
          {uploading
            ? <><span className="ia-spinner" aria-hidden="true" /> Importando productos...</>
            : <>
              <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM6.293 6.707a1 1 0 010-1.414l3-3a1 1 0 011.414 0l3 3a1 1 0 01-1.414 1.414L11 5.414V13a1 1 0 11-2 0V5.414L7.707 6.707a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg>
              Importar Productos al Catálogo
            </>
          }
        </button>

        {/* Botón Limpiar Taxonomía */}
        <button
          id="btn-limpiar-taxonomia"
          type="button"
          className="ia-btn ia-btn--full"
          style={{
            marginTop: '0.75rem',
            border: '2px solid #f59e0b',
            backgroundColor: '#fffbeb',
            color: '#92400e',
            fontWeight: '600',
            transition: 'all 0.18s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = '#fef3c7';
            e.currentTarget.style.transform = 'translateY(-1px)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = '#fffbeb';
            e.currentTarget.style.transform = 'translateY(0)';
          }}
          onClick={handleAbrirTaxonomia}
          disabled={cargandoTaxonomia || uploading}
        >
          {cargandoTaxonomia ? (
            <><span className="ia-spinner" aria-hidden="true" /> Detectando elementos vacíos...</>
          ) : (
            <>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px' }}>
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14H6L5 6" />
                <path d="M10 11v6M14 11v6" />
                <path d="M9 6V4h6v2" />
              </svg>
              Detectar y Limpiar Taxonomía Vacía
            </>
          )}
        </button>

        {/* Botón secundario para verificación */}
        <button
          type="button"
          className="ia-btn ia-btn--full"
          style={{
            display: 'none',
            marginTop: '1rem',
            border: '2px solid #3B82F6',
            backgroundColor: '#EFF6FF',
            color: '#1D4ED8',
            fontWeight: '600',
            boxShadow: '0 4px 6px -1px rgba(59, 130, 246, 0.1), 0 2px 4px -1px rgba(59, 130, 246, 0.06)'
          }}
          onMouseEnter={(e) => {
            if (!verificando && !uploading) {
              e.currentTarget.style.backgroundColor = '#DBEAFE';
              e.currentTarget.style.transform = 'translateY(-1px)';
            }
          }}
          onMouseLeave={(e) => {
            if (!verificando && !uploading) {
              e.currentTarget.style.backgroundColor = '#EFF6FF';
              e.currentTarget.style.transform = 'translateY(0)';
            }
          }}
          onClick={handleVerificarPrecios}
          disabled={verificando || uploading}
        >
          {verificando ? (
            <><span className="ia-spinner" aria-hidden="true" /> Verificando Integridad de la Web...</>
          ) : (
            <>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px' }}>
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
              Auditar Precios Web vs Excel
            </>
          )}
        </button>

        {/* Modal/Resultado de Verificación */}
        {verificacionRes && (
          <div className="ia-resultado" style={{ marginTop: '1rem', backgroundColor: '#F0F9FF', border: '1px solid #BAE6FD' }}>
            <h3 style={{ marginTop: 0, color: '#0369A1' }}>Resultado de Verificación</h3>
            <p>Se revisaron <strong>{verificacionRes.totalRevisados}</strong> productos con variantes.</p>

            {verificacionRes.erroresCriticos === 0 ? (
              <div className="ia-stat ia-stat--success" style={{ margin: '1rem 0', backgroundColor: '#000000', border: '1px solid #16A34A', padding: '1.25rem' }}>
                <span className="ia-stat-label" style={{ fontSize: '0.9rem', color: '#86efac' }}>
                  ✅ Base de datos 100% íntegra. Todo se exportará al Excel perfectamente.
                </span>
              </div>
            ) : (
              <div className="ia-stat ia-stat--danger" style={{ margin: '1rem 0' }}>
                <span className="ia-stat-value">{verificacionRes.erroresCriticos}</span>
                <span className="ia-stat-label">❌ Errores Críticos (Desincronizados)</span>
              </div>
            )}

            {verificacionRes.variacionesDiferentes > 0 && (
              <p style={{ fontSize: '0.875rem', color: '#64748B' }}>
                Hay {verificacionRes.variacionesDiferentes} variantes que tienen precios distintos, pero son válidas (ej. porque tienen distinto volumen o color).
              </p>
            )}

            {verificacionRes.detalles?.length > 0 && (
              <div className="ia-console-wrap" style={{ marginTop: '1rem' }}>
                <div className="ia-console-header">
                  <span className="ia-console-dot"></span>
                  <span className="ia-console-dot"></span>
                  <span className="ia-console-dot"></span>
                  <span className="ia-console-title">Detalle de Discrepancias Críticas</span>
                </div>
                <div className="ia-console">
                  {verificacionRes.detalles.map((d, i) => (
                    <div key={i} className="ia-console-line ia-line-error">
                      <strong>[ID: {d.id_original}] {d.nombre}</strong><br />
                      Precio Prod: {d.precio_producto || 'Vacío (null)'} | Precio Variante: {d.precio_variante}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <button className="ia-btn ia-btn--ghost" onClick={() => setVerificacionRes(null)} style={{ marginTop: '1rem', color: '#0369A1', borderColor: '#BAE6FD' }}>
              Cerrar Reporte
            </button>
          </div>
        )}
      </div>
    </div>

    {/* ─── Modal de IDs Duplicados (MODO ALTA) ─────────────────────────────── */}
    {modalDuplicados && (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-duplicados-title"
        style={{
          position:   'fixed',
          inset:      0,
          zIndex:     1000,
          display:    'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding:    '20px',
          background: 'rgba(15, 10, 40, 0.75)',
          backdropFilter: 'blur(6px)',
          animation: 'fadeIn 0.2s ease',
        }}
        onClick={e => { if (e.target === e.currentTarget) setModalDuplicados(null); }}
      >
        <div style={{
          background:   '#fff',
          borderRadius: '20px',
          boxShadow:    '0 24px 80px rgba(0,0,0,0.35)',
          maxWidth:     '520px',
          width:        '100%',
          overflow:     'hidden',
          animation:    'slideUp 0.25s ease',
        }}>
          {/* Header */}
          <div style={{
            padding:    '24px 28px 20px',
            background: 'linear-gradient(135deg, #fef2f2, #fee2e2)',
            borderBottom: '1.5px solid #fecaca',
            display:    'flex',
            alignItems: 'center',
            gap:        '14px',
          }}>
            <div style={{
              width:        '44px',
              height:       '44px',
              borderRadius: '50%',
              background:   '#dc2626',
              display:      'flex',
              alignItems:   'center',
              justifyContent: 'center',
              flexShrink:   0,
            }}>
              <svg width="22" height="22" viewBox="0 0 20 20" fill="#fff">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd"/>
              </svg>
            </div>
            <div>
              <h2 id="modal-duplicados-title" style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#991b1b' }}>
                IDs duplicados — Importación cancelada
              </h2>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#b91c1c' }}>
                MODO ALTA: Estos IDs ya existen en el catálogo
              </p>
            </div>
          </div>

          {/* Cuerpo */}
          <div style={{ padding: '20px 28px' }}>
            <p style={{ margin: '0 0 16px', fontSize: '14px', color: '#374151', lineHeight: 1.6 }}>
              No se importó ningún producto. Cambiá los IDs marcados abajo por valores únicos que no existan en el catálogo actual:
            </p>

            <div style={{
              maxHeight:    '220px',
              overflowY:    'auto',
              border:       '1.5px solid #fecaca',
              borderRadius: '10px',
              background:   '#fef2f2',
              padding:      '8px 0',
            }}>
              {modalDuplicados.duplicados.length === 0 ? (
                <p style={{ padding: '12px 16px', margin: 0, color: '#9ca3af', fontSize: '13px' }}>
                  (Sin detalles adicionales)
                </p>
              ) : (
                modalDuplicados.duplicados.map((d, i) => (
                  <div key={i} style={{
                    display:    'flex',
                    alignItems: 'center',
                    gap:        '10px',
                    padding:    '9px 16px',
                    borderBottom: i < modalDuplicados.duplicados.length - 1 ? '1px solid #fee2e2' : 'none',
                  }}>
                    <span style={{
                      fontFamily:   'monospace',
                      fontSize:     '13px',
                      fontWeight:   700,
                      color:        '#dc2626',
                      background:   '#fee2e2',
                      padding:      '2px 8px',
                      borderRadius: '6px',
                      whiteSpace:   'nowrap',
                    }}>
                      {d.id_original}
                    </span>
                    {d.nombre && (
                      <span style={{ fontSize: '13px', color: '#6b7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {d.nombre}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>

            <p style={{ margin: '14px 0 0', fontSize: '12px', color: '#9ca3af' }}>
              💡 Tip: El último ID en uso puede orientarte para elegir el siguiente número disponible.
            </p>
          </div>

          {/* Footer */}
          <div style={{ padding: '0 28px 24px', display: 'flex', justifyContent: 'flex-end' }}>
            <button
              id="btn-cerrar-modal-duplicados"
              type="button"
              onClick={() => setModalDuplicados(null)}
              style={{
                padding:      '10px 28px',
                borderRadius: '10px',
                border:       'none',
                background:   'linear-gradient(135deg, #dc2626, #b91c1c)',
                color:        '#fff',
                fontWeight:   700,
                fontSize:     '14px',
                cursor:       'pointer',
                boxShadow:    '0 4px 12px rgba(220,38,38,0.35)',
                transition:   'filter 0.15s',
              }}
              onMouseEnter={e => { e.currentTarget.style.filter = 'brightness(1.1)'; }}
              onMouseLeave={e => { e.currentTarget.style.filter = 'none'; }}
            >
              Entendido, cerrar
            </button>
          </div>
        </div>
      </div>
    )}

    {/* ─── Modal de Taxonomía Vacía ────────────────────────────────────────────── */}
    {modalTaxonomia && (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-taxonomia-title"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
          background: 'rgba(15, 10, 40, 0.78)',
          backdropFilter: 'blur(6px)',
          animation: 'fadeIn 0.2s ease',
        }}
        onClick={e => { if (e.target === e.currentTarget) setModalTaxonomia(null); }}
      >
        <div style={{
          background: '#fff',
          borderRadius: '20px',
          boxShadow: '0 24px 80px rgba(0,0,0,0.35)',
          maxWidth: '600px',
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          animation: 'slideUp 0.25s ease',
        }}>

          {/* Header */}
          <div style={{
            padding: '22px 28px 18px',
            background: 'linear-gradient(135deg, #fffbeb, #fef3c7)',
            borderBottom: '1.5px solid #fde68a',
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            flexShrink: 0,
          }}>
            <div style={{
              width: '44px', height: '44px', borderRadius: '50%',
              background: 'linear-gradient(135deg, #f59e0b, #d97706)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0,
            }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14H6L5 6" />
                <path d="M10 11v6M14 11v6" />
                <path d="M9 6V4h6v2" />
              </svg>
            </div>
            <div style={{ flex: 1 }}>
              <h2 id="modal-taxonomia-title" style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#92400e' }}>
                Taxonomía Vacía
              </h2>
              <p style={{ margin: '3px 0 0', fontSize: '13px', color: '#b45309' }}>
                {modalTaxonomia.total === 0
                  ? '✅ No se encontraron elementos sin productos'
                  : `${modalTaxonomia.total} elemento${modalTaxonomia.total !== 1 ? 's' : ''} sin productos asignados`
                }
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalTaxonomia(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#92400e', padding: '4px', borderRadius: '6px' }}
              aria-label="Cerrar"
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
              </svg>
            </button>
          </div>

          {/* Cuerpo scrolleable */}
          <div style={{ overflowY: 'auto', padding: '20px 28px', flex: 1 }}>

            {modalTaxonomia.total === 0 ? (
              <div style={{
                textAlign: 'center', padding: '40px 20px',
                color: '#6b7280', fontSize: '14px',
              }}>
                <div style={{ fontSize: '48px', marginBottom: '12px' }}>🎉</div>
                <p style={{ margin: 0, fontWeight: 600 }}>¡Todo en orden!</p>
                <p style={{ margin: '6px 0 0' }}>No hay categorías, subcategorías ni tipos sin productos.</p>
              </div>
            ) : (
              <>
                <p style={{ margin: '0 0 16px', fontSize: '13px', color: '#6b7280', lineHeight: 1.6 }}>
                  Estos elementos aparecen vacíos en el menú del header. Podés eliminarlos uno a uno — <strong>solo se borran si realmente tienen 0 productos</strong>, el backend lo verifica antes de eliminar.
                </p>

                {/* ── Categorías vacías ── */}
                {modalTaxonomia.categorias?.length > 0 && (
                  <div style={{ marginBottom: '20px' }}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: '8px',
                      marginBottom: '10px',
                    }}>
                      <span style={{
                        background: '#fef3c7', color: '#92400e',
                        borderRadius: '20px', padding: '2px 10px',
                        fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em',
                      }}>Categorías</span>
                      <span style={{ fontSize: '12px', color: '#9ca3af' }}>{modalTaxonomia.categorias.length} sin productos</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {modalTaxonomia.categorias.map((cat) => (
                        <TaxonomiaItem
                          key={`cat-${cat.id}`}
                          nombre={cat.nombre}
                          detalle={cat.seccion !== '—' ? `Sección: ${cat.seccion}` : 'Sin sección'}
                          colorBg="#fef2f2"
                          colorBorder="#fecaca"
                          colorText="#991b1b"
                          onEliminar={() => handleEliminarTaxonomia('categoria', cat)}
                          cargando={eliminandoItem === `categoria-${cat.id}`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* ── Subcategorías vacías ── */}
                {modalTaxonomia.subcategorias?.length > 0 && (
                  <div style={{ marginBottom: '20px' }}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: '8px',
                      marginBottom: '10px',
                    }}>
                      <span style={{
                        background: '#ede9fe', color: '#5b21b6',
                        borderRadius: '20px', padding: '2px 10px',
                        fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em',
                      }}>Subcategorías</span>
                      <span style={{ fontSize: '12px', color: '#9ca3af' }}>{modalTaxonomia.subcategorias.length} sin productos</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {modalTaxonomia.subcategorias.map((sub) => (
                        <TaxonomiaItem
                          key={`sub-${sub.id}`}
                          nombre={sub.nombre}
                          detalle={`en ${sub.categoriaNombre}`}
                          colorBg="#f5f3ff"
                          colorBorder="#ddd6fe"
                          colorText="#5b21b6"
                          onEliminar={() => handleEliminarTaxonomia('subcategoria', sub)}
                          cargando={eliminandoItem === `subcategoria-${sub.id}`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* ── Tipos vacíos ── */}
                {modalTaxonomia.tipos?.length > 0 && (
                  <div style={{ marginBottom: '8px' }}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: '8px',
                      marginBottom: '10px',
                    }}>
                      <span style={{
                        background: '#ecfdf5', color: '#065f46',
                        borderRadius: '20px', padding: '2px 10px',
                        fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em',
                      }}>Tipos</span>
                      <span style={{ fontSize: '12px', color: '#9ca3af' }}>{modalTaxonomia.tipos.length} sin productos</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {modalTaxonomia.tipos.map((tipo) => (
                        <TaxonomiaItem
                          key={`tipo-${tipo.id}`}
                          nombre={tipo.nombre}
                          detalle={`${tipo.subcatNombre} → ${tipo.categoriaNombre}`}
                          colorBg="#f0fdf4"
                          colorBorder="#bbf7d0"
                          colorText="#065f46"
                          onEliminar={() => handleEliminarTaxonomia('tipo', tipo)}
                          cargando={eliminandoItem === `tipo-${tipo.id}`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div style={{
            padding: '16px 28px 20px',
            borderTop: '1px solid #f3f4f6',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexShrink: 0,
          }}>
            <span style={{ fontSize: '12px', color: '#9ca3af' }}>
              🔒 El backend verifica 0 productos antes de borrar
            </span>
            <button
              id="btn-cerrar-modal-taxonomia"
              type="button"
              onClick={() => setModalTaxonomia(null)}
              style={{
                padding: '9px 24px',
                borderRadius: '10px',
                border: '2px solid #e5e7eb',
                background: '#fff',
                color: '#374151',
                fontWeight: 600,
                fontSize: '14px',
                cursor: 'pointer',
                transition: 'background 0.15s',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f9fafb'; }}
              onMouseLeave={e => { e.currentTarget.style.background = '#fff'; }}
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

// ─── Subcomponente: fila de item de taxonomía ─────────────────────────────────
function TaxonomiaItem({ nombre, detalle, colorBg, colorBorder, colorText, onEliminar, cargando }) {
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '10px 14px',
      borderRadius: '10px',
      background: colorBg,
      border: `1.5px solid ${colorBorder}`,
    }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', overflow: 'hidden' }}>
        <span style={{ fontWeight: 600, fontSize: '13px', color: colorText, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {nombre}
        </span>
        <span style={{ fontSize: '11px', color: '#9ca3af', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {detalle}
        </span>
      </div>
      <button
        type="button"
        onClick={onEliminar}
        disabled={cargando}
        style={{
          display: 'flex', alignItems: 'center', gap: '5px',
          padding: '6px 14px',
          borderRadius: '8px',
          border: 'none',
          background: cargando ? '#e5e7eb' : '#dc2626',
          color: cargando ? '#9ca3af' : '#fff',
          fontSize: '12px',
          fontWeight: 600,
          cursor: cargando ? 'not-allowed' : 'pointer',
          flexShrink: 0,
          transition: 'background 0.15s',
          whiteSpace: 'nowrap',
        }}
        onMouseEnter={e => { if (!cargando) e.currentTarget.style.background = '#b91c1c'; }}
        onMouseLeave={e => { if (!cargando) e.currentTarget.style.background = '#dc2626'; }}
      >
        {cargando ? (
          <span style={{
            width: '12px', height: '12px', borderRadius: '50%',
            border: '2px solid #d1d5db', borderTopColor: '#6b7280',
            display: 'inline-block', animation: 'spin 0.7s linear infinite',
          }} />
        ) : (
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14H6L5 6" />
            <path d="M9 6V4h6v2" />
          </svg>
        )}
        Eliminar
      </button>
    </div>
  );
}
