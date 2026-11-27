'use strict';

const ExcelJS = require('exceljs');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { calcularRangoPrecios } = require('../../../utils/product-price-range');

// ─── Constantes ────────────────────────────────────────────────────────────────
const UID_PRODUCTO = 'api::producto.producto';
const UID_CAT      = 'api::categoria.categoria';
const HEADER_ROW   = 3;
const BATCH_SIZE   = 30;

// ─── Estado en memoria de la última importación ────────────────────────────────
let ultimaImportacion = null;

// ─── Helpers ──────────────────────────────────────────────────────────────────
function traducirErrorValidacion(mensaje) {
  return String(mensaje).replace(
    /\b([\w.]+) must be one of the following values:([^\n]*)/g,
    (_, campo, valores) => `${campo === 'seccion' ? 'La sección' : `El campo ${campo}`} debe ser uno de los siguientes valores: ${valores.split(',').map(v => v.trim()).filter(Boolean).join(', ')}`
  );
}

function extractRichText(richText) {
  return richText.map(rt => rt?.text ?? '').join('').trim();
}

function cellVal(row, colIndex) {
  const cell = row.getCell(colIndex);
  const val = cell?.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('result' in val) {
      return val.result !== null && val.result !== undefined
        ? String(val.result).trim()
        : '';
    }
    // Fórmula guardada SIN result (ej: Excel re-guardado por LibreOffice):
    // el objeto tiene { formula: '...' } pero no 'result'. Devolvemos ''.
    if ('formula' in val || 'sharedFormula' in val) {
      return '';
    }
    if (Array.isArray(val.richText)) {
      return extractRichText(val.richText);
    }
    if ('text' in val && val.text !== null && val.text !== undefined) {
      if (typeof val.text === 'object' && Array.isArray(val.text.richText)) {
        return extractRichText(val.text.richText);
      }
      return String(val.text).trim();
    }
    // Cualquier otro objeto inesperado (evita "[object Object]" en el log)
    return '';
  }
  return String(val).trim();
}

function isSeparatorOrEmpty(row) {
  const a = cellVal(row, 1);
  return a === '' || a.startsWith('═') || a.startsWith('→');
}

function parseBoolean(val) {
  const v = (val || '').toString().toLowerCase().trim();
  return ['1', 'true', 'si', 'sí', 'yes', 'verdadero', 'v', 't', 'y'].includes(v);
}

