import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { promisify } from "node:util";
import { Client } from "pg";

const run = promisify(execFile);

test("published article search ranks exact titles and searches visible article text on a migrated PostgreSQL database", {
  skip: process.env.ARTICLE_SEARCH_LOCAL_DB_TESTS !== "1",
}, async (t) => {
  const { DB_HOST, DB_PORT, DB_USER, DB_NAME, DB_PASSWORD } = process.env;
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(DB_HOST, "127.0.0.1");
  assert.equal(DB_USER, "paragon_test");
  assert.equal(DB_NAME, "paragon_test");
  const port = Number(DB_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, "Set DB_PORT to an explicit local test port");
  const database = `paragon_search_${randomUUID().replace(/-/g, "")}`;
  const owner = new Client({
    host: DB_HOST,
    port,
    user: DB_USER,
    database: DB_NAME,
    password: DB_PASSWORD ?? "",
    connectionTimeoutMillis: 5000,
  });

  await owner.connect();
  try {
    await owner.query(`CREATE DATABASE ${database} TEMPLATE template0`);
    try {
      const migrate = () => run(process.execPath, ["--import", "tsx", "src/scripts/migrate.ts"], {
        env: { ...process.env, DB_NAME: database, DB_PASSWORD: DB_PASSWORD ?? "" },
        timeout: 60_000,
      });
      await migrate();
      process.env.DB_NAME = database;
      process.env.DB_PASSWORD = DB_PASSWORD ?? "";
      const { default: pool } = await import("../../config/db");
      try {
        const { findAllCards } = await import("./article.repository");
        const search = async (term: string) => (await findAllCards({
          search: term,
          status: "Published",
          limit: 20,
        })).map((article) => article.slug);

        // Simulate rows present before search was installed, then rerun the real migration.
        await pool.query(`
          ALTER TABLE articles DISABLE TRIGGER articles_refresh_search;
          INSERT INTO articles (slug, title, excerpt, content, author, category, tags, status, published_at)
          VALUES
            ('archive-title', 'Pahayagang Campus', 'A look back', '<p>Old coverage</p>',
              'Fixture Writer', 'News', '{}', 'Published', '2025-01-01'),
            ('body-match', 'Aklatan Update', 'An update for readers',
              '<p title="attributefixture">Pahayagang</p><p>Campus. Bukas ang bagong reading room.</p>
                <script type="text/plain">scriptfixture</script><style>.stylefixture{}</style>',
              'Fixture Writer', 'News', '{}', 'Published', '2026-02-01'),
            ('author-tag', 'Student Feature', 'A feature for readers', '<p>More news</p>',
              'Ligaya Abad', 'Feature', ARRAY['Gonzaga'], 'Published', '2026-02-01'),
            ('older-tie', 'First Bulletin', 'Introduction', '<p>Tiebreakfixture</p>',
              'Fixture Writer', 'News', '{}', 'Published', '2025-01-01'),
            ('newer-tie', 'Second Bulletin', 'Introduction', '<p>Tiebreakfixture</p>',
              'Fixture Writer', 'News', '{}', 'Published', '2026-01-01'),
            ('draft-title', 'Pahayagang Campus', 'Draft introduction', '<p>bagong reading</p>',
              'Ligaya Abad', 'News', ARRAY['Gonzaga'], 'Draft', NULL),
            ('archived-title', 'Pahayagang Campus', 'Archived introduction', '<p>bagong reading</p>',
              'Ligaya Abad', 'News', ARRAY['Gonzaga'], 'Archived', '2026-02-01');
          ALTER TABLE articles ENABLE TRIGGER articles_refresh_search;
        `);
        assert.deepEqual(await search("bagong reading"), []);
        await migrate();

        assert.deepEqual(await search("pahayagang campus"), ["archive-title", "body-match"]);
        assert.deepEqual(await search("bagong reading"), ["body-match"]);
        assert.deepEqual(await search("Gonzaga"), ["author-tag"]);
        assert.deepEqual(await search("Ligaya Abad"), ["author-tag"]);
        assert.deepEqual(await search("gaya Ab"), ["author-tag"]);
        assert.deepEqual(await search("Tiebreakfixture"), ["newer-tie", "older-tie"]);
        for (const term of ["attributefixture", "scriptfixture", "stylefixture"]) {
          assert.deepEqual(await search(term), [], term);
        }

        await pool.query("UPDATE articles SET content = '<p>Bukas ang study hall.</p>' WHERE slug = 'body-match'");
        assert.deepEqual(await search("bagong reading"), []);
        assert.deepEqual(await search("study hall"), ["body-match"]);

        await pool.query("UPDATE articles SET status = 'Archived' WHERE slug = 'body-match'");
        assert.deepEqual(await search("study hall"), []);

        await t.test("related cards rank distinct tags across the archive before newest category fallbacks", async () => {
          const { findBySlug, findRelatedCards } = await import("./article.repository");
          await pool.query(`
            UPDATE articles SET tags = ARRAY['Gonzaga', ' campus ', 'GONZAGA', ' '] WHERE slug = 'archive-title';
            INSERT INTO articles (slug, title, excerpt, content, author, category, tags, status, published_at)
            VALUES
              ('old-match', 'Old match', 'Intro', '<p>Text</p>', 'Writer', 'Feature',
               ARRAY['\tgonzaga\n', 'CAMPUS'], 'Published', '2010-01-01'),
              ('one-match', 'One match', 'Intro', '<p>Text</p>', 'Writer', 'News',
               ARRAY['Campus', 'CAMPUS', ' '], 'Published', '2026-04-01'),
              ('unrelated', 'Unrelated', 'Intro', '<p>Text</p>', 'Writer', 'Feature',
               ARRAY[' '], 'Published', '2026-05-01');
          `);
          const article = await findBySlug("archive-title");
          assert.ok(article);
          const cards = await findRelatedCards(article, 6);
          assert.deepEqual(cards.map(card => card.slug), [
            "old-match", "one-match", "author-tag", "newer-tie", "older-tie",
          ]);
          assert.deepEqual((await findRelatedCards(article, 2)).map(card => card.slug), ["old-match", "one-match"]);
          const fallback = await findRelatedCards({ ...article, tags: [] }, 6);
          assert.deepEqual(fallback.map(card => card.slug), ["one-match", "newer-tie", "older-tie"]);
        });

        await t.test("semantic index tracks publication and rejects stale work", async () => {
          const queue = "paragon_internal.article_embeddings";
          const vector = Array(1024).fill(0);
          vector[0] = 1;
          const { rows: [story] } = await pool.query("SELECT id FROM articles WHERE slug = 'author-tag'");
          const job = async () => (await pool.query(
            `SELECT revision, embedding FROM ${queue} WHERE article_id = $1`, [story.id]
          )).rows[0];
          const matches = async () => (await pool.query(
            "SELECT article_id FROM public.article_semantic_matches($1::real[])", [vector]
          )).rows.map(row => row.article_id);
          const complete = async (revision: string) => (await pool.query(
            `UPDATE ${queue} SET embedding = $1 WHERE article_id = $2 AND revision = $3`,
            [vector, story.id, revision]
          )).rowCount;
          const original = await job();
          assert.equal(original.embedding, null);
          assert.equal(await complete(original.revision), 1);
          await migrate();
          assert.deepEqual(await matches(), [story.id]);
          const filters = { status: "Published", search: "First Bulletin", page: 1, limit: 1 };
          const hybrid = async (page: number, category?: string) =>
            (await findAllCards({ ...filters, page, ...(category ? { category } : {}) }, vector)).map(card => card.slug);
          assert.deepEqual(await hybrid(1), ["older-tie"]);
          assert.deepEqual(await hybrid(2), ["author-tag"]);
          assert.deepEqual(await hybrid(2, "News"), []);
          assert.deepEqual(await hybrid(3), []);
          await pool.query("UPDATE articles SET views = views + 1 WHERE id = $1", [story.id]);
          assert.equal((await job()).revision, original.revision);
          await pool.query("UPDATE articles SET title = 'Updated feature' WHERE id = $1", [story.id]);
          assert.equal(await complete(original.revision), 0);
          assert.deepEqual(await matches(), []);
          assert.equal(await complete((await job()).revision), 1);
          await pool.query("UPDATE articles SET status = 'Archived' WHERE id = $1", [story.id]);
          assert.equal(await job(), undefined);
          assert.deepEqual(await matches(), []);
          await pool.query("UPDATE articles SET status = 'Published' WHERE id = $1", [story.id]);
          assert.equal((await job()).embedding, null);
          const { indexPendingArticles } = await import("./semantic-embeddings");
          const originalFetch = globalThis.fetch;
          const env = process.env;
          try {
            process.env = { ...env, ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: "a".repeat(32),
              ARTICLE_EXCERPT_WORKERS_AI_TOKEN: "test-only" };
            globalThis.fetch = async (_, options) => {
              const { text } = JSON.parse(String(options?.body));
              return Response.json({ success: true, result: { data: text.map(() => vector) } });
            };
            await indexPendingArticles();
            assert.equal((await matches()).length, 4);
          } finally {
            globalThis.fetch = originalFetch;
            process.env = env;
          }
        });
      } finally {
        await pool.end();
      }
    } finally {
      await owner.query(`DROP DATABASE ${database}`);
    }
  } finally {
    if (DB_PASSWORD === undefined) delete process.env.DB_PASSWORD;
    else process.env.DB_PASSWORD = DB_PASSWORD;
    process.env.DB_NAME = DB_NAME;
    await owner.end();
  }
});
