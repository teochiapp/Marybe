'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const controller = require('../src/api/editor-admin/controllers/editor-admin');

const dbName = `test-editor-cover-${process.pid}-${Date.now()}.db`;
const dbPath = path.join(__dirname, '..', '.tmp', dbName);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
process.env.DATABASE_CLIENT = 'sqlite';
process.env.DATABASE_FILENAME = `.tmp/${dbName}`;
process.env.APP_KEYS ||= 'test-editor-one,test-editor-two';
process.env.API_TOKEN_SALT ||= 'test-editor-api';
process.env.ADMIN_JWT_SECRET ||= 'test-editor-admin';
process.env.TRANSFER_TOKEN_SALT ||= 'test-editor-transfer';
process.env.JWT_SECRET ||= 'test-editor-jwt';

test('borrar portadas usa componentes del draft y conserva las demás variantes tras publicar', { timeout: 180000 }, async () => {
  const app = await require('@strapi/strapi').createStrapi().load();
  const uid = 'api::producto.producto';
  try {
    const media = await app.db.query('plugin::upload.file').create({ data: {
      name: 'cover-test.webp', hash: 'editor-cover-test', ext: '.webp',
      mime: 'image/webp', size: 1, url: '/uploads/cover-test.webp', provider: 'local',
    } });
    const product = await app.documents(uid).create({ status: 'published', data: {
      nombre: 'Editor cover test', id_original: 'EDITOR-COVER', publicado: true,
      variantes: ['A', 'B'].map((suffix, i) => ({
        id_original: `EDITOR-${suffix}`, sku_ean: `779000${i}`, volumen: `${i + 1} ml`,
        precio: 1000 + i, stock: 5 + i, publicado: true, envio: '1', portada: media.id,
      })),
    } });
    const read = status => app.documents(uid).findOne({
      documentId: product.documentId, status, populate: ['variantes', 'variantes.portada'],
    });
    const draft = await read('draft');
    const published = await read('published');
    assert.notEqual(draft.variantes[0].id, published.variantes[0].id);
    const token = jwt.sign({ isAdminImport: true }, app.config.get('plugin.users-permissions.jwtSecret'));
    const ctx = index => ({
      params: { documentId: product.documentId, varianteId: index },
      request: { header: { authorization: `Bearer ${token}` } },
      send: body => ({ status: 200, body }),
      badRequest: message => ({ status: 400, message }),
      unauthorized: message => ({ status: 401, message }),
      internalServerError: message => ({ status: 500, message }),
    });

    const result = await controller.eliminarPortadaVariante(ctx('0'));
    assert.equal(result.status, 200, result.message);
    for (const status of ['draft', 'published']) {
      const updated = await read(status);
      assert.equal(updated.variantes.length, 2);
      assert.equal(updated.variantes[0].portada, null);
      assert.equal(updated.variantes[1].portada.id, media.id);
      assert.deepEqual(updated.variantes.map(v => [v.id_original, v.sku_ean, v.precio, v.stock]),
        draft.variantes.map(v => [v.id_original, v.sku_ean, v.precio, v.stock]));
    }
    assert.equal((await controller.eliminarPortadaVariante(ctx('1'))).status, 200);
    assert.equal((await read('published')).variantes[1].portada, null);
    assert.ok(await app.db.query('plugin::upload.file').findOne({ where: { id: media.id } }));

    const beforeInvalid = await read('published');
    for (const index of ['-1', '0oops', '0.5', '', '99']) {
      assert.equal((await controller.eliminarPortadaVariante(ctx(index))).status, 400);
    }
    const unauthenticated = ctx('0');
    unauthenticated.request.header.authorization = '';
    assert.equal((await controller.eliminarPortadaVariante(unauthenticated)).status, 401);
    assert.deepEqual(await read('published'), beforeInvalid);
  } finally {
    await app.destroy();
    for (const suffix of ['', '-shm', '-wal']) fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
});
