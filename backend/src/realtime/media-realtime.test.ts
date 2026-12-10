import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import type { Request, Response } from 'express';
import type { Socket } from 'socket.io';
import pool from '../config/db';
import { updateMedia } from '../modules/media/media.controller';
import { signAuthToken } from '../security/auth-token';
import { initializeSocket } from './socket';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'media-realtime-test-secret-at-least-32-bytes';
after(() => pool.end());

test('direct media edits notify only live admins after a successful write', async (t) => {
  const io = initializeSocket(createServer());
  const id = '11111111-1111-4111-8111-111111111111';
  const token = signAuthToken({ subject: 'env-admin', role: 'admin' });
  const adminEvents: unknown[][] = [];
  const publicEvents: unknown[][] = [];
  io.sockets.sockets.set('admin', {
    data: { isAdmin: true, authToken: token }, connected: true,
    emit: (...args: unknown[]) => { adminEvents.push(args); return true; },
  } as unknown as Socket);
  io.sockets.sockets.set('public', {
    data: {}, connected: true,
    emit: (...args: unknown[]) => { publicEvents.push(args); return true; },
  } as unknown as Socket);

  const row = { id, caption: 'New caption', size: 42 };
  let finishWrite!: (result: { rows: typeof row[] }) => void;
  let write = new Promise<{ rows: typeof row[] }>(resolve => { finishWrite = resolve; });
  t.mock.method(pool, 'query', async (sql: string) => {
    if (sql.startsWith('UPDATE media_files')) return write;
    if (sql.includes('FROM system_settings')) {
      return { rows: [{ version: 1, updated_at: '2025-01-01', notifications: { inAppEnabled: false } }] };
    }
    assert.match(sql, /^INSERT INTO activity_logs/);
    return { rows: [{ id, action: 'UPDATE', resource_type: 'MEDIA', created_at: '2025-01-01' }] };
  });

  const update = () => new Promise<{ caption: string }>((resolve, reject) => {
    const req = { params: { id }, body: { caption: row.caption }, get: () => undefined };
    updateMedia(req as unknown as Request, { json: resolve } as unknown as Response, reject);
  });
  const mediaEvents = () => adminEvents.filter(([event]) => event === 'media:updated');
  try {
    const pending = update();
    assert.deepEqual(adminEvents, []);
    finishWrite({ rows: [row] });
    assert.equal((await pending).caption, row.caption);
    assert.deepEqual(mediaEvents(), [['media:updated', undefined]]);
    assert.deepEqual(publicEvents, []);

    write = Promise.resolve({ rows: [] });
    await assert.rejects(update(), { statusCode: 404 });
    assert.equal(mediaEvents().length, 1);
    assert.deepEqual(publicEvents, []);
  } finally {
    io.sockets.sockets.clear();
    await new Promise<void>(resolve => io.close(() => resolve()));
  }
});
