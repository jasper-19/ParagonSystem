import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import db from "../../config/db";
import { suggestArticleExcerpt } from "./article-excerpt";

after(async () => { await db.end(); });

test("excerpt generation uses the published database text and fails closed when inference is unavailable", async (t) => {
  const accountKey = "ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID";
  const tokenKey = "ARTICLE_EXCERPT_WORKERS_AI_TOKEN";
  const previousAccount = process.env[accountKey];
  const previousToken = process.env[tokenKey];
  t.after(() => {
    for (const [key, value] of [[accountKey, previousAccount], [tokenKey, previousToken]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    mock.restoreAll();
  });
  process.env[accountKey] = "a".repeat(32);
  process.env[tokenKey] = "test-token";

  const id = "11111111-1111-4111-8111-111111111111";
  let published = false;
  mock.method(db, "query", async (sql: string, args: string[]) => {
    assert.match(sql, /^SELECT title, content FROM articles WHERE id = \$1 AND LOWER\(status::text\) = 'published'$/);
    assert.deepEqual(args, [id]);
    return { rows: published ? [{ title: "Campus event", content: '<style>Legacy stylesheet</style><p>Event today.</p><img src="private.jpg"><p>Open to students.</p>' }] : [] };
  });
  let quotaExhausted = false;
  const provider = mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    const sent = JSON.parse(String(options.body));
    assert.deepEqual(JSON.parse(sent.messages[1].content), { title: "Campus event", body: "Event today. Open to students." });
    return quotaExhausted
      ? new Response("provider details", { status: 429 })
      : Response.json({ success: true, result: { response: "A campus event takes place today." } });
  });

  await assert.rejects(suggestArticleExcerpt(id), { statusCode: 404 });
  assert.equal(provider.mock.callCount(), 0);
  published = true;
  assert.deepEqual(await suggestArticleExcerpt(id), { excerpt: "A campus event takes place today." });
  quotaExhausted = true;
  await assert.rejects(suggestArticleExcerpt(id), { statusCode: 503 });
  assert.equal(provider.mock.callCount(), 2);
  delete process.env[tokenKey];
  await assert.rejects(suggestArticleExcerpt(id), { statusCode: 503 });
  assert.equal(provider.mock.callCount(), 2);
});
