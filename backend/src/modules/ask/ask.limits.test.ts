import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import type { AskResponse } from './ask.contract';
import { createAskRouter } from './ask.routes';

const source = {
  title: 'Campus news', slug: 'campus-news', category: 'News', publishedAt: '2026-01-01',
};
const answered = { code: 'answered' as const, answer: 'Campus games opened [1].', sources: [source] };
const question = "What's happening on campus?";
const payload = (res: Response) => res.json() as Promise<AskResponse>;

async function fixture(t: TestContext) {
  const env = process.env;
  process.env = {
    ...env, NODE_ENV: 'development', ASK_AI_ENABLED: 'true',
    JWT_SECRET: 'local-ask-limits-test-only'.repeat(2),
    ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: 'a'.repeat(32),
    ARTICLE_EXCERPT_WORKERS_AI_TOKEN: 'fixture',
  };
  delete process.env.RENDER;
  delete process.env.RENDER_SERVICE_ID;
  t.after(() => { process.env = env; });

  const metrics: string[] = [];
  const takeVisit = t.mock.fn(async (_visitor: string) => true);
  const reserveNeurons = t.mock.fn(async (_amount: number, _limit: number) => true);
  const readCached = t.mock.fn(async (_key: string): Promise<AskResponse | undefined> => undefined);
  const keywordFallback = t.mock.fn(async () => ({ code: 'fallback' as const, sources: [source] }));
  const generateValidatedAnswer = t.mock.fn(async () => ({ ...answered }));
  const app = express();
  app.use('/api/ask', createAskRouter({
    takeVisit, reserveNeurons, readCached, keywordFallback, generateValidatedAnswer,
    recordMetric: async (metric: string) => { metrics.push(metric); },
  }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  if (!server.listening) await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/ask';
  const post = (path = '', body: unknown = { question }) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { post, takeVisit, reserveNeurons, readCached, keywordFallback, generateValidatedAnswer, metrics };
}

test('visitor admission uses a pseudonym and blocks even cached answers when the limit is reached', async t => {
  const api = await fixture(t);
  api.takeVisit.mock.mockImplementation(async () => false);
  const res = await api.post();
  assert.equal(res.status, 429);
  assert.equal((await payload(res)).code, 'rate_limited');
  assert.match(res.headers.get('cache-control') ?? '', /no-store/);
  assert.match(api.takeVisit.mock.calls[0]!.arguments[0], /^[a-f0-9]{64}$/);
  assert.equal(api.readCached.mock.callCount(), 0);
  assert.equal(api.reserveNeurons.mock.callCount(), 0);
  assert.equal(api.generateValidatedAnswer.mock.callCount(), 0);
  assert.equal(api.keywordFallback.mock.callCount(), 0);
});

test('a failed visitor counter cannot authorize provider use', async t => {
  const api = await fixture(t);
  api.takeVisit.mock.mockImplementation(async () => { throw new Error('counter unavailable'); });
  const res = await api.post();
  assert.equal(res.status, 200);
  assert.equal((await payload(res)).code, 'fallback');
  assert.equal(api.keywordFallback.mock.callCount(), 1);
  assert.equal(api.reserveNeurons.mock.callCount(), 0);
  assert.equal(api.generateValidatedAnswer.mock.callCount(), 0);
});

test('a denied embedding reservation uses only keyword search', async t => {
  const api = await fixture(t);
  api.reserveNeurons.mock.mockImplementation(async () => false);
  const res = await api.post();
  assert.equal(res.status, 200);
  assert.equal((await payload(res)).code, 'fallback');
  assert.deepEqual(api.reserveNeurons.mock.calls[0]!.arguments, [2, 4000]);
  assert.equal(api.generateValidatedAnswer.mock.callCount(), 0);
  assert.equal(api.keywordFallback.mock.callCount(), 1);
});

test('a verified cache hit counts a visit without a neuron reservation', async t => {
  const api = await fixture(t);
  api.readCached.mock.mockImplementation(async () => ({ ...answered }));
  const res = await api.post();
  assert.equal(res.status, 200);
  assert.equal((await payload(res)).code, 'answered');
  assert.equal(api.takeVisit.mock.callCount(), 1);
  assert.equal(api.readCached.mock.callCount(), 1);
  assert.equal(api.reserveNeurons.mock.callCount(), 0);
  assert.equal(api.generateValidatedAnswer.mock.callCount(), 0);
  assert.ok(api.metrics.includes('cached'));
});

test('disabled generation retains visitor limits and keyword retrieval', async t => {
  const api = await fixture(t);
  process.env.ASK_AI_ENABLED = 'false';
  assert.equal((await payload(await api.post())).code, 'fallback');
  assert.equal(api.takeVisit.mock.callCount(), 1);
  assert.equal(api.reserveNeurons.mock.callCount(), 0);
  assert.equal(api.generateValidatedAnswer.mock.callCount(), 0);
});

test('each validated response permits only one feedback metric, even on duplicate submissions', async t => {
  const api = await fixture(t);
  const res = await api.post();
  const result = await payload(res);
  assert.equal(result.code, 'answered');
  const { feedbackToken } = result;
  assert.ok(feedbackToken);
  assert.match(feedbackToken, /^[a-f0-9-]{36}$/i);
  assert.equal(api.generateValidatedAnswer.mock.callCount(), 1);
  for (const rating of ['up', 'down', 'up']) {
    assert.equal((await api.post('/feedback', { token: feedbackToken, rating })).status, 204);
  }
  assert.deepEqual(api.metrics.filter(m => m === 'helpful' || m === 'unhelpful'), ['helpful']);
});
