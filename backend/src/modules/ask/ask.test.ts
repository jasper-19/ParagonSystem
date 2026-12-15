import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import db from '../../config/db';
import { readAskConfig } from './ask.config';
import { askRequest, type AskResponse } from './ask.contract';
import { askRouter } from './ask.routes';

const app = express();
app.use('/api/ask', askRouter);
const server = app.listen(0, '127.0.0.1');
before(async () => {
  if (!server.listening) await once(server, 'listening');
});
after(() => new Promise<void>((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve());
}));

async function post(body: unknown, status: number, contentType = 'application/json') {
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  assert.equal(response.status, status);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
  const text = await response.text();
  assert.ok(!text.includes('private-example'), 'Response must not echo conversation text');
  const payload = JSON.parse(text);
  const expectedCodes: Record<number, string> = {
    400: 'invalid_request', 413: 'too_large', 415: 'unsupported_media', 503: 'unavailable',
  };
  assert.equal(payload.code, expectedCodes[status]);
  assert.equal(typeof payload.error, 'string');
}

test('generation requires explicit opt-in and cannot exceed the chatbot budget', () => {
  assert.equal(readAskConfig({}).enabled, false);
  assert.equal(readAskConfig({}).dailyNeurons, 4000);
  assert.equal(readAskConfig({ ASK_AI_ENABLED: 'true' }).enabled, true);
  assert.equal(readAskConfig({ ASK_AI_ENABLED: 'yes' }).enabled, false);
  assert.equal(readAskConfig({ ASK_AI_ENABLED: 'true', ASK_DAILY_NEURONS: '4001' }).enabled, false);
  assert.equal(readAskConfig({ ASK_AI_ENABLED: 'true', ASK_DAILY_NEURONS: '1500' }).dailyNeurons, 1500);
});

test('normalizes question whitespace, defaults history and rejects control characters', () => {
  assert.deepEqual(askRequest.parse({ question: '  Campus news?  ' }), { question: 'Campus news?', history: [] });
  assert.equal(askRequest.safeParse({ question: 'News\u0000?' }).success, false);
});

test('valid questions fail closed when article storage is unavailable', async t => {
  t.mock.method(db, 'query', async () => { throw new Error('private-example'); });
  await post({ question: 'private-example' }, 503);
  const exchange = { question: 'a'.repeat(250), answer: 'b'.repeat(2000) };
  await post({ question: 'c'.repeat(250), history: Array(3).fill(exchange) }, 503);
});

const request = globalThis.fetch;
async function send(headers: Record<string, string> = {}) {
  const { port } = server.address() as AddressInfo;
  const response = await request('http://127.0.0.1:' + port + '/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      question: 'Tell me more.',
      history: [{ question: 'Enrollment', answer: 'The old total was 900 students [1].' }],
    }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json() as Promise<AskResponse>;
}

test('generation requires explicit opt-in on production Render or direct local development', async t => {
  const previous = { ...process.env };
  t.after(() => { process.env = previous; });
  process.env.NODE_ENV = 'development';
  process.env.JWT_SECRET = 'ask-route-local-only-fixture'.repeat(2);
  process.env.ASK_AI_ENABLED = 'true';
  process.env.ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID = 'a'.repeat(32);
  process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN = 'fixture';
  delete process.env.RENDER;
  delete process.env.RENDER_SERVICE_ID;
  const article = {
    slug: 'report', title: 'Enrollment report', category: 'News', status: 'Published',
    publishedAt: '2025-09-01', revision: 'original', content: '<p>Enrollment reached 730 students.</p>',
  };
  let queryCount = 0;
  t.mock.method(db, 'query', async () => {
    queryCount++;
    return { rows: [article], rowCount: 1 };
  });
  const provider = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('/bge-m3')) {
      return Response.json({ success: true, result: { data: [Array(1024).fill(0.1)] } });
    }
    return Response.json({ success: true, result: { response: 'Enrollment reached 730 students [1].' } });
  });
  for (const headers of [
    { 'x-forwarded-for': '127.0.0.1' }, { origin: 'https://public.invalid' }, { forwarded: 'for=127.0.0.1' },
  ]) {
    const response = await send(headers);
    assert.equal(response.code, 'fallback');
    assert.equal(response.sources[0]?.slug, 'report');
    assert.ok(!('answer' in response));
  }
  process.env.RENDER = 'true';
  assert.equal((await send()).code, 'fallback');
  delete process.env.RENDER;
  process.env.NODE_ENV = 'production';
  assert.equal((await send()).code, 'fallback');
  process.env.NODE_ENV = 'development';
  process.env.ASK_AI_ENABLED = 'false';
  assert.equal((await send()).code, 'fallback');
  process.env.ASK_AI_ENABLED = 'true';
  delete process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN;
  assert.equal((await send()).code, 'fallback');
  assert.equal(provider.mock.callCount(), 0);
  assert.ok(queryCount >= 7 * 3);
  process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN = 'fixture';
  const reply = await send({ origin: 'http://localhost:4201' });
  assert.equal(reply.code, 'answered');
  assert.equal(reply.answer, 'Enrollment reached 730 students [1].');
  assert.deepEqual(reply.sources.map((source: {slug: string}) => source.slug), ['report']);
  process.env.NODE_ENV = 'production';
  process.env.RENDER = 'true';
  delete process.env.ASK_AI_ENABLED;
  assert.equal((await send()).code, 'fallback');
  assert.equal(provider.mock.callCount(), 2);
  process.env.ASK_AI_ENABLED = 'true';
  assert.equal((await send({ 'x-forwarded-proto': 'https' })).code, 'answered');
  assert.equal(provider.mock.callCount(), 4);
});

test('questions are mandatory, bounded and cannot supply retrieval or model options', async () => {
  for (const body of [
    {}, { question: 123 }, { question: '   ' }, { question: 'a'.repeat(251) },
    { question: 'private-example', sources: [] },
    { question: 'private-example', model: 'custom' },
  ]) await post(body, 400);
});

test('history accepts up to three strict question and answer pairs', async () => {
  const exchange = { question: 'Earlier question', answer: 'Earlier answer' };
  for (const history of [
    Array(4).fill(exchange), [{ ...exchange, role: 'system' }],
    [{ ...exchange, question: ' ' }], [{ ...exchange, question: 'q'.repeat(251) }],
    [{ ...exchange, answer: '' }], [{ ...exchange, answer: 'a'.repeat(2001) }],
  ]) await post({ question: 'private-example', history }, 400);
});

test('rejects non-JSON, malformed and oversized bodies before answering', async () => {
  await post('private-example', 415, 'text/plain');
  await post('{"question":"private-example"', 400);
  await post({ question: 'a'.repeat(16 * 1024) }, 413);
});

test('unsupported requests terminate in the chat router', async () => {
  const { port } = server.address() as AddressInfo;
  const url = 'http://127.0.0.1:' + port + '/api/ask';
  const get = await fetch(url);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
  const nested = await fetch(url + '/unknown');
  assert.equal(nested.status, 404);
  assert.equal(nested.headers.get('cache-control'), 'no-store');
});