function parseDecimal(val) {
  if (val === null || val === undefined || val.toString().trim() === '') return null;
  if (typeof val === 'number') return val;
  let str = val.toString().trim();
  if (str.includes(',')) {
    // Formato español: 1.000,50 -> 1000.50
    str = str.replace(/\./g, '').replace(',', '.');
  }
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function parseExcelNumber(value, label, row) {
  const parsed = parseDecimal(value);
  if (value !== '' && value !== null && value !== undefined && parsed === null) {
    throw new Error(`Fila ${row}: ${label} "${value}" no es un número válido.`);
  }
  return parsed;
}

function parseExcelStock(value, row) {
  const parsed = parseExcelNumber(value, 'Stock', row);
  if (parsed !== null && (!Number.isInteger(parsed) || parsed < 0)) {
    throw new Error(`Fila ${row}: Stock debe ser un entero mayor o igual a cero.`);
  }
  return parsed;
}

function sameFields(left, right, keys) {
  return keys.every(key => String(left?.[key] ?? '').trim() === String(right?.[key] ?? '').trim());
}

function normalizarPortadaId(portada) {
  if (portada === null || portada === undefined || portada === '') return null;
  if (typeof portada === 'object') {
    const id = portada.id ?? portada.data?.id ?? null;
    return id != null && Number.isFinite(Number(id)) ? Number(id) : null;
  }
  return Number.isFinite(Number(portada)) ? Number(portada) : null;
}

function dataHasChanges(newData, oldData) {
  const classificationFields = ['seccion', 'categoria', 'subcategoria', 'tipo'];
  const variantFields = ['id_original', 'sku_ean', 'volumen', 'stock', 'precio', 'precio_oferta', 'publicado', 'envio', 'color_nombre'];
  for (const [key, value] of Object.entries(newData)) {
    if (key === 'variantes' || key === 'clasificaciones') continue;
    if (key === 'categoria') {
      if (String(value?.documentId ?? value ?? '') !== String(oldData.categoria?.documentId ?? oldData.categoria ?? '')) return true;
    } else if (String(value ?? '').trim() !== String(oldData[key] ?? '').trim()) return true;
  }
  if (newData.clasificaciones) {
    const current = oldData.clasificaciones || [];
    if (newData.clasificaciones.length !== current.length) return true;
    if (newData.clasificaciones.some((item, index) => !sameFields(item, current[index], classificationFields))) return true;
  }
  if (newData.variantes) {
    const current = oldData.variantes || [];
    if (newData.variantes.length !== current.length) return true;
    if (newData.variantes.some(item => {
      const oldV = current.find(v => v.id_original === item.id_original);
      if (!sameFields(item, oldV, variantFields)) return true;
      return normalizarPortadaId(item.portada) !== normalizarPortadaId(oldV?.portada);
    })) return true;
  }
  return false;
}

// ─── Agrupar filas duplicadas por id_original ─────────────────────────────────
//
// Opción A (recomendada): varias filas con el mismo ID en el Excel.
// La PRIMERA fila aporta todos los datos base (nombre, precio, marca, etc.).
// CADA fila (incluida la primera) aporta una clasificación al array.
//
// Regla de conflicto: si la fila N tiene un precio distinto al de la fila 1,
// se ignora y se loguea un warning. Los datos base siempre los manda la fila 1.
//
// Resultado: array de productos únicos, cada uno con:
//   { ...datosDeFila1, clasificaciones: [{ seccion, categoria, subcategoria, tipo }, ...] }
//
function textoCelda(val) {
  return (val ?? '').toString().trim();
}

function validarCoherenciaFilaDuplicada(id, existente, fila) {
  const fila1Num = existente._excelRow ? `fila ${existente._excelRow}` : 'primera fila';
  const filaNNum = fila._excelRow ? `fila ${fila._excelRow}` : 'fila repetida';
  const conflictos = [];

  const nombre1 = textoCelda(existente.nombre);
  const nombreN = textoCelda(fila.nombre);
  if (!nombre1 || !nombreN) {
    conflictos.push(`Nombre vacío ("${nombre1}" en ${fila1Num} vs "${nombreN}" en ${filaNNum})`);
  } else if (nombre1 !== nombreN) {
    conflictos.push(`Nombre ("${nombre1}" en ${fila1Num} vs "${nombreN}" en ${filaNNum})`);
  }

  const comparacionesTexto = [
    { campo: 'Proveedor', a: textoCelda(existente.proveedor), b: textoCelda(fila.proveedor) },
    { campo: 'SKU', a: textoCelda(existente.sku), b: textoCelda(fila.sku) },
  ];
  for (const { campo, a, b } of comparacionesTexto) {
    if (b !== '' && a !== b) {
      conflictos.push(`${campo} ("${a}" en ${fila1Num} vs "${b}" en ${filaNNum})`);
    }
  }

  const precioN = textoCelda(fila.precio);
  if (precioN !== '') {
    const precio1Num = parseDecimal(existente.precio);
    const precioNNum = parseDecimal(fila.precio);
    if (precio1Num === null || precioNNum === null || precio1Num !== precioNNum) {
      conflictos.push(`Precio ("${textoCelda(existente.precio)}" en ${fila1Num} vs "${precioN}" en ${filaNNum})`);
    }
  }

  return conflictos.map(detalle => `ID="${id}": ${detalle}`);
}

function agruparFilasDuplicadas(filas, addLog) {
  const mapaProductos = new Map(); // id_original → producto agrupado
  const conflictos = [];

  for (const fila of filas) {
    const id = (fila.id_original || '').trim();
    if (!id) continue;

    const clasificacion = {
      seccion:      (fila.seccion      || '').trim(),
      categoria:    (fila.categoria    || '').trim(),
      subcategoria: (fila.subcategoria || '').trim(),
      tipo:         (fila.tipo         || '').trim(),
    };

    if (!mapaProductos.has(id)) {
      // Primera fila para este ID → establece los datos base
      mapaProductos.set(id, {
        ...fila,
        clasificaciones: [clasificacion],
      });
    } else {
      // Fila duplicada → verificar coherencia antes de agregar clasificación
      const existente = mapaProductos.get(id);
      const nuevosConflictos = validarCoherenciaFilaDuplicada(id, existente, fila);
      if (nuevosConflictos.length > 0) {
        conflictos.push(...nuevosConflictos);
        continue;
      }

      // Evitar clasificaciones duplicadas exactas
      const claveClasif = `${clasificacion.seccion}|${clasificacion.categoria}|${clasificacion.subcategoria}|${clasificacion.tipo}`;
      const yaExiste = existente.clasificaciones.some(
        c => `${c.seccion}|${c.categoria}|${c.subcategoria}|${c.tipo}` === claveClasif
      );

      if (!yaExiste) {
        existente.clasificaciones.push(clasificacion);
      }
    }
  }

  if (conflictos.length > 0) {
    if (addLog) {
      conflictos.forEach(c => addLog(`❌ CONFLICTO ID padre repetido — ${c}`));
    }
    const resumen = conflictos.slice(0, 10).join('; ');
    const sufijo = conflictos.length > 10 ? ` (+${conflictos.length - 10} más)` : '';
    const err = new Error(
      `Importación cancelada: hay ID de producto padre repetidos con datos inconsistentes (${resumen}${sufijo}). Verificá que las filas adicionales con el mismo ID tengan exactamente el mismo Nombre y no difieran en Proveedor, SKU o Precio.`
    );
    err.code = 'INVALID_EXCEL';
    throw err;
  }

  return Array.from(mapaProductos.values());
}

// ─── Leer hoja de Variantes (compartido entre modo general y modo proveedor) ─
function leerHojaVariantes(wsV) {
  const lista = [];
  wsV.eachRow((row, rowNum) => {
    if (rowNum <= HEADER_ROW) return;
    const id_original       = cellVal(row, 1);
    const producto_padre_id = cellVal(row, 2);
    if (
      id_original.startsWith('═') || id_original.startsWith('→') ||
      producto_padre_id.startsWith('═') || producto_padre_id.startsWith('→')
    ) return;

    const sku_ean           = cellVal(row, 4);
    const volumen           = cellVal(row, 5);
    const stockRaw          = cellVal(row, 6);
    const precio            = cellVal(row, 7);
    const precio_oferta_raw = cellVal(row, 8);
    const color_nombre      = cellVal(row, 12);
    const hasVariantData = [sku_ean, volumen, stockRaw, precio, precio_oferta_raw, color_nombre].some(Boolean);
    if (!id_original && !hasVariantData) return;

    parseExcelStock(stockRaw, rowNum);
    parseExcelNumber(precio, 'Precio de variante', rowNum);
    parseExcelNumber(precio_oferta_raw, 'Precio Oferta de variante', rowNum);

    lista.push({
      id_original,
      _excelRow:         rowNum,
      producto_padre_id,
      sku_ean,
      volumen,
      stock:             stockRaw || '0',
      precio,
      precio_oferta:     precio_oferta_raw,
      publicado:         cellVal(row, 10) || 'TRUE',
      envio:             cellVal(row, 11) || '1',
      color_nombre,
    });
  });
  return lista;
}

// ─── Leer el Excel y extraer filas de productos y variantes ──────────────────
async function leerExcel(rutaArchivo) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(rutaArchivo);
  } catch (cause) {
    const error = new Error('El archivo no es un Excel .xlsx válido o está dañado. Descargá una plantilla nueva y volvé a intentarlo.');
    error.code = 'INVALID_EXCEL';
    error.cause = cause;
    throw error;
  }

  const wsProveedor = wb.getWorksheet('💲 Precios por Proveedor');
  const wsProductos = wb.getWorksheet('📦 Productos');

  const filasRaw = [];  // filas crudas (antes de agrupar)
  let variantes = [];
  const variantesInline = [];
  let hasVariantesSheet = false;
  let hasVariantesSheetReal = false;
  let isPartialUpdate = false;
  let isModoAlta = false; // Marcador de plantilla vacía MODO_ALTA
  let proveedoresPermitidos = null;

  // ─── Detectar marcador MODO_ALTA en celda AA1 (columna 27) de la hoja Productos ───
  if (wsProductos) {
    const cellMarcador = wsProductos.getCell(1, 27);
    const valMarcador  = cellMarcador && cellMarcador.value ? String(cellMarcador.value).trim() : '';
    if (valMarcador === 'MODO_ALTA') {
      isModoAlta = true;
    }
  }

  // ─── LECTURA MODO PROVEEDOR ───
  if (wsProveedor) {
    isPartialUpdate = true;
    let currentPadreId = null;

    const cellMarcadorProv = wsProveedor.getCell(1, 27);
    const rawMarcadorProv  = cellMarcadorProv && cellMarcadorProv.value ? String(cellMarcadorProv.value).trim() : '';
    if (rawMarcadorProv.startsWith('[')) {
      try {
        const parsed = JSON.parse(rawMarcadorProv);
        if (Array.isArray(parsed) && parsed.length > 0) {
          proveedoresPermitidos = parsed.map(p => String(p).trim()).filter(Boolean);
        }
      } catch (_) {}
    }

    const camposExtra = { marca: 'Marca', descripcion: 'Descripci\u00f3n', especificaciones: 'Especificaciones', caracteristicas: 'Caracter\u00edsticas' };
    const columnasExtra = Object.fromEntries(Object.entries(camposExtra).map(([key, label]) => {
      const header = wsProveedor.getRow(HEADER_ROW);
      let column = null;
      header.eachCell((_, index) => { if (cellVal(header, index) === label) column = index; });
      return [key, column];
    }));

    wsProveedor.eachRow((row, rowNum) => {
      if (rowNum <= HEADER_ROW) return;
      if (isSeparatorOrEmpty(row)) return;

      const rawId = cellVal(row, 1);
      if (!rawId) return;

      const isVariante = rawId.startsWith('↳') || rawId.trim().startsWith('↳');
      const hiddenVarId = cellVal(row, 28);
      const cleanId = isVariante ? (hiddenVarId || rawId.replace('↳', '').trim()) : rawId.replace('↳', '').trim();

      // Nuevos índices de columna con el formato A–O (15 columnas):
      //   A(1) ID  B(2) SKU  C(3) Proveedor  D(4) Nombre
      //   E(5) Sección  F(6) Categoría  G(7) Subcategoría  H(8) Tipo
      //   I(9) Publicado  J(10) Destacado  K(11) Tamaño  L(12) Stock
      //   M(13) Precio  N(14) Precio Oferta  O(15) % Desc.
      const sku_raw       = cellVal(row, 2);
      const proveedor_raw = cellVal(row, 3);
      const nombre_raw    = cellVal(row, 4);
      const seccion       = cellVal(row, 5);
      const categoria     = cellVal(row, 6);
      const subcategoria  = cellVal(row, 7);
      const tipo          = cellVal(row, 8);
      const publicado_raw = cellVal(row, 9);
      const destacado_raw = cellVal(row, 10);
      const stock         = cellVal(row, 12);
      const precio        = cellVal(row, 13);
      const precio_oferta = cellVal(row, 14);
      parseExcelStock(stock, rowNum);
      parseExcelNumber(precio, 'Precio', rowNum);
      parseExcelNumber(precio_oferta, 'Precio Oferta', rowNum);

      if (!isVariante) {
        currentPadreId = cleanId;
        filasRaw.push({
          id_original:   cleanId,
          _excelRow:     rowNum,
          ...Object.fromEntries(Object.entries(columnasExtra).filter(([, column]) => column !== null).map(([key, column]) => [key, cellVal(row, column)])),
          sku:           sku_raw,
          proveedor:     proveedor_raw,
          nombre:        nombre_raw,
          seccion:       seccion,
          categoria:     categoria,
          subcategoria:  subcategoria,
          tipo:          tipo,
          publicado:     publicado_raw,
          destacado:     destacado_raw,
          stock:         stock,
          precio:        precio,
          precio_oferta,
        });
      } else {
        if (!currentPadreId) return; // Variante huérfana
        const volumen_raw = cellVal(row, 11); // K: Tamaño / Variante
        variantesInline.push({
          id_original:       cleanId,
          _excelRow:         rowNum,
          producto_padre_id: currentPadreId,
          sku_ean:           sku_raw,
          publicado:         publicado_raw,
          volumen:           volumen_raw,
          stock:             stock,
          precio:            precio,
          precio_oferta,
        });
      }
    });

    const wsV = wb.getWorksheet('🔗 Variantes') || wb.getWorksheet('Variantes');
    if (wsV) {
      variantes = leerHojaVariantes(wsV);
      hasVariantesSheetReal = true;
    } else {
      variantes = variantesInline;
    }
    hasVariantesSheet = true;
  }
  // ─── LECTURA CLÁSICA (2 hojas completas) ───
  else if (wsProductos) {
    wsProductos.eachRow((row, rowNum) => {
      if (rowNum <= HEADER_ROW) return;
      if (isSeparatorOrEmpty(row)) return;
      const id_original = cellVal(row, 1);
      if (!id_original) return;
      parseExcelStock(cellVal(row, 14), rowNum);
      parseExcelNumber(cellVal(row, 16), 'Precio del producto', rowNum);
      parseExcelNumber(cellVal(row, 17), 'Precio Oferta del producto', rowNum);

      filasRaw.push({
        id_original,
        _excelRow:       rowNum,
        sku:             cellVal(row, 2),
        nombre:          cellVal(row, 3),
        marca:           cellVal(row, 4),
        seccion:         cellVal(row, 5),
        categoria:       cellVal(row, 6),
        subcategoria:    cellVal(row, 7),
        tipo:            cellVal(row, 8),
        descripcion:     cellVal(row, 9),
        especificaciones: cellVal(row, 10),
        proveedor:       cellVal(row, 11),
        publicado:       cellVal(row, 12),
        destacado:       cellVal(row, 13) || 'FALSE',
        stock:           cellVal(row, 14) || '0',
        caracteristicas: cellVal(row, 15),
        precio:          cellVal(row, 16),
        precio_oferta:   cellVal(row, 17),
        pct_descuento:   cellVal(row, 18),
      });
    });

    const wsV = wb.getWorksheet('🔗 Variantes') || wb.worksheets.find(ws => ws.name !== 'Listas' && ws !== wsProductos);
    if (!wsV) throw new Error('No se encontró la hoja de Variantes en el Excel.');

    variantes = leerHojaVariantes(wsV);
    hasVariantesSheet = true;
    hasVariantesSheetReal = true;
  } else {
    throw new Error('Formato de Excel no reconocido. Faltan hojas de Productos o Precios por Proveedor.');
  }

  // ─── AGRUPAMIENTO: filas duplicadas por ID → clasificaciones[] ───────────────
  // Se hace SIEMPRE (modo clásico y modo proveedor) después de leer las filas.
  // La función recibe las filas crudas y devuelve productos con clasificaciones[].
  // addLog no está disponible aquí todavía, se pasará en procesarImportacion().
  const productos = filasRaw; // se agrupará en procesarImportacion() con acceso a addLog

  return {
    filasRaw: productos,
    variantes,
    variantesInline,
    hasVariantesSheet,
    hasVariantesSheetReal,
    isPartialUpdate,
    isModoAlta,
    proveedoresPermitidos,
  };
}

