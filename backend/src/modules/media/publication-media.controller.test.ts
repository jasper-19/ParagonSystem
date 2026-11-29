import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import { errorHandler } from '../../middlewares/errorHandler';
import { createPublicationMediaHandler } from './publication-media.controller';

const id = '11111111-1111-4111-8111-111111111111';
const master = `media/${id}/large.webp`;
const thumbnail = `media/${id}/thumbnail.webp`;
const bytes = Buffer.from('local-media-fixture');

test('publication media exposes only published references and live administrator previews', async t => {
  const env = process.env;
  process.env = { ...env, NODE_ENV: 'test', MEDIA_DELIVERY_MODE: 'private' };
  t.after(() => { process.env = env; });
  let published = false;
  let liveAdmin = false;
  const reads: string[] = [];
  const handler = createPublicationMediaHandler({
    findStorage: async value => value === id ? { id, storagePath: master, mimeType: 'image/webp' } : null,
    findIds: async path => path === master ? [id] : [],
    isPublished: async (path, ids) => (path === master || path === thumbnail) && ids.includes(id) && published,
    authorize: async token => token === 'local-fixture-token' && liveAdmin,
    read: async (path, { head, range }) => {
      reads.push(path);
      if (range) return new Response(bytes.subarray(1, 4), { status: 206, headers: {
        'Content-Length': '3', 'Content-Range': `bytes 1-3/${bytes.length}`,
      } });
      return new Response(head ? null : bytes, { headers: { 'Content-Length': String(bytes.length) } });
    },
  });
  const app = express();
  app.get('/api/media/objects/*objectPath', handler);
  app.get('/api/media/:id/file', handler);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/media`;
  const byId = `${api}/${id}/file`;
  const byPath = `${api}/objects/${thumbnail}`;

  for (const url of [byId, byPath]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(url, { method, headers: { Range: 'bytes=1-3' } });
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
    }
  }
  assert.equal((await fetch(byId, { headers: { Cookie: 'paragon_session=local-fixture-token' } })).status, 404);
  assert.deepEqual(reads, []);

  liveAdmin = true;
  const admin = await fetch(`${byId}?variant=thumbnail`, { headers: { Cookie: 'paragon_session=local-fixture-token' } });
  assert.equal(admin.status, 200);
  assert.equal(admin.headers.get('location'), null);
  assert.equal(admin.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await admin.arrayBuffer()), bytes);
  assert.deepEqual(reads, [thumbnail]);

  published = true;
  const head = await fetch(byPath, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(await head.text(), '');
  const partial = await fetch(byPath, { headers: { Range: 'bytes=1-3' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), `bytes 1-3/${bytes.length}`);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(1, 4));
  assert.equal((await fetch(byPath, { headers: { Range: 'bytes=0-1,2-3' } })).status, 416);
  assert.equal((await fetch(`${byId}?variant=source`)).status, 404);

  published = false;
  assert.equal((await fetch(byPath)).status, 404);
  published = true;
  process.env.MEDIA_DELIVERY_MODE = 'transition';
  assert.equal((await fetch(byId)).status, 200);
  process.env.MEDIA_DELIVERY_MODE = 'legacy';
  assert.equal((await fetch(byPath)).status, 404);
});
