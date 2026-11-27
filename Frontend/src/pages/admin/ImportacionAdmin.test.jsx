import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import axios from 'axios';
import ImportacionAdmin from './ImportacionAdmin';

jest.mock('axios');

beforeEach(() => {
  localStorage.setItem('admin_jwt', 'test-token');
  jest.clearAllMocks();
});

afterEach(() => localStorage.removeItem('admin_jwt'));

async function upload(response) {
  axios.post.mockResolvedValueOnce({ data: response });
  render(<ImportacionAdmin />);
  fireEvent.change(screen.getByLabelText('Seleccionar archivo Excel'), {
    target: { files: [new File(['xlsx'], 'copia.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: /Importar Productos al Catálogo/i }));
  await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
}

test('una importación parcial muestra el producto y la fila con error, sin éxito falso', async () => {
  await upload({ ok: false, parcial: true, datos: {
    totalProductos: 2, creados: 0, actualizados: 1, sinCambios: 0, errores: 1,
    erroresList: ['Fila 7 · producto P2: falta P2-50'], tiempoSegundos: 0.2, log: [],
  } });
  expect(await screen.findByText('Importación parcial: revisá los errores')).toBeInTheDocument();
  expect(screen.getByText('Fila 7 · producto P2: falta P2-50')).toBeInTheDocument();
  expect(screen.queryByText('¡Importación exitosa!')).not.toBeInTheDocument();
});

test('una importación completa conserva el mensaje de éxito', async () => {
  await upload({ ok: true, parcial: false, datos: {
    totalProductos: 1, creados: 0, actualizados: 1, sinCambios: 0, errores: 0,
    erroresList: [], tiempoSegundos: 0.2, log: [],
  } });
  expect(await screen.findByText('¡Importación exitosa!')).toBeInTheDocument();
});

test('muestra productos padre pasados a variantes y permite eliminarlos desde el resultado', async () => {
  await upload({
    ok: true,
    parcial: false,
    datos: {
      totalProductos: 1,
      creados: 0,
      actualizados: 1,
      sinCambios: 0,
      errores: 0,
      erroresList: [],
      padresConvertidos: [
        {
          documentId: 'doc-viejo-1',
          id_original: 'OLD-1',
          nombre: 'Perfume Viejo',
          sku: 'EAN-OLD-1',
          portadaHeredada: true,
          reciboEliminacion: 'recibo-confirmado',
          destinoIdOriginal: 'P-DEST',
          destinoNombre: 'Perfume Destino',
        },
      ],
      tiempoSegundos: 0.3,
      log: [],
    },
  });

  expect(await screen.findByText(/Productos padre pasados a variantes/i)).toBeInTheDocument();
  expect(screen.getByText('Perfume Viejo')).toBeInTheDocument();
  expect(screen.getByText(/Portada heredada/i)).toBeInTheDocument();

  axios.post.mockResolvedValueOnce({
    data: { ok: true, eliminados: [{ documentId: 'doc-viejo-1' }], errores: [] },
  });

  fireEvent.click(screen.getByRole('button', { name: 'Eliminar viejo' }));

  await waitFor(() =>
    expect(axios.post).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/importacion-admin/eliminar-padres-migrados'),
      { documentIds: ['doc-viejo-1'], recibos: { 'doc-viejo-1': 'recibo-confirmado' } },
      expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } })
    )
  );
  expect(await screen.findByText('✅ Eliminado')).toBeInTheDocument();
});

const propuesta = {
  documentId: 'origen', id_original: 'OLD', nombre: 'Producto origen', sku: 'EAN-OLD',
  mediaId: 501, portada: { id: 501, url: '/uploads/revisar.webp' }, origenStatus: 'published',
  destinoIdOriginal: 'DEST', destinoNombre: 'Producto destino',
  varianteId: 'VAR', varianteSku: 'EAN-VAR', volumen: '100 ml', color: 'Rojo',
};

test('revisa origen, destino y foto y solo copia al confirmar explícitamente', async () => {
  await upload({ ok: true, datos: { conversionesPendientes: [propuesta], padresConvertidos: [] } });
  expect(await screen.findByRole('region', { name: 'Revisar conversiones' })).toBeInTheDocument();
  expect(screen.getByText('Origen: Producto origen (ID OLD)')).toBeInTheDocument();
  expect(screen.getByText('Destino: Producto destino (ID DEST)')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Foto a copiar de Producto origen' })).toHaveAttribute('src', expect.stringContaining('/uploads/revisar.webp'));
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Eliminar viejo' })).not.toBeInTheDocument();
  axios.post.mockResolvedValueOnce({ data: { ok: true, conversion: { ...propuesta, portadaHeredada: true, reciboEliminacion: 'confirmado' } } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar conversión y copiar foto' }));
  await waitFor(() => expect(axios.post).toHaveBeenLastCalledWith(
    expect.stringContaining('/confirmar-conversion'), { confirmar: true, conversion: propuesta },
    expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } }),
  ));
  expect(await screen.findByRole('button', { name: 'Eliminar viejo' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Revisar conversiones' })).not.toBeInTheDocument();
  expect(axios.post).toHaveBeenCalledTimes(2);
});

test('descartar una propuesta no copia fotos ni habilita el borrado del origen', async () => {
  await upload({ ok: true, datos: { conversionesPendientes: [propuesta], padresConvertidos: [] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
  expect(screen.queryByRole('region', { name: 'Revisar conversiones' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Eliminar viejo' })).not.toBeInTheDocument();
  expect(axios.post).toHaveBeenCalledTimes(1);
});

test('una conversión rechazada conserva la propuesta y no habilita eliminar el origen', async () => {
  await upload({ ok: true, datos: { conversionesPendientes: [propuesta], padresConvertidos: [] } });
  axios.post.mockRejectedValueOnce({ response: { data: { error: { message: 'La variante ya tiene foto.' } } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmar conversión y copiar foto' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('La variante ya tiene foto.');
  expect(screen.getByRole('region', { name: 'Revisar conversiones' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Eliminar viejo' })).not.toBeInTheDocument();
});