// ─── Validación y diagnóstico pre-importación ──────────────────────────────────────
// NOTA: recibe productos YA AGRUPADOS (con clasificaciones[])
function validarYDiagnosticar(productos, variantes, hasVariantesSheet, addLog) {
  addLog('─────────────────────────────────────────────');
  addLog('🔎 DIAGNÓSTICO PRE-IMPORTACIÓN');
  addLog('─────────────────────────────────────────────');

  const productosFiltrados = [];
  const productosSinId = [];
  const productosEjemplo = [];

  // 1. Filtrar productos sin ID y productos de ejemplo (EJEMPLO-*)
  for (const p of productos) {
    const id = (p.id_original || '').trim();
    if (!id) {
      productosSinId.push(p.nombre || '(sin nombre)');
    } else if (id.toUpperCase().startsWith('EJEMPLO-')) {
      // Fila de plantilla de ejemplo — se ignora automáticamente
      productosEjemplo.push(id);
    } else {
      productosFiltrados.push(p);
    }
  }

  if (productosSinId.length > 0) {
    addLog(`⚠️  ${productosSinId.length} producto(s) IGNORADOS por no tener ID Original:`);
    productosSinId.slice(0, 10).forEach(n => addLog(`     └ "${n}"`))
    if (productosSinId.length > 10) addLog(`     ... y ${productosSinId.length - 10} más`);
  }

  // 1b. Loguear filas de ejemplo omitidas
  if (productosEjemplo.length > 0) {
    addLog(`🗑️  ${productosEjemplo.length} fila(s) de EJEMPLO omitidas automáticamente (ID comienza con "EJEMPLO-"):`);
    productosEjemplo.forEach(id => addLog(`     └ ID: "${id}"`));
  }

  // 1c. Loguear productos con múltiples clasificaciones
  const multiClasif = productosFiltrados.filter(p => p.clasificaciones && p.clasificaciones.length > 1);
  if (multiClasif.length > 0) {
    addLog(`🏷️  ${multiClasif.length} producto(s) con MÚLTIPLES CLASIFICACIONES:`);
    multiClasif.slice(0, 10).forEach(p => {
      addLog(`     └ "${p.nombre || p.id_original}" → ${p.clasificaciones.length} clasificaciones`);
    });
    if (multiClasif.length > 10) addLog(`     ... y ${multiClasif.length - 10} más`);
  }

  // 2. Construir set de IDs válidos
  const idsProductos = new Set(productosFiltrados.map(p => (p.id_original || '').trim()));

  // 3. Clasificar variantes
  const variantesFiltradas = [];
  const variantesSinPadre  = [];
  const variantesSinId     = [];
  let   variantesAutoId    = 0;

  for (const v of variantes) {
    const id      = (v.id_original       || '').trim();
    const padreId = (v.producto_padre_id || '').trim();

    // Ignorar variantes de ejemplo automáticamente
    if (id.toUpperCase().startsWith('EJEMPLO-') || padreId.toUpperCase().startsWith('EJEMPLO-')) {
      continue;
    }
    if (!padreId || !idsProductos.has(padreId)) {
      variantesSinPadre.push({ id: id || '(auto)', padreId, nombre_col3: v.nombre_col3 || '' });
      continue;
    }
    if (!id) {
      variantesAutoId++;
    }
    variantesFiltradas.push(v);
  }

  const idsConVariante = new Set(variantesFiltradas.map(v => (v.producto_padre_id || '').trim()));
  const productosSinVariante = productosFiltrados.filter(p => !idsConVariante.has((p.id_original || '').trim()));

  addLog(`📦 Productos únicos con ID válido: ${productosFiltrados.length}`);
  addLog(`🔗 Variantes válidas (con padre en Productos): ${variantesFiltradas.length}`);
  if (variantesAutoId > 0) {
    addLog(`🆕 ${variantesAutoId} variante(s) nueva(s) recibirán ID automático al importar`);
  }

  if (variantesSinId.length > 0) {
    addLog(`⚠️  ${variantesSinId.length} variante(s) IGNORADAS por no tener ID propio:`);
    variantesSinId.slice(0, 5).forEach(v => addLog(`     └ ${v}`));
    if (variantesSinId.length > 5) addLog(`     ... y ${variantesSinId.length - 5} más`);
  }

  if (variantesSinPadre.length > 0) {
    addLog(`⚠️  ${variantesSinPadre.length} variante(s) IGNORADAS porque su ID Producto Padre NO existe en la hoja Productos:`);
    addLog(`   Estos productos fueron escritos en la hoja Variantes en lugar de Productos.`);
    addLog(`   Agreguélos primero a la hoja Productos y vuelva a importar.`);
    variantesSinPadre.slice(0, 15).forEach(v =>
      addLog(`     └ Variante ID="${v.id}" | PadreID="${v.padreId}" (no existe en Productos)`)
    );
    if (variantesSinPadre.length > 15) addLog(`     ... y ${variantesSinPadre.length - 15} más`);
  }

  if (productosSinVariante.length > 0) {
    addLog(`🔵 ${productosSinVariante.length} producto(s) sin variantes en el Excel. Se conservan las variantes internas ocultas; si falta una variante comercial se rechaza ese producto:`);
    productosSinVariante.slice(0, 5).forEach(p =>
      addLog(`     └ "${(p.nombre || '').substring(0, 50)}" (ID: ${p.id_original}) | Precio: ${p.precio || '(sin precio)'}`)
    );
    if (productosSinVariante.length > 5) addLog(`     ... y ${productosSinVariante.length - 5} más`);
  }

  addLog('─────────────────────────────────────────────');

  return { productosFiltrados, variantesFiltradas, variantesSinPadre, variantesSinId, productosSinId };
}

function serializarSubcategorias(subcats = []) {
  return subcats
    .map((s) => ({
      nombre: String(s?.nombre || '').trim(),
      tipos: (s?.tipos || [])
        .map((t) => ({ nombre: String(t?.nombre || '').trim() }))
        .filter((t) => t.nombre),
    }))
    .filter((s) => s.nombre);
}

