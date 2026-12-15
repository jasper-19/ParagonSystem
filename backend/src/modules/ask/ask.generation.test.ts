import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateDraft } from './ask.generation';

const env = {
  ASK_AI_ENABLED: 'true',
  ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: 'a'.repeat(32),
  ARTICLE_EXCERPT_WORKERS_AI_TOKEN: 'mock-credential',
};
const evidence = [{
  revision: 'server-only-revision',
  source: {
    slug: 'server-only-slug', title: 'Campus enrollment', category: 'News',
    publishedAt: '2025-08-12T00:00:00Z', image: 'https://images.invalid/example',
  },
  paragraphs: ['Enrollment reached 730 students.'],
}];
const retrieve = async () => ({ code: 'ready' as const, evidence });
const question = 'Ilang students ang enrolled?';
const reply = (response: unknown) => Response.json({ success: true, result: { response } });

for (const response of ['1', '{"ids":[1]}', '```json\n{"ids":[1]}\n```', { ids: [1] }]) {
test('copies and cites the selected sentence for ' + JSON.stringify(response), async () => {
  const result = await generateDraft(question, { env, retrieve, request: async () => reply(response) });
  assert.equal(result.code, 'draft');
  assert.equal(result.answer, 'Enrollment reached 730 students [1].');
  assert.deepEqual(result.evidence, evidence);
});
}

test('out-of-range or duplicate sentence selections return only fallback sources', async () => {
  for (const selection of ['999', '1,1', '{"ids":[0]}', '{"ids":[1],"answer":"extra"}']) {
    const result = await generateDraft(question, { env, retrieve, request: async () => reply(selection) });
    assert.deepEqual(result, { code: 'fallback', sources: evidence.map(item => item.source) }, selection);
  }
});

test('cancellation stops an in-flight generation and skips calls after cancelled retrieval', async () => {
  const controller = new AbortController();
  let calls = 0;
  const request = async (_url: unknown, init?: RequestInit) => {
    calls++;
    controller.abort();
    init?.signal?.throwIfAborted();
    return reply('Enrollment reached 730 students [1].');
  };
  const result = await generateDraft(question, { env, retrieve, request, signal: controller.signal });
  assert.equal(result.code, 'fallback');
  const pending = new AbortController();
  await generateDraft(question, {
    env, request, signal: pending.signal,
    retrieve: async () => { pending.abort(); return retrieve(); },
  });
  assert.equal(calls, 1);
});

test('disabled generation and missing credentials skip retrieval and generation', async () => {
  let calls = 0;
  for (const overrides of [
    { ASK_AI_ENABLED: 'false' }, { ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: '' },
    { ARTICLE_EXCERPT_WORKERS_AI_TOKEN: '' }, { ASK_MAX_OUTPUT_TOKENS: '301' },
    { ASK_AI_MODEL: 'invalid-model' },
  ]) {
    const result = await generateDraft(question, {
      env: { ...env, ...overrides },
      retrieve: async () => { calls++; return retrieve(); },
      request: async () => { calls++; return reply('Answer [1]'); },
    });
    assert.equal(result.code, 'unavailable');
  }
  assert.equal(calls, 0);
});

test('denied generation budget preserves article cards and never calls the provider', async () => {
  let calls = 0;
  let cost = 0;
  const result = await generateDraft(question, {
    env, retrieve, reserve: async amount => { cost = amount; return false; },
    request: async () => { calls++; return reply('Answer [1]'); },
  });
  assert.ok(Number.isSafeInteger(cost) && cost > 0);
  assert.equal(calls, 0);
  assert.deepEqual(result, { code: 'fallback', sources: [evidence[0]!.source] });
});

test('insufficient retrieval never calls the provider', async () => {
  let calls = 0;
  const result = await generateDraft(question, {
    env, retrieve: async () => ({ code: 'insufficient', evidence: [] }),
    request: async () => { calls++; return reply('Answer [1]'); },
  });
  assert.equal(calls, 0);
  assert.equal(result.code, 'insufficient');
});

test('generation uses a bounded multilingual prompt and keeps source links on the server', async () => {
  const answer = 'May 730 na estudyante [1].';
  const requests: RequestInit[] = [];
  const result = await generateDraft(question, {
    env: { ...env, ASK_MAX_OUTPUT_TOKENS: '180' }, retrieve,
    request: async (_url, init) => { requests.push(init ?? {}); return reply(answer); },
  });
  assert.equal(requests.length, 1);
  const init = requests[0]!;
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal);
  const body = JSON.parse(String(init.body));
  assert.equal(body.max_tokens, 180);
  assert.deepEqual(body.messages.map((m: { role: string }) => m.role), ['system', 'user']);
  for (const language of ['English', 'Filipino', 'Taglish']) {
    assert.match(body.messages[0].content, new RegExp(language, 'i'));
  }
  assert.ok(!body.messages[0].content.includes(question));
  assert.ok(body.messages[1].content.includes(question));
  assert.match(body.messages[1].content, /730 students/);
  assert.doesNotMatch(String(init.body), /server-only-slug|server-only-revision|images\.invalid|mock-credential/);
  assert.equal(result.code, 'draft');
  assert.equal(result.answer, answer);
  assert.deepEqual(result.evidence, evidence);
});

test('normalizes multiline responses and rejects empty or malformed citations', async () => {
  const request = async () => reply('Enrollment [1].\r\n\r\nTotal: 730 [1].');
  const draft = await generateDraft(question, { env, retrieve, request });
  assert.equal(draft.code, 'draft');
  assert.equal(draft.answer, 'Enrollment [1].\n\nTotal: 730 [1].');
  for (const text of ['[1]', '... [1] [1]', 'Claim [1] [xyz]']) {
    const result = await generateDraft(question, { env, retrieve, request: async () => reply(text) });
    assert.equal(result.code, 'fallback');
  }
});

test('the exact provider abstention is distinct from a provider failure', async () => {
  const result = await generateDraft(question, { env, retrieve, request: async () => reply('INSUFFICIENT') });
  assert.equal(result.code, 'insufficient');
});

test('invalid responses and outages fall back without retrying or leaking diagnostic details', async () => {
  for (const respond of [
    () => reply('Uncited claim'), () => reply('  '), () => reply(null),
    () => reply('Wrong source [2]'), () => reply('One valid [1] but one invalid [0]'),
    () => reply('https://example.invalid [1]'), () => reply('x'.repeat(2000) + ' [1]'),
    () => Response.json({ success: true, result: { response: 'Claim [1]' }, extra: 'x'.repeat(32768) }),
    () => Response.json({ success: true, result: { response: 'Claim [1]', finish_reason: 'length' } }),
    () => reply('<script>unsafe</script> [1]'),
    () => Response.json({ success: false, result: { response: 'Claim [1]' } }),
    () => new Response('provider-diagnostic', { status: 429 }),
    () => new Response('provider-diagnostic', { status: 503 }),
    () => new Response('invalid-json'),
    () => { throw new DOMException('provider-diagnostic', 'TimeoutError'); },
    () => { throw new Error('provider-diagnostic'); },
  ]) {
    let calls = 0;
    const result = await generateDraft(question, {
      env, retrieve, request: async () => { calls++; return respond(); },
    });
    assert.equal(result.code, 'fallback');
    assert.deepEqual(result.sources, [evidence[0]!.source]);
    assert.equal(calls, 1);
    assert.doesNotMatch(JSON.stringify(result), /provider-diagnostic|mock-credential|Uncited claim/);
  }
});
