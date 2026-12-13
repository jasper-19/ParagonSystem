import assert from "node:assert/strict";
import { after, test } from "node:test";
import db from "../../config/db";
import { indexPendingArticles, queryEmbedding } from "./semantic-embeddings";

after(async () => { await db.end(); });

test("Workers AI embeddings respect request limits, article revisions and provider failures", async t => {
  const config = {
    ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: "a".repeat(32),
    ARTICLE_EXCERPT_WORKERS_AI_TOKEN: "fixture",
  };
  const previous = Object.keys(config).map(key => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const vector = Array<number>(1024).fill(0.01);
  let reply = () => Response.json({ success: true, result: { data: [vector] } });
  const requests: string[][] = [];
  const provider = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.match(url, /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/a{32}\/ai\/run\/@cf\/baai\/bge-m3$/);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal);
    requests.push(JSON.parse(String(options.body)).text);
    return reply();
  });
  const article = {
    article_id: "article1", revision: "revision1", title: "Campus", author: "Writer",
    category: "News", tags: ["tag"], excerpt: "Intro",
    content: '<script>invisible</script><style>invisible</style><p title="hidden">Text</p>' + "x".repeat(5000),
  };
  const writes: unknown[] = [];
  const queue = t.mock.method(db, "query", async (sql: string, args: unknown[]) => {
    if (sql.includes("SKIP LOCKED")) {
      assert.match(sql, /lower\(a.status::text\) = 'published'/);
      assert.match(sql, /next_attempt_at = now\(\) \+ interval/);
      assert.deepEqual(args, [4]);
      return { rows: [article] };
    }
    assert.match(sql, /e.revision = r.revision/);
    writes.push(JSON.parse(String(args[0])));
    return { rows: [] };
  });

  Object.assign(process.env, config);
  delete process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN;
  assert.equal(await queryEmbedding("campus"), null);
  await indexPendingArticles();
  Object.assign(process.env, config);
  assert.equal(await queryEmbedding("x".repeat(256)), null);
  assert.equal(queue.mock.callCount(), 0);
  assert.equal(provider.mock.callCount(), 0);
  assert.deepEqual(await queryEmbedding(" campus "), vector);
  assert.deepEqual(requests[0], ["campus"]);
  await indexPendingArticles();
  const input = requests[1]?.[0] ?? "";
  assert.match(input, /^Campus Writer News tag Intro Text/);
  assert.equal(input.length, 4000);
  assert.doesNotMatch(input, /invisible|hidden|<|>/);
  assert.deepEqual(writes, [[{ article_id: article.article_id, revision: article.revision, embedding: vector }]]);

  reply = () => Response.json({ success: true, result: { data: [[1, 2]] } });
  assert.equal(await queryEmbedding("bad shape"), null);
  await indexPendingArticles();
  assert.equal(writes.length, 1);
  reply = () => { throw new Error("timeout"); };
  assert.equal(await queryEmbedding("timeout"), null);
  reply = () => new Response(null, { status: 429 });
  assert.equal(await queryEmbedding("rate limited"), null);
  const calls = provider.mock.callCount();
  await indexPendingArticles();
  assert.equal(await queryEmbedding("cooldown"), null);
  assert.equal(provider.mock.callCount(), calls);
});