// ─── Upsert de categoría ───────────────────────────────────────────────────────
async function upsertCategoria(strapi, { nombre, seccion, subcategoriasMap }) {
  const nombreTrim = (nombre || '').trim();
  if (!nombreTrim) return null;

  const docs = strapi.documents(UID_CAT);
  const filters = {
    nombre: { $eq: nombreTrim },
    seccion: { $eq: seccion || '' },
  };
  const populate = {
    subcategorias: {
      populate: ['tipos'],
    },
  };

  let encontrados = await docs.findMany({ filters, populate, status: 'published', limit: 1 });
  const estabaPublicada = encontrados.length > 0;
  if (!estabaPublicada) {
    encontrados = await docs.findMany({ filters, populate, status: 'draft', limit: 1 });
  }

  if (encontrados.length > 0) {
    const catExistente = encontrados[0];
    const subcatsExistentes = (catExistente.subcategorias || []).map((s) => ({
      nombre: String(s.nombre || '').trim(),
      tipos: (s.tipos || []).map((t) => ({ nombre: String(t.nombre || '').trim() })),
    }));
    let modificado = false;

    const nuevasSubcatsParaMerge = [];

    for (const [subName, tiposSet] of subcategoriasMap.entries()) {
      const subNameTrim = String(subName || '').trim();
      const subExistente = subcatsExistentes.find((s) => s.nombre === subNameTrim);
      if (subExistente) {
        // Merge de tipos en subcategoría existente
        const tiposExistentes = subExistente.tipos || [];
        const nombresTiposExistentes = new Set(tiposExistentes.map((t) => t.nombre));
        let tiposModificados = false;

        for (const tipoName of tiposSet) {
          const tipoTrim = String(tipoName || '').trim();
          if (tipoTrim && !nombresTiposExistentes.has(tipoTrim)) {
            tiposExistentes.push({ nombre: tipoTrim });
            nombresTiposExistentes.add(tipoTrim);
            tiposModificados = true;
          }
        }
        if (tiposModificados) {
          subExistente.tipos = tiposExistentes;
          modificado = true;
        }
      } else {
        // Nueva subcategoría con sus tipos
        nuevasSubcatsParaMerge.push({
          nombre: subNameTrim,
          tipos: Array.from(tiposSet)
            .map((t) => ({ nombre: String(t || '').trim() }))
            .filter((t) => t.nombre),
        });
      }
    }

    if (nuevasSubcatsParaMerge.length > 0 || (seccion && catExistente.seccion !== seccion) || modificado) {
      const dataUpdate = {};
      if (seccion && catExistente.seccion !== seccion) {
        dataUpdate.seccion = seccion;
      }
      if (nuevasSubcatsParaMerge.length > 0 || modificado) {
        // Reconstruir sin IDs de componente evita conflictos entre borrador y publicación al hacer publish()
        dataUpdate.subcategorias = serializarSubcategorias([...subcatsExistentes, ...nuevasSubcatsParaMerge]);
      }

      await docs.update({
        documentId: catExistente.documentId,
        data: dataUpdate,
      });
      await docs.publish({ documentId: catExistente.documentId });
    } else if (!estabaPublicada) {
      await docs.publish({ documentId: catExistente.documentId });
    }

    return catExistente.documentId;
  }

  // Si la categoría no existe, creamos todo desde cero y aseguramos publicación
  const subcatData = [];
  for (const [subName, tiposSet] of subcategoriasMap.entries()) {
    subcatData.push({
      nombre: String(subName || '').trim(),
      tipos: Array.from(tiposSet)
        .map((t) => ({ nombre: String(t || '').trim() }))
        .filter((t) => t.nombre),
    });
  }

  const nueva = await docs.create({
    data: {
      nombre: nombreTrim,
      seccion: seccion || '',
      subcategorias: serializarSubcategorias(subcatData),
    },
    status: 'published',
  });

  const publicada = await docs.findOne({
    documentId: nueva.documentId,
    status: 'published',
    fields: ['documentId'],
  });
  if (!publicada) {
    await docs.publish({ documentId: nueva.documentId });
  }

  return nueva.documentId;
}

// ─── Función principal de importación (wrapper para el Controller) ─────────────
async function procesarImportacion(strapi, rutaExcel) {
  const inicio = Date.now();
  const log = [];

  const addLog = (msg) => {
    strapi.log.info(`[ImportAdmin] ${msg}`);
    log.push(msg);
  };

  addLog(`📂 Leyendo archivo: ${path.basename(rutaExcel)}`);

  // 1. Leer el Excel (devuelve filas crudas sin agrupar)
  const {
    filasRaw,
    variantes: variantesRaw,
    variantesInline = [],
    hasVariantesSheet,
    hasVariantesSheetReal = false,
    isPartialUpdate,
    isModoAlta,
    proveedoresPermitidos = null,
  } = await leerExcel(rutaExcel);

  addLog(`📦 ${filasRaw.length} filas de productos encontradas en el Excel (antes de agrupar)`);
  addLog(`🔗 ${variantesRaw.length} variantes encontradas en el Excel (hoja Variantes)`);

  // 2. Agrupar filas duplicadas → productos con clasificaciones[]
  const productosAgrupados = agruparFilasDuplicadas(filasRaw, addLog);

  const filasConMultipleClasif = productosAgrupados.filter(p => p.clasificaciones && p.clasificaciones.length > 1);
  if (filasConMultipleClasif.length > 0) {
    addLog(`🏷️  Agrupamiento completado: ${filasRaw.length} filas → ${productosAgrupados.length} productos únicos`);
    addLog(`   └ ${filasConMultipleClasif.length} producto(s) con múltiples clasificaciones`);
  } else {
    addLog(`🏷️  Agrupamiento completado: ${productosAgrupados.length} productos únicos (todos con 1 clasificación)`);
  }

  if (isPartialUpdate) {
    addLog('🟢 MODO PROVEEDOR DETECTADO: Actualización parcial (solo stock y precios).');
  }
  if (isModoAlta) {
    addLog('🟡 MODO ALTA DETECTADO: Solo se crearán productos NUEVOS. Si algún ID ya existe en la BD se cancelará la importación.');
  }

  // 3. Validación y diagnóstico (sobre productos ya agrupados)
  const validacion = validarYDiagnosticar(productosAgrupados, variantesRaw, hasVariantesSheet, addLog);
  const productos  = validacion.productosFiltrados;
  const variantes  = validacion.variantesFiltradas;

  addLog(`✅ Se procesarán: ${productos.length} productos | ${variantes.length} variantes`);
  if (validacion.productosSinId.length > 0) {
    addLog(`⏩ Productos omitidos (sin ID): ${validacion.productosSinId.length}`);
  }
  if (validacion.variantesSinPadre.length > 0) {
    addLog(`⏩ Variantes omitidas (padre inexistente): ${validacion.variantesSinPadre.length}`);
  }

  // 4. Ejecutar Upsert
  return await ejecutarUpsert(
    strapi,
    productos,
    variantes,
    hasVariantesSheet,
    isPartialUpdate,
    isModoAlta,
    validacion,
    addLog,
    log,
    inicio,
    { variantesInline, hasVariantesSheetReal, proveedoresPermitidos }
  );
}

function normalizarSku(val) {
  return String(val ?? '').trim().toLowerCase();
}

async function cargarIndiceSkusExistentes(strapi) {
  const usedVariantIds = new Set();
  const origenPorIdOriginal = new Map();
  const origenPorSku = new Map();
  let maxVariantIdNum = 0;
  const docsApi = strapi?.documents?.(UID_PRODUCTO);
  if (typeof docsApi?.findMany !== 'function') {
    return { usedVariantIds, maxVariantIdNum, origenPorIdOriginal, origenPorSku };
  }

  const seenDocs = new Set();
  for (const status of ['published', 'draft']) {
    let start = 0;
    while (true) {
      const page = await docsApi.findMany({
        fields: ['id_original', 'sku', 'nombre', 'proveedor'],
        populate: {
          variantes: { fields: ['id_original'] },
          portada: { fields: ['id', 'url', 'formats'] },
        },
        status,
        start,
        limit: 100,
      });
      if (!Array.isArray(page) || page.length === 0) break;
      for (const prod of page) {
        const prodId = String(prod.id_original || '').trim();
        if (!prodId) continue;
        const docKey = `${status}:${prod.documentId || prod.id || prodId}`;
        if (seenDocs.has(docKey)) continue;
        seenDocs.add(docKey);

        const mediaId = normalizarPortadaId(prod.portada);
        const prodSku = String(prod.sku || '').trim();
        const entry = {
          documentId: prod.documentId || null,
          id_original: prodId,
          sku: prodSku,
          nombre: String(prod.nombre || '').trim(),
          proveedor: String(prod.proveedor || '').trim(),
          mediaId,
          portada: prod.portada,
          status,
        };

        const normProdId = normalizarSku(prodId);
        const prevById = origenPorIdOriginal.get(normProdId);
        if (!prevById || (!prevById.mediaId && mediaId)) {
          origenPorIdOriginal.set(normProdId, entry);
        }

        const normProdSku = normalizarSku(prodSku);
        if (normProdSku) {
          if (!origenPorSku.has(normProdSku)) {
            origenPorSku.set(normProdSku, entry);
          } else {
            const prevBySku = origenPorSku.get(normProdSku);
            if (prevBySku && prevBySku.documentId && entry.documentId && prevBySku.documentId === entry.documentId) {
              if (!prevBySku.mediaId && mediaId) origenPorSku.set(normProdSku, entry);
            } else if (prevBySku && normalizarSku(prevBySku.id_original) !== normProdId) {
              origenPorSku.set(normProdSku, null);
            }
          }
        }

        for (const v of (prod.variantes || [])) {
          const varIdRaw = String(v?.id_original ?? '').trim();
          if (!varIdRaw) continue;
          usedVariantIds.add(varIdRaw);
          if (/^\d+$/.test(varIdRaw)) {
            const parsed = Number(varIdRaw);
            if (Number.isSafeInteger(parsed) && parsed <= 999999999 && parsed > maxVariantIdNum) {
              maxVariantIdNum = parsed;
            }
          }
        }
      }
      if (page.length < 100) break;
      start += page.length;
    }
  }
  return { usedVariantIds, maxVariantIdNum, origenPorIdOriginal, origenPorSku };
}

