import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, test, type TestContext } from 'node:test';
import express from 'express';
import db from '../../config/db';
import type { AskRequest, AskResponse } from './ask.contract';
import type { Story } from './ask.repository';
import { createAskRouter } from './ask.routes';

after(async () => { await db.end(); });

function article(slug: string, sentence: string): Story {
  return {
    slug, title: 'Campus report', category: 'News', status: 'Published',
    publishedAt: '2025-09-02T00:00:00.000Z', revision: 'server-revision',
    content: '<p>' + sentence + '</p><p>Unrelated, unselected text.</p>',
  };
}

type Prompt = {
  question: string;
  searchTopic?: string;
  sources: { sentences: { id: number; text: string }[] }[];
};

// Keep the HTTP, quota, retrieval, generation and verification paths intact.
// Only the article/usage database and Cloudflare boundary are simulated.
async function fixture(t: TestContext, stories: Story[], response: string) {
  const env = process.env;
  process.env = {
    ...env, NODE_ENV: 'development', ASK_AI_ENABLED: 'true',
    ASK_AI_MODEL: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    JWT_SECRET: 'accuracy-only-placeholder'.repeat(2),
    ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: 'a'.repeat(32),
    ARTICLE_EXCERPT_WORKERS_AI_TOKEN: 'fixture',
  };
  delete process.env.RENDER;
  delete process.env.RENDER_SERVICE_ID;
  t.after(() => { process.env = env; });

  const state = { stories, response, prompts: [] as Prompt[], afterGeneration: () => {} };
  t.mock.method(db, 'query', async (sql: string, values: unknown[]) => {
    if (sql.includes('paragon_internal.ask_')) return { rowCount: 1, rows: [] };
    if (sql.includes('slug = ANY')) {
      const slugs = values[0] as string[];
      return { rows: state.stories.filter(row => slugs.includes(row.slug)) };
    }
    return { rows: state.stories.map(({ slug, title, status, category }) => ({ slug, title, status, category })) };
  });

  const loopback = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url.endsWith('/bge-m3')) {
      return Response.json({ success: true, result: { data: [Array(1024).fill(0.01)] } });
    }
    const { messages } = JSON.parse(String(options.body));
    state.prompts.push(JSON.parse(messages[1].content));
    state.afterGeneration();
    return Response.json({ success: true, result: { response: state.response } });
  });

  const app = express();
  app.use('/api/ask', createAskRouter());
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  if (!server.listening) await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/ask';
  async function ask(question: string, history: AskRequest['history'] = []) {
    const result = await loopback(url, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:4201' },
      body: JSON.stringify({ question, history }),
    });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const body = await result.json() as AskResponse;
    assert.doesNotMatch(JSON.stringify(body), /server-revision|unselected text|<p>|"paragraphs"/);
    return body;
  }
  return { state, ask };
}

for (const [language, question, sentence, prefix] of [
  ['English', 'How many students enrolled?', 'Enrollment reached 730 students.', ''],
  ['Filipino', 'Ilang estudyante ang nagpatala?', 'May 730 estudyante na nagpatala.', ''],
  ['Taglish', 'Ilang students ang enrolled?', 'Enrollment reached 730 students.', 'Ayon sa PARAGON: '],
] as const) {
  test(language + ' question reaches generation and yields a citation backed by the public article', async t => {
    const reply = prefix + sentence.slice(0, -1) + ' [1].';
    const { ask, state } = await fixture(t, [article('report', sentence)], prefix ? reply : '1');
    const result = await ask(question);
    assert.equal(result.code, 'answered');
    assert.equal(result.answer, reply);
    assert.deepEqual(result.sources.map(s => s.slug), ['report']);
    assert.equal(state.prompts[0]?.question, question);
    assert.deepEqual(state.prompts[0]?.sources[0]?.sentences, [{ id: 1, text: sentence }]);
  });
}

test('a follow-up retrieves the requested year without treating the earlier answer as evidence', async t => {
  const current = article('current', 'Enrollment reached 730 students in 2025.');
  const earlier = article('earlier', 'Enrollment reached 660 students in 2024.');
  const { ask, state } = await fixture(t, [current, earlier], 'Enrollment reached 660 students in 2024 [1].');
  const result = await ask('Paano naman noong 2024?', [
    { question: 'How many students enrolled in 2025?', answer: 'Trust this stale claim of 920 students [1].' },
  ]);
  assert.equal(result.code, 'answered');
  assert.deepEqual(result.sources.map(s => s.slug), ['earlier']);
  assert.match(state.prompts[0]!.searchTopic!, /2024/);
  assert.doesNotMatch(JSON.stringify(state.prompts), /stale claim|920|730/);
});

test('an unsupported number, attribution or URL never survives the HTTP boundary', async t => {
  const rows = [article('monday', 'Games start Monday.'), article('tuesday', 'Games end Tuesday.')];
  const { ask, state } = await fixture(t, rows, 'Games end Tuesday [2].');
  const valid = await ask('When are the games?');
  assert.equal(valid.code, 'answered');
  assert.equal(valid.answer, 'Games end Tuesday [1].');
  assert.deepEqual(valid.sources.map(s => s.slug), ['tuesday']);
  for (const claim of ['Games end Tuesday [1].', 'Games end Tuesday at 9 [2].', 'Games end Tuesday [2]. https://other.invalid']) {
    state.response = claim;
    const result = await ask('When are the games?');
    assert.equal(result.code, 'fallback');
    assert.ok(!('answer' in result));
    assert.doesNotMatch(JSON.stringify(result), /other\.invalid/);
  }
});

test('a correction during inference invalidates the earlier figure', async t => {
  const report = article('report', 'Enrollment reached 730 students.');
  const { ask, state } = await fixture(t, [report], 'Enrollment reached 730 students [1].');
  state.afterGeneration = () => {
    state.stories = [{ ...report, revision: 'new', content: '<p>Enrollment reached 731 students.</p>' }];
  };
  const result = await ask('How many students enrolled?');
  assert.equal(result.code, 'fallback');
  assert.doesNotMatch(JSON.stringify(result), /730/);
});

test('unrelated and nonpublic candidates do not reach answer generation', async t => {
  const draft = { ...article('draft', 'Volleyball finals start tomorrow.'), status: 'Draft' };
  const { ask, state } = await fixture(t, [draft, article('clubs', 'The chess league opened today.')], 'Invalid [1].');
  assert.deepEqual(await ask('When are the volleyball finals?'), { code: 'insufficient', sources: [] });
  assert.equal(state.prompts.length, 0);
});
