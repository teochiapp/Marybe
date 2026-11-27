'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const controller = require('../src/api/importacion-admin/controllers/importacion-admin');
const service = require('../src/api/importacion-admin/services/importacion-admin')();

const dbName = `test-import-conversion-${process.pid}-${Date.now()}.db`;
const dbPath = path.join(__dirname, '..', '.tmp', dbName);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
process.env.DATABASE_CLIENT = 'sqlite';
process.env.DATABASE_FILENAME = `.tmp/${dbName}`;
process.env.APP_KEYS ||= 'test-conversion-one,test-conversion-two';
process.env.API_TOKEN_SALT ||= 'test-conversion-api';
process.env.ADMIN_JWT_SECRET ||= 'test-conversion-admin';
process.env.TRANSFER_TOKEN_SALT ||= 'test-conversion-transfer';
process.env.JWT_SECRET ||= 'test-conversion-jwt';

test('conversión explícita y borrado posterior con Strapi y SQLite aislado', { timeout: 180000 }, async t => {
  const app = await require('@strapi/strapi').createStrapi().load();
  try {
    const uid = 'api::producto.producto';
    const docs = app.documents(uid);
    const media = await app.db.query('plugin::upload.file').create({ data: {
      name: 'conversion.webp', hash: 'conversion-test', ext: '.webp',
      mime: 'image/webp', size: 1, url: '/uploads/conversion.webp', provider: 'local',
    } });
    const origen = await docs.create({ status: 'published', data: {
      id_original: 'OLD', nombre: 'Origen', publicado: true, precio: 1000, portada: media.id,
    } });
    const destino = await docs.create({ status: 'published', data: {
      id_original: 'DEST', nombre: 'Destino', publicado: true,
      variantes: ['A', 'B'].map(suffix => ({
        id_original: suffix, sku_ean: `EAN-${suffix}`, volumen: '100 ml', color_nombre: 'Rojo',
        precio: 1000, stock: 5, publicado: true, envio: '1',
      })),
    } });
    const conversion = {
      documentId: origen.documentId, id_original: 'OLD', nombre: 'Origen', origenStatus: 'published',
      mediaId: media.id, destinoIdOriginal: 'DEST', destinoNombre: 'Destino',
      varianteId: 'A', varianteSku: 'EAN-A', volumen: '100 ml', color: 'Rojo',
    };
    const token = jwt.sign({ isAdminImport: true }, app.config.get('plugin.users-permissions.jwtSecret'));
    const ctx = body => ({
      request: { body, header: { authorization: `Bearer ${token}` } },
      send: body => ({ status: 200, body }), badRequest: message => ({ status: 400, message }),
      unauthorized: message => ({ status: 401, message }),
      internalServerError: message => ({ status: 500, message }),
      throw: (status, message) => { throw Object.assign(new Error(message), { status }); },
    });
    const read = () => docs.findOne({ documentId: destino.documentId, status: 'published', populate: ['variantes', 'variantes.portada'] });
    let confirmado;

    await t.test('requiere autenticación y confirmación, y rechaza una revisión desactualizada', async () => {
      const unauthorized = ctx({ confirmar: true, conversion });
      unauthorized.request.header.authorization = '';
      assert.equal((await controller.confirmarConversion(unauthorized)).status, 401);
      assert.equal((await controller.confirmarConversion(ctx({ conversion }))).status, 400);
      for (const changes of [{ mediaId: media.id + 99 }, { varianteSku: 'OTRO' }, { varianteId: 'NO-EXISTE' }]) {
        await assert.rejects(() => service.confirmarConversion(app, { ...conversion, ...changes }), { status: 409 });
      }
      assert.equal((await read()).variantes[0].portada, null);
      const deletion = await controller.eliminarPadresMigrados(ctx({ documentIds: [origen.documentId] }));
      assert.equal(deletion.body.eliminados.length, 0);
    });

    await t.test('copia solo la foto aprobada y conserva el origen y las demás variantes', async () => {
      const res = await controller.confirmarConversion(ctx({ confirmar: true, conversion }));
      assert.equal(res.status, 200, res.message);
      confirmado = res.body.conversion;
      assert.ok(confirmado.reciboEliminacion);
      const actual = await read();
      assert.equal(actual.variantes[0].portada.id, media.id);
      assert.equal(actual.variantes[1].portada, null);
      assert.deepEqual(actual.variantes.map(v => [v.id_original, Number(v.precio), v.stock]), [['A', 1000, 5], ['B', 1000, 5]]);
      assert.ok(await docs.findOne({ documentId: origen.documentId, status: 'published' }));
      await assert.rejects(() => service.confirmarConversion(app, conversion), { status: 409 });
    });

    await t.test('el borrado es una acción posterior que requiere la conversión confirmada', async () => {
      const res = await controller.eliminarPadresMigrados(ctx({
        documentIds: [origen.documentId], recibos: { [origen.documentId]: confirmado.reciboEliminacion },
      }));
      assert.equal(res.body.eliminados.length, 1);
      assert.equal(await docs.findOne({ documentId: origen.documentId, status: 'published' }), null);
      assert.equal((await read()).variantes[0].portada.id, media.id);
      assert.ok(await app.db.query('plugin::upload.file').findOne({ where: { id: media.id } }));
    });
  } finally {
    await app.destroy();
    for (const suffix of ['', '-shm', '-wal']) fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
});