function proponerConversiones(variantes, {
  idOriginalDestino,
  documentIdDestino = null,
  nombreDestino = '',
  existingById = null,
  skuIndex,
  conversionesPendientesMap,
  addLog,
  idsAutomaticos,
}) {
  if (!Array.isArray(variantes) || variantes.length === 0) return;
  const normDestinoId = normalizarSku(idOriginalDestino);
  const esMismoProducto = (cand) =>
    !cand ||
    normalizarSku(cand.id_original) === normDestinoId ||
    (documentIdDestino && cand.documentId && cand.documentId === documentIdDestino);

  for (const v of variantes) {
    if (!v || typeof v !== 'object') continue;
    const oldV = existingById?.get(v.id_original);
    const portadaExistente = normalizarPortadaId(v.portada) ?? normalizarPortadaId(oldV?.portada);
    if (portadaExistente !== null) {
      v.portada = portadaExistente;
      continue;
    }
    const keyId = idsAutomaticos.has(v.id_original) ? '' : normalizarSku(v.id_original);
    const keySku = normalizarSku(v.sku_ean);
    let candidato = keyId ? skuIndex.origenPorIdOriginal?.get(keyId) : null;
    if (!candidato && keySku) {
      candidato = skuIndex.origenPorSku?.get(keySku) || null;
    }
    if (!candidato?.mediaId || !candidato.documentId || esMismoProducto(candidato)) continue;

    const key = `${candidato.documentId}:${idOriginalDestino}:${v.id_original}`;
    if (!conversionesPendientesMap.has(key)) {
      conversionesPendientesMap.set(key, {
        documentId: candidato.documentId,
        id_original: candidato.id_original,
        nombre: candidato.nombre,
        proveedor: candidato.proveedor,
        sku: candidato.sku,
        mediaId: candidato.mediaId,
        portada: candidato.portada,
        origenStatus: candidato.status,
        destinoIdOriginal: idOriginalDestino,
        destinoNombre: nombreDestino,
        varianteId: v.id_original || '',
        varianteSku: v.sku_ean || '',
        volumen: v.volumen || '',
        color: v.color_nombre || '',
      });
      addLog(`Conversión pendiente de revisión: producto ${candidato.id_original} → variante ${v.id_original} de ${idOriginalDestino}. No se copió la portada.`);
    }
  }
}

function validarVariantesProducto(variantesFinales = []) {
  const vistosIds = new Set();
  for (const v of (variantesFinales || [])) {
    const varIdRaw = String(v?.id_original ?? '').trim();
    const varIdNorm = normalizarSku(varIdRaw);
    if (!varIdNorm) continue;
    if (vistosIds.has(varIdNorm)) {
      throw new Error(`Variante duplicada "${varIdRaw}". Cada variante del producto debe tener un ID único.`);
    }
    vistosIds.add(varIdNorm);
  }
}

