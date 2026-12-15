import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import db from "../../config/db";
import { cacheKey, readCached } from "./ask.cache";
import { readAskConfig } from "./ask.config";
import { generateValidatedAnswer } from "./ask.validation";

after(async () => { await db.end(); });

const input = { question: "What's happening on campus?", history: [] };
const article = {
  slug: "report", title: "Enrollment report", category: "News", status: "Published",
  publishedAt: "2025-09-01", revision: "original", content: "<p>Enrollment reached 730 students.</p>",
};

function fixture(t: TestContext) {
  const original = { ...process.env };
  t.after(() => { process.env = original; });
  process.env.ASK_AI_ENABLED = "true";
  process.env.ASK_CACHE_MINUTES = "30";
  process.env.ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID = "a".repeat(32);
  process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN = "fixture";
  const key = cacheKey(input, readAskConfig().model)!;
  const state = { rows: [article], fail: false, answer: "Enrollment reached 730 students [1]." };
  const queries = t.mock.method(db, "query", async () => {
    if (state.fail) throw new Error("database offline");
    return { rows: state.rows };
  });
  const provider = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ success: true, result: { response: state.answer } }));
  const generate = () => generateValidatedAnswer(input, new AbortController().signal, key, async () => true);
  return { state, key, provider, queries, generate };
}

test("only standalone allowlisted questions share a model-specific key", () => {
  const key = cacheKey(input, "model-a");
  assert.ok(key);
  assert.equal(cacheKey({ question: "  WHAT'S happening on campus ", history: [] }, "model-a"), key);
  assert.notEqual(cacheKey(input, "model-b"), key);
  for (const question of ["Surprise me with a story.", "Enrollment for personal-example", "Tell me more"]) {
    assert.equal(cacheKey({ question, history: [] }, "model-a"), null);
  }
  assert.equal(cacheKey({ ...input, history: [{ question: "Earlier", answer: "Earlier" }] }, "model-a"), null);
});

test("validated answers recheck live sources without AI, expire and resist caller mutation", async t => {
  const { generate, key, provider, queries } = fixture(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const result = await generate();
  assert.equal(result.code, "answered");
  const before = queries.mock.callCount();
  const cached = await readCached(key);
  assert.deepEqual(cached, result);
  assert.ok(queries.mock.callCount() > before);
  assert.equal(cached?.code, "answered");
  cached.sources.length = 0;
  assert.deepEqual(await readCached(key), result);
  assert.equal(provider.mock.callCount(), 1);
  now += 30 * 60_000;
  assert.equal(await readCached(key), undefined);
});

test("changes to the source or the leading publications invalidate a cached answer", async t => {
  const { generate, key, state } = fixture(t);
  for (const rows of [
    [], [{ ...article, status: "Archived" }], [{ ...article, revision: "corrected" }],
    [{ ...article, publishedAt: "2999-01-01" }], [{ ...article, title: "Edited report" }],
    [{ ...article, slug: "breaking", title: "New coverage" }, article],
  ]) {
    state.rows = [article];
    assert.equal((await generate()).code, "answered");
    assert.ok(await readCached(key));
    state.rows = rows;
    assert.equal(await readCached(key), undefined);
  }
});

test("failed visibility checks and rejected drafts never produce cached responses", async t => {
  const { generate, key, state } = fixture(t);
  assert.equal((await generate()).code, "answered");
  state.fail = true;
  assert.equal(await readCached(key), undefined);
  state.fail = false;
  state.answer = "Enrollment reached 999 students [1].";
  assert.equal((await generate()).code, "fallback");
  assert.equal(await readCached(key), undefined);
});
