import assert from "node:assert/strict";
import { after, test } from "node:test";
import db from "../../config/db";
import { retrieveEvidence } from "./ask.retrieval";
import { load } from "./ask.repository";

after(async () => { await db.end(); });

test("a size-limited body cannot supply a partial closing paragraph", async t => {
  t.mock.method(db, "query", async () => ({ rows: [{
    ...article, truncated: true, content: "<p>First report.</p><p>Enrollment will increase",
  }] }));
  const rows = await load([article.slug]);
  assert.equal(rows[0]?.content, "<p>First report.</p>");
});

const article = {
  slug: "figures", title: "Enrollment hits 2,395", category: "News", status: "Published",
  publishedAt: "2025-10-01", content: "<p>A total of 2,395 students attended classes.</p>",
};

test("missing search vector uses parameterized public keywords then rechecks publication", async t => {
  let fallback = false;
  t.mock.method(db, "query", async (sql: string, values: unknown[]) => {
    if (sql.includes("search_vector")) {
      throw Object.assign(new Error('column "search_vector" does not exist'), { code: "42703" });
    }
    assert.match(sql, /lower\(status::text\) = 'published'/);
    assert.match(sql, /published_at <= now\(\)/);
    assert.ok(!sql.includes("enrollment"));
    if (sql.includes("ILIKE ANY")) {
      assert.deepEqual(values[0], ["%enrollment%"]);
      fallback = true;
      return { rows: [{ slug: article.slug }] };
    }
    assert.deepEqual(values, [[article.slug]]);
    return { rows: [article] };
  });
  const result = await retrieveEvidence("Enrollment");
  assert.ok(fallback);
  assert.equal(result.code, "ready");
  assert.equal(result.evidence[0]?.source.slug, article.slug);
});

test("weak keywords use semantic candidates but never supply an unpublished body", async t => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  process.env.ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID = "a".repeat(32);
  process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN = "fixture";
  const provider = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ success: true, result: { data: [Array(1024).fill(0.01)] } }));
  let semantic = false;
  t.mock.method(db, "query", async (sql: string) => {
    if (sql.includes("article_semantic_matches")) {
      semantic = true;
      return { rows: [article] };
    }
    return { rows: [] };
  });
  assert.equal((await retrieveEvidence("Enrollment")).code, "insufficient");
  assert.equal(provider.mock.callCount(), 1);
  assert.ok(semantic);
});