// ─── Proceso principal de BD (Categorías y Productos) ────────────────────────────────────
async function ejecutarUpsert(
  strapi,
  productos,
  variantes,
  hasVariantesSheet,
  isPartialUpdate,
  isModoAlta,
  validacion,
  addLog,
  log,
  inicio,
  extraOpts = {}
) {
  const {
    variantesInline = [],
    hasVariantesSheetReal = !isPartialUpdate,
    proveedoresPermitidos = null,
  } = extraOpts;
  const useFullVariants = !isPartialUpdate || hasVariantesSheetReal;
  const allowedProveedoresSet = Array.isArray(proveedoresPermitidos) && proveedoresPermitidos.length > 0
    ? new Set(proveedoresPermitidos.map(p => String(p).trim().toLowerCase()))
    : null;

  // ─── MODO ALTA: Validar que ningún ID del Excel ya exista en la BD ────────────────
  if (isModoAlta && productos.length > 0) {
    addLog('🔍 MODO ALTA: Verificando que los IDs no existan en la BD...');
    const idsAVerificar = productos.map(p => (p.id_original || '').trim()).filter(Boolean);
    const duplicados    = [];

    // Verificar en batches de 50 para no sobrecargar la BD
    for (let i = 0; i < idsAVerificar.length; i += 50) {
      const batch = idsAVerificar.slice(i, i + 50);
      for (const id of batch) {
        const existe = await strapi.db.query(UID_PRODUCTO).findOne({
          where: { id_original: id },
          select: ['id', 'id_original', 'nombre'],
        });
        if (existe) {
          duplicados.push({
            id_original: id,
            nombre: existe.nombre || '',
          });
        }
      }
    }

    if (duplicados.length > 0) {
      const idsStr = duplicados.map(d => `"${d.id_original}"`).join(', ');
      addLog(`❌ MODO ALTA cancelado: ${duplicados.length} ID(s) ya existen en la BD: ${idsStr}`);
      addLog('⚠️  Correccón: Cambiá los IDs por valores únicos que no existan en el catálogo.');
      addLog('─────────────────────────────────────────────');

      ultimaImportacion = {
        ok:             false,
        fecha:          new Date().toISOString(),
        errorModoAlta:  true,
        duplicados,
        log,
      };

      return {
        ok:            false,
        errorModoAlta: true,
        duplicados,
        log,
      };
    }

    addLog(`✅ Todos los IDs son únicos. Procediendo con la importación...`);
  }

  // ─── Procesar categorías de TODAS las clasificaciones ────────────────────────
  // Un producto puede tener N clasificaciones → N categorías a upsertear.
  const categoriasMap = new Map();

  for (const p of productos) {
    const clasificaciones = p.clasificaciones || [];

    for (const clasif of clasificaciones) {
      const cat    = (clasif.categoria    || '').trim();
      const seccion = (clasif.seccion     || '').trim();
      const subcat  = (clasif.subcategoria || '').trim();
      const tipo    = (clasif.tipo         || '').trim();
      if (!cat) continue;

      const keyCat = `${seccion}__${cat}`;
      if (!categoriasMap.has(keyCat)) {
        categoriasMap.set(keyCat, { nombre: cat, seccion, subcategoriasMap: new Map() });
      }
      if (subcat) {
        const subcatsMap = categoriasMap.get(keyCat).subcategoriasMap;
        if (!subcatsMap.has(subcat)) {
          subcatsMap.set(subcat, new Set());
        }
        if (tipo) {
          subcatsMap.get(subcat).add(tipo);
        }
      }
    }
  }

  if (categoriasMap.size > 0) {
    addLog(`🗂 Procesando ${categoriasMap.size} categorías...`);
  }
  const categoriaIdPorNombre = new Map();
  const categoriasFallidas = new Map();

  for (const [keyCat, { nombre, seccion, subcategoriasMap }] of categoriasMap) {
    try {
      const docId = await upsertCategoria(strapi, {
        nombre,
        seccion,
        subcategoriasMap,
      });
      categoriaIdPorNombre.set(keyCat, docId);
    } catch (e) {
      const mensaje = traducirErrorValidacion(e.message);
      categoriasFallidas.set(keyCat, mensaje);
      addLog(`❌ Error en categoría "${nombre}": ${mensaje}`);
    }
  }

  const variantesIndex = new Map();
  const variantesIdCounts = new Map();
  for (const v of variantes) {
    const padreId = (v.producto_padre_id || '').trim();
    const varId   = (v.id_original || '').trim();
    const lista   = variantesIndex.get(padreId) || [];
    lista.push(v);
    variantesIndex.set(padreId, lista);
    if (varId) {
      const scopeKey = `${padreId}::${normalizarSku(varId)}`;
      variantesIdCounts.set(scopeKey, (variantesIdCounts.get(scopeKey) || 0) + 1);
    }
  }

  const variantesInlineIndex = new Map();
  for (const v of variantesInline) {
    const padreId = (v.producto_padre_id || '').trim();
    const lista   = variantesInlineIndex.get(padreId) || [];
    lista.push(v);
    variantesInlineIndex.set(padreId, lista);
  }

  const skuIndex = await cargarIndiceSkusExistentes(strapi);
  const usedVariantIds = new Set(skuIndex.usedVariantIds || []);
  let nextVariantIdNum = skuIndex.maxVariantIdNum || 0;
  for (const v of variantes) {
    const varId = (v.id_original || '').trim();
    if (!varId) continue;
    usedVariantIds.add(varId);
    if (/^\d+$/.test(varId)) {
      const parsed = Number(varId);
      if (Number.isSafeInteger(parsed) && parsed <= 999999999 && parsed > nextVariantIdNum) {
        nextVariantIdNum = parsed;
      }
    }
  }
  const idsAutomaticos = new Set();
  const asignarIdsAutomaticos = (lista, extraExistentes = []) => {
    if (!Array.isArray(lista) || lista.length === 0) return;
    const bloqueados = new Set(usedVariantIds);
    for (const v of extraExistentes) {
      const id = String(v?.id_original ?? '').trim();
      if (id) bloqueados.add(id);
    }
    for (const v of lista) {
      if (v.id_original) continue;
      do {
        nextVariantIdNum += 1;
      } while (bloqueados.has(String(nextVariantIdNum)));
      const nuevoId = String(nextVariantIdNum);
      v.id_original = nuevoId;
      idsAutomaticos.add(nuevoId);
      bloqueados.add(nuevoId);
      usedVariantIds.add(nuevoId);
    }
  };

  let creados   = 0;
  let actualizados = 0;
  let sinCambios = 0;
  let errores   = 0;
  const erroresList = [];
  const actualizadosDetalle = [];
  const conversionesPendientesMap = new Map();

  for (let i = 0; i < productos.length; i += BATCH_SIZE) {
    const batch = productos.slice(i, i + BATCH_SIZE);

    for (const p of batch) {
      const idOriginal      = (p.id_original || '').trim();
      const hijos           = variantesIndex.get(idOriginal) || [];
      const hijosInline     = variantesInlineIndex.get(idOriginal) || [];
      const hijosEfectivos  = hijos.length > 0 ? hijos : null;

      const variantesData = hijosEfectivos
        ? hijosEfectivos.map(v => !useFullVariants ? {
            id_original: (v.id_original || '').trim(),
            ...(v.sku_ean ? { sku_ean: v.sku_ean.trim() } : {}),
            ...(v.stock !== '' ? { stock: parseExcelStock(v.stock, v._excelRow) } : {}),
            ...(v.precio !== '' ? { precio: parseDecimal(v.precio) } : {}),
            precio_oferta: parseDecimal(v.precio_oferta),
            ...(v.publicado !== '' ? { publicado: parseBoolean(v.publicado) } : {}),
          } : {
            id_original: (v.id_original || '').trim(),
            sku_ean: (v.sku_ean || '').trim(),
            volumen: (v.volumen || '').trim(),
            stock: parseExcelStock(v.stock, v._excelRow) ?? 0,
            precio: parseDecimal(v.precio) ?? 0,
            precio_oferta: parseDecimal(v.precio_oferta),
            publicado: parseBoolean(v.publicado),
            envio: (v.envio || '').trim() || '1',
            color_nombre: (v.color_nombre || '').trim() || null,
          })
        : (!useFullVariants ? undefined : []);


      const maxDescuento = (hijosEfectivos || []).reduce((max, v) => {
        const precioV  = parseDecimal(v.precio);
        const ofertaV  = parseDecimal(v.precio_oferta);
        const pct = ofertaV && precioV && precioV > 0
          ? Math.round((1 - ofertaV / precioV) * 100) : 0;
        return pct > max ? pct : max;
      }, 0);

      // Calculate minimum prices from variants for sorting fallback
      const minPrecioVariantes = (hijosEfectivos || []).reduce((min, v) => {
        const pv = parseDecimal(v.precio);
        if (pv && pv > 0) return min === null ? pv : Math.min(min, pv);
        return min;
      }, null);

      let precioProd       = parseDecimal(p.precio) ?? minPrecioVariantes;
      const precioOfertaProd = parseDecimal(p.precio_oferta);

      const pctDescProd = precioOfertaProd && precioProd && precioProd > 0
        ? Math.round((1 - precioOfertaProd / precioProd) * 100)
        : 0;

      // ─── Construir el array de clasificaciones para Strapi ───────────────────
      // Siempre reemplaza (idempotente): el Excel es la fuente de verdad.
      const clasificacionesData = (p.clasificaciones || []).map(c => ({
        seccion:      (c.seccion      || '').trim(),
        categoria:    (c.categoria    || '').trim(),
        subcategoria: (c.subcategoria || '').trim(),
        tipo:         (c.tipo         || '').trim(),
      }));

      // ─── Primera clasificación para campos planos de retrocompatibilidad ─────
      const primeraClasif = clasificacionesData[0] || {};
      const nombreCat1    = (primeraClasif.categoria || '').trim();
      const seccion1      = (primeraClasif.seccion   || '').trim();
      const keyCat1       = `${seccion1}__${nombreCat1}`;
      const catDocId1     = categoriaIdPorNombre.get(keyCat1) || null;

      let productoData = isPartialUpdate ? {
        ...(p.stock !== '' ? { stock: parseExcelStock(p.stock, p._excelRow) } : {}),
        ...(p.precio !== '' ? { precio: precioProd } : {}),
        precio_oferta: precioOfertaProd,
      } : {
        stock: parseExcelStock(p.stock, p._excelRow) ?? 0,
        descuento: maxDescuento || pctDescProd,
        precio: precioProd,
        precio_oferta: precioOfertaProd,
        clasificaciones: clasificacionesData,
      };

      // En MODO PROVEEDOR tambien actualizamos ficha, categoria, visibilidad y SKU.
      if (isPartialUpdate) {
        for (const field of ['marca', 'descripcion', 'especificaciones', 'caracteristicas']) {
          if (Object.prototype.hasOwnProperty.call(p, field)) productoData[field] = p[field] || '';
        }
        // Actualizar campos planos desde la primera clasificación
        if (primeraClasif.seccion)      productoData.seccion      = primeraClasif.seccion;
        if (primeraClasif.subcategoria) productoData.subcategoria = primeraClasif.subcategoria;
        productoData.tipo = primeraClasif.tipo || '';
        // Nombre: actualizar si la celda tiene valor. SKU: permitir borrar su contenido.
        const nombreVal = (p.nombre || '').trim();
        if (nombreVal) productoData.nombre = nombreVal;

        productoData.sku = (p.sku || '').trim();

        // Publicado y Destacado: usar parseBoolean para manejar todos los formatos posibles
        // (SI/NO, TRUE/FALSE, true/false, 1/0, SÍ, etc.)
        const pubRaw = (p.publicado || '').trim();
        if (pubRaw !== '') {
          productoData.publicado = parseBoolean(pubRaw);
        }

        const destRaw = (p.destacado || '').trim();
        if (destRaw !== '') {
          productoData.destacado = parseBoolean(destRaw);
        }

      }

      if (!isPartialUpdate) {
        productoData = {
          ...productoData,
          id_original:     idOriginal,
          sku:             (p.sku || '').trim(),
          nombre:          (p.nombre || '').trim(),
          marca:           (p.marca || '').trim(),
          // Campos planos de retrocompatibilidad (primera clasificación)
          seccion:         primeraClasif.seccion      || '',
          subcategoria:    primeraClasif.subcategoria || '',
          tipo:            primeraClasif.tipo          || '',
          descripcion:     (p.descripcion || '').trim(),
          especificaciones: (p.especificaciones || '').trim(),
          proveedor:       (p.proveedor || '').trim(),
          publicado:       parseBoolean(p.publicado),
          destacado:       parseBoolean(p.destacado),
          caracteristicas: (p.caracteristicas || '').trim() || null,
          // Relación categoria (retrocompatibilidad): vincula la primera clasificación
          categoria:       catDocId1 ? catDocId1 : null,
        };
      }

      if (variantesData !== undefined) {
        productoData.variantes = variantesData;
      }

      try {
        const categoriaFallida = (p.clasificaciones || []).find(c =>
          categoriasFallidas.has(`${(c.seccion || '').trim()}__${(c.categoria || '').trim()}`));
        if (categoriaFallida) {
          const key = `${categoriaFallida.seccion.trim()}__${categoriaFallida.categoria.trim()}`;
          throw new Error(`No se pudo guardar la categoría "${categoriaFallida.categoria}": ${categoriasFallidas.get(key)}. El producto quedó sin cambios.`);
        }
        const existente = await strapi.db.query(UID_PRODUCTO).findOne({
          where: { id_original: idOriginal },
          populate: { variantes: { populate: ['portada'] }, clasificaciones: true, categoria: true },
        });

        if (existente) {
          if (isPartialUpdate && allowedProveedoresSet) {
            const provExistente = String(existente.proveedor || '').trim().toLowerCase();
            const provFila      = String(p.proveedor || '').trim().toLowerCase();
            if (!allowedProveedoresSet.has(provExistente)) {
              throw new Error(`El producto pertenece al proveedor "${existente.proveedor || 'sin proveedor'}", que no corresponde al filtro de proveedores seleccionados.`);
            }
            if (provFila && !allowedProveedoresSet.has(provFila)) {
              throw new Error(`El proveedor "${p.proveedor}" no corresponde al filtro de proveedores seleccionados.`);
            }
          }

          const dupVariante = hijos.find(v => (variantesIdCounts.get(`${idOriginal}::${normalizarSku(v.id_original)}`) || 0) > 1);
          if (dupVariante) {
            throw new Error(`Variante duplicada "${dupVariante.id_original}" en hoja Variantes (fila ${dupVariante._excelRow}). Cada variante debe tener un ID único.`);
          }

          const existentes = existente.variantes || [];
          const oldById = new Map(existentes.map(v => [v.id_original, v]));

          if (useFullVariants) {
            asignarIdsAutomaticos(variantesData, existentes);
            const inputIds = new Set((variantesData || []).map(v => v.id_original));
            const hidden = v => v.id_original === `${idOriginal}-v1` ||
              (existentes.length === 1 && !v.volumen && !v.color_nombre);
            const missingReal = existentes.filter(v => !inputIds.has(v.id_original) && !hidden(v));
            if (missingReal.length) {
              throw new Error(`Faltan variantes existentes: ${missingReal.map(v => v.id_original || `ID interno ${v.id}`).join(', ')}. Se conservó el producto sin cambios; restaurá las filas en la hoja Variantes.`);
            }

            if (isPartialUpdate && hijosInline.length > 0) {
              const inlineById = new Map();
              for (const inV of hijosInline) {
                const inId = (inV.id_original || '').trim();
                if (!oldById.has(inId) && !inputIds.has(inId)) {
                  throw new Error(`Variante ${inId} (fila ${inV._excelRow}): no existe en el producto. Usá la hoja Variantes para crear variantes.`);
                }
                inlineById.set(inId, inV);
              }
              for (const v of (variantesData || [])) {
                const oldV = oldById.get(v.id_original);
                const inV  = inlineById.get(v.id_original);
                if (!oldV || !inV) continue;

                const oldSku = String(oldV.sku_ean || '').trim();
                const inSku  = String(inV.sku_ean || '').trim();
                if (inSku !== '' && inSku !== oldSku && v.sku_ean === oldSku) v.sku_ean = inSku;

                if (inV.stock !== '') {
                  const inStock  = parseExcelStock(inV.stock, inV._excelRow);
                  const oldStock = Number(oldV.stock ?? 0);
                  if (inStock !== oldStock && v.stock === oldStock) v.stock = inStock;
                }
                if (inV.precio !== '') {
                  const inPrecio  = parseDecimal(inV.precio);
                  const oldPrecio = Number(oldV.precio ?? 0);
                  if (inPrecio !== oldPrecio && v.precio === oldPrecio) v.precio = inPrecio;
                }
                const inOferta  = parseDecimal(inV.precio_oferta);
                const oldOferta = oldV.precio_oferta != null ? Number(oldV.precio_oferta) : null;
                const curOferta = v.precio_oferta != null ? Number(v.precio_oferta) : null;
                if (inOferta !== oldOferta && curOferta === oldOferta) v.precio_oferta = inOferta;

                if (inV.publicado !== '') {
                  const inPub  = parseBoolean(inV.publicado);
                  const oldPub = Boolean(oldV.publicado);
                  if (inPub !== oldPub && v.publicado === oldPub) v.publicado = inPub;
                }
              }
            }

            const merged = (variantesData || []).map(v => ({ ...(oldById.get(v.id_original) || {}), ...v }));
            merged.push(...existentes.filter(v => !inputIds.has(v.id_original) && hidden(v)));
            if (merged.length) productoData.variantes = merged;
            else delete productoData.variantes;
          }

          if (isPartialUpdate) {
            const byId = oldById;
            const primeraExistente = existente.clasificaciones?.[0] || {};
            const nuevaPrimera = { ...primeraExistente };
            for (const field of ['seccion', 'categoria', 'subcategoria']) {
              if (primeraClasif[field]) nuevaPrimera[field] = primeraClasif[field];
            }
            nuevaPrimera.tipo = primeraClasif.tipo || '';
            const changedCategory = ['seccion', 'categoria'].some(field =>
              String(nuevaPrimera[field] || '').trim() !== String(primeraExistente[field] || '').trim());
            if (changedCategory && nombreCat1 && catDocId1) productoData.categoria = catDocId1;
            if (['seccion', 'categoria', 'subcategoria', 'tipo'].some(field => nuevaPrimera[field]) || String(primeraExistente.tipo || '').trim() !== '') {
              productoData.clasificaciones = [nuevaPrimera, ...(existente.clasificaciones || []).slice(1)];
            }
            if (!useFullVariants && variantesData) {
              for (const v of variantesData) {
                if (!byId.has(v.id_original)) throw new Error(`Variante ${v.id_original} (fila ${hijos.find(h => h.id_original === v.id_original)?._excelRow}): no existe en el producto. Usá la plantilla general para crear variantes.`);
              }
              productoData.variantes = existentes.map(v => ({ ...v, ...(variantesData.find(edit => edit.id_original === v.id_original) || {}) }));
            }
            const finalVariants = productoData.variantes || existentes;
            const effectivePrice = productoData.precio ?? existente.precio;
            const effectiveOffer = productoData.precio_oferta;
            const parentDiscount = effectivePrice > 0 && effectiveOffer > 0 && effectiveOffer < effectivePrice
              ? Math.round((1 - effectiveOffer / effectivePrice) * 100) : 0;
            const variantDiscount = finalVariants.reduce((max, v) => v.precio > 0 && v.precio_oferta > 0 && v.precio_oferta < v.precio
              ? Math.max(max, Math.round((1 - v.precio_oferta / v.precio) * 100)) : max, 0);
            const changedOffer = Number(effectiveOffer ?? 0) !== Number(existente.precio_oferta ?? 0) ||
              finalVariants.length !== existentes.length ||
              finalVariants.some(v => Number(v.precio_oferta ?? 0) !== Number(byId.get(v.id_original)?.precio_oferta ?? 0));
            if (changedOffer) {
              productoData.descuento = Math.max(parentDiscount, variantDiscount);
            }
          } else {
            productoData.clasificaciones = clasificacionesData.map((c, index) => ({
              ...(existente.clasificaciones?.[index]?.id ? { id: existente.clasificaciones[index].id } : {}), ...c,
            }));
          }
          if (Array.isArray(productoData.variantes)) {
            proponerConversiones(productoData.variantes, {
              idOriginalDestino: idOriginal,
              documentIdDestino: existente.documentId,
              nombreDestino: productoData.nombre || existente.nombre || p.nombre || '',
              existingById: oldById,
              skuIndex,
              conversionesPendientesMap,
              idsAutomaticos,
              addLog,
            });
          }
          const range = calcularRangoPrecios({
            precio: productoData.precio !== undefined ? productoData.precio : existente.precio,
            precio_oferta: productoData.precio_oferta !== undefined ? productoData.precio_oferta : existente.precio_oferta,
            variantes: productoData.variantes || existente.variantes || [],
          });
          const needsRangeRepair =
            existente.precio_minimo_calculado === null &&
            range.precio_minimo_calculado !== null &&
            range.precio_minimo_calculado > 0;
          if (!dataHasChanges(productoData, existente) && !needsRangeRepair) {
            sinCambios++;
          } else {
            const variantesFinales = productoData.variantes !== undefined ? productoData.variantes : (existente.variantes || []);
            validarVariantesProducto(variantesFinales);
            Object.assign(productoData, range);
            await strapi.documents(UID_PRODUCTO).update({
              documentId: existente.documentId,
              data: productoData,
              status: 'published',
            });
            actualizados++;
            if (actualizadosDetalle.length < 50) {
              actualizadosDetalle.push(`Fila ${p._excelRow || '?'} · producto ${idOriginal}${p.nombre ? ` (${p.nombre.substring(0, 80)})` : ''}`);
            }
          }
        } else {
          if (isPartialUpdate) {
            const proveedor = (p.proveedor || '').trim();
            const nombre = (p.nombre || '').trim();
            if (!nombre || !proveedor) throw new Error('Para crear un producto complet\u00e1 Nombre y Proveedor.');
            if (allowedProveedoresSet && !allowedProveedoresSet.has(proveedor.toLowerCase())) {
              throw new Error(`El proveedor "${proveedor}" no corresponde al filtro de proveedores seleccionados.`);
            }
            const duplicada = hijos.find(v => (variantesIdCounts.get(`${idOriginal}::${normalizarSku(v.id_original)}`) || 0) > 1);
            if (duplicada) throw new Error(`Variante duplicada "${duplicada.id_original}" en hoja Variantes (fila ${duplicada._excelRow}). Cada variante debe tener un ID \u00fanico.`);
            productoData = {
              ...productoData, id_original: idOriginal, nombre, proveedor,
              clasificaciones: clasificacionesData, categoria: catDocId1 || null,
              descuento: Math.max(maxDescuento, pctDescProd),
            };
          }
          if (useFullVariants) {
            asignarIdsAutomaticos(productoData.variantes);
          }
          if (Array.isArray(productoData.variantes)) {
            proponerConversiones(productoData.variantes, {
              idOriginalDestino: idOriginal,
              nombreDestino: productoData.nombre || p.nombre || '',
              skuIndex,
              conversionesPendientesMap,
              idsAutomaticos,
              addLog,
            });
          }
          validarVariantesProducto(productoData.variantes || []);
          Object.assign(productoData, calcularRangoPrecios(productoData));
          await strapi.documents(UID_PRODUCTO).create({
            data: productoData,
            status: 'published',
          });
          creados++;
        }
      } catch (err) {
        for (const [key, propuesta] of conversionesPendientesMap) {
          if (propuesta.destinoIdOriginal === (p.id_original || '').trim()) conversionesPendientesMap.delete(key);
        }
        errores++;
        const msg = `Fila ${p._excelRow || '?'} · producto ${idOriginal}${p.nombre ? ` (${p.nombre.substring(0, 40)})` : ''}: ${traducirErrorValidacion(err.message)}`;
        erroresList.push(msg);
        addLog(`❌ ${msg}`);
      }
    }

  }

  addLog(`🔄 Republicando ${categoriaIdPorNombre.size} categorías para asentar relaciones...`);
  for (const [keyCat, docId] of categoriaIdPorNombre) {
    try {
      await strapi.documents(UID_CAT).publish({
        documentId: docId
      });
    } catch (e) {
      addLog(`❌ Error al republicar categoría: ${e.message}`);
    }
  }

  const elapsed = ((Date.now() - inicio) / 1000).toFixed(1);
  const resumen = {
    ok: errores === 0 && validacion.productosSinId.length === 0 &&
      validacion.variantesSinPadre.length === 0 && validacion.variantesSinId.length === 0,
    totalProductos:          productos.length,
    productosSinId:          validacion.productosSinId.length,
    variantesOmitidasSinPadre: validacion.variantesSinPadre.length,
    variantesOmitidasSinId:  validacion.variantesSinId.length,
    creados,
    actualizados,
    sinCambios,
    errores,
    erroresList,
    conversionesPendientes: [...conversionesPendientesMap.values()],
    padresConvertidos: [],
    tiempoSegundos: parseFloat(elapsed),
    log,
  };

  addLog('─────────────────────────────────────────────');
  addLog(`${resumen.ok ? '✅ Importación completada' : '⚠️ Importación parcial'} en ${elapsed}s`);
  addLog(`   └ ✅ Creados:       ${creados}`);
  addLog(`   └ 🔄 Actualizados:  ${actualizados}`);
  addLog(`   └ ⏩ Sin cambios:    ${sinCambios}`);
  addLog(`   └ ❌ Errores:       ${errores}`);
  if (actualizadosDetalle.length) {
    addLog('🔄 Productos actualizados:');
    actualizadosDetalle.forEach(detalle => addLog(`   └ ${detalle}`));
    if (actualizados > actualizadosDetalle.length) {
      addLog(`   └ ... y ${actualizados - actualizadosDetalle.length} producto(s) actualizado(s) más`);
    }
  }
  if (validacion.productosSinId.length > 0)
    addLog(`   └ ⏩ Omitidos sin ID:         ${validacion.productosSinId.length}`);
  if (validacion.variantesSinPadre.length > 0)
    addLog(`   └ ⏩ Variantes sin padre:     ${validacion.variantesSinPadre.length} (padre no estaba en hoja Productos)`);
  if (validacion.variantesSinId.length > 0)
    addLog(`   └ ⏩ Variantes sin ID propio: ${validacion.variantesSinId.length}`);
  addLog('─────────────────────────────────────────────');

  // Guardar estado en memoria
  ultimaImportacion = {
    ...resumen,
    fecha: new Date().toISOString(),
  };

  return resumen;
}

// ─── Guardar archivo subido en carpeta temporal segura ────────────────────────
async function guardarArchivo(stream, nombreOriginal) {
  const tmpDir = path.join(os.tmpdir(), 'marybe-import');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  const ext = path.extname(nombreOriginal) || '.xlsx';
  const destino = path.join(tmpDir, `importacion-${Date.now()}${ext}`);

  await new Promise((resolve, reject) => {
    const writer = fs.createWriteStream(destino);
    stream.pipe(writer);
    writer.on('finish', resolve);
    writer.on('error', reject);
  });

  return destino;
}

// ─── Obtener estado de la última importación ──────────────────────────────────
function obtenerUltimaImportacion() {
  return ultimaImportacion;
}

// ─── Verificación de Integridad de Precios ──────────────────────────────────────
async function verificarPreciosIntegridad(strapi) {
  const productos = await strapi.documents(UID_PRODUCTO).findMany({
    populate: ['variantes'],
    where: { publicado: true },
    limit: 10000
  });

  const discrepancias = [];
  let totalRevisados = 0;

  for (const p of productos) {
    if (!p.variantes || p.variantes.length === 0) continue;
    totalRevisados++;

    for (const v of p.variantes) {
      const padreId = p.id_original || String(p.id);
      const sinAtributos = !(v.volumen || '').trim() && !(v.color_nombre || '').trim();
      const esSintetica = v.id_original === `${padreId}-v1` || sinAtributos;

      const precioPadreNum = Number(p.precio) || 0;

      // Si el padre no tiene precio (es null o 0) y esta es una variante real (no fantasma),
      // es el comportamiento esperado: el precio vive en las variantes. No es discrepancia.
      if (precioPadreNum === 0 && !esSintetica) {
        continue;
      }

      // Analizar si hay discrepancia numérica entre variante y producto padre
      if (Number(v.precio) !== precioPadreNum || Number(v.precio_oferta) !== Number(p.precio_oferta)) {

        // Consistente con el nuevo exportador: toda variante sin atributos (sin volumen
        // ni color) es considerada sintética/fantasma.
        // Si el padre no tiene precio, y la variante fantasma SÍ, la perdonamos porque
        // ya agregamos un fallback en el frontend para que la tienda funcione con esta data.
        // Solo es Error Crítico si el padre SÍ tiene precio y la variante fantasma lo contradice.
        const esErrorCritico = esSintetica && precioPadreNum > 0;

        discrepancias.push({
          id_original:            p.id_original || String(p.id),
          nombre:                 p.nombre,
          precio_producto:        p.precio,
          precio_oferta_producto: p.precio_oferta,
          precio_variante:        v.precio,
          precio_oferta_variante: v.precio_oferta,
          volumen:                v.volumen || '',
          color:                  v.color_nombre || '',
          esErrorCritico:         esErrorCritico,
        });
      }
    }
  }

  const erroresCriticos = discrepancias.filter(d => d.esErrorCritico);
  const variacionesValidas = discrepancias.filter(d => !d.esErrorCritico);

  return {
    totalProductos:        productos.length,
    totalRevisados,
    erroresCriticos:       erroresCriticos.length,
    variacionesDiferentes: variacionesValidas.length,
    detalles:              erroresCriticos.slice(0, 100), // hasta 100 errores para el front
  };
}

// ─── Migración one-shot de clasificaciones existentes ─────────────────────────
async function migrarClasificacionesExistentes(strapi, offset = 0, limit = 500) {
  const todos = await strapi.documents(UID_PRODUCTO).findMany({
    populate: {
      clasificaciones: true,
      categoria: true,
    },
    start: offset,
    limit: limit,
  });

  let migrados = 0;
  let omitidos = 0;
  let sinDatos = 0;
  let errores  = 0;
  const erroresList = [];

  for (const prod of todos) {
    if (prod.clasificaciones && prod.clasificaciones.length > 0) {
      omitidos++;
      continue;
    }

    const seccion      = (prod.seccion || prod.categoria?.seccion || '').trim();
    const categoria    = (prod.categoria?.nombre || '').trim();
    const subcategoria = (prod.subcategoria || '').trim();
    const tipo         = (prod.tipo || '').trim();

    if (!seccion && !categoria && !subcategoria && !tipo) {
      sinDatos++;
      continue;
    }

    try {
      await strapi.documents(UID_PRODUCTO).update({
        documentId: prod.documentId,
        data: {
          clasificaciones: [
            { seccion, categoria, subcategoria, tipo }
          ]
        },
        status: 'published',
      });
      migrados++;
    } catch (err) {
      errores++;
      erroresList.push({ id: prod.id_original || prod.documentId, error: err.message });
    }
  }

  return {
    ok: true,
    total: todos.length,
    migrados,
    omitidos,
    sinDatos,
    errores,
    erroresList: erroresList.slice(0, 50),
  };
}

async function confirmarConversion(strapi, conversion) {
  const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };
  if (!conversion || typeof conversion.documentId !== 'string' ||
      typeof conversion.destinoIdOriginal !== 'string' || typeof conversion.varianteId !== 'string' ||
      !conversion.varianteId || !Number.isSafeInteger(conversion.mediaId) || conversion.mediaId <= 0 ||
      !['published', 'draft'].includes(conversion.origenStatus)) {
    fail('La conversión no es válida.', 400);
  }
  return strapi.db.transaction(async () => {
    const docs = strapi.documents(UID_PRODUCTO);
    const origen = await docs.findOne({ documentId: conversion.documentId, status: conversion.origenStatus, populate: ['portada'] });
    if (!origen || normalizarPortadaId(origen.portada) !== conversion.mediaId ||
        origen.id_original !== conversion.id_original || origen.nombre !== conversion.nombre) {
      fail('El producto de origen o su foto cambiaron. Volvé a revisar la conversión.');
    }
    const destinos = await docs.findMany({ filters: { id_original: conversion.destinoIdOriginal }, status: 'published', limit: 2 });
    if (destinos.length !== 1 || destinos[0].documentId === origen.documentId) fail('El producto de destino no es válido.');
    const documentId = destinos[0].documentId;
    const [draft, published] = await Promise.all(['draft', 'published'].map(status => docs.findOne({
      documentId, status, populate: ['variantes', 'variantes.portada'],
    })));
    for (const producto of [draft, published]) {
      const matches = (producto?.variantes || []).filter(v => v.id_original === conversion.varianteId);
      if (matches.length !== 1 || normalizarPortadaId(matches[0].portada) !== null ||
          String(matches[0].sku_ean || '') !== conversion.varianteSku ||
          String(matches[0].volumen || '') !== conversion.volumen ||
          String(matches[0].color_nombre || '') !== conversion.color || producto.nombre !== conversion.destinoNombre) {
        fail('La variante de destino cambió o ya tiene foto. Volvé a revisar la conversión.');
      }
    }
    await docs.update({ documentId, data: { variantes: draft.variantes.map(v => (
      v.id_original === conversion.varianteId ? { id: v.id, portada: conversion.mediaId } : { id: v.id }
    )) } });
    await docs.publish({ documentId });
    const { getJwtSecret } = require('../../../utils/admin-auth');
    const reciboEliminacion = require('jsonwebtoken').sign({
      purpose: 'conversion-confirmada', origen: origen.documentId, destino: documentId,
      varianteId: conversion.varianteId, mediaId: conversion.mediaId,
    }, getJwtSecret(strapi), { expiresIn: '24h' });
    strapi.log.info(`[ImportAdmin] Conversión confirmada: ${origen.documentId} → ${documentId}/${conversion.varianteId}`);
    return { ...conversion, portadaHeredada: true, reciboEliminacion };
  });
}

module.exports = () => ({
  confirmarConversion,
  procesarImportacion,
  upsertCategoria,
  guardarArchivo,
  obtenerUltimaImportacion,
  verificarPreciosIntegridad,
  migrarClasificacionesExistentes,
  // Exportar agruparFilasDuplicadas para tests
  agruparFilasDuplicadas,
});


