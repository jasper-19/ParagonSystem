import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import express from "express";
import db from "../../config/db";
import { errorHandler } from "../../middlewares/errorHandler";
import { signAuthToken } from "../../security/auth-token";

after(async () => { await db.end(); });

test("article editorial routes use only the current stored published source", async (t) => {
  const fixtureEnv = {
    NODE_ENV: "test",
    JWT_SECRET: "editorial-suggestions-test-secret-at-least-32",
    SUPABASE_URL: "https://supabase.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "storage-fixture-key",
    ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID: "a".repeat(32),
    ARTICLE_EXCERPT_WORKERS_AI_TOKEN: "editorial-fixture-token",
  };
  const previousEnv = Object.keys(fixtureEnv).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, fixtureEnv);
  t.after(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const id = "11111111-1111-4111-8111-111111111111";
  const unpublishedId = "22222222-2222-4222-8222-222222222222";
  const selected = "Selected 🐝 text";
  const article = {
    title: "Published campus story",
    content: `<p data-fixture="hidden-attribute">Published introduction. A &amp; B.</p>
      <style>hidden-styles</style><p>${selected}</p>
      <p>${"Filler words. ".repeat(800)}End of the published source.</p>`,
  };
  const database = t.mock.method(db, "query", async (sql: string, params: string[]) => {
    assert.match(sql.trim(), /^SELECT\s/);
    assert.match(sql, /FROM\s+articles\b/i);
    assert.match(sql, /LOWER\(status::text\)\s*=\s*'published'/i);
    if (/UNNEST\(tags\)/i.test(sql)) {
      return { rows: [{ tag: "Campus Story" }, { tag: "CHED" }] };
    }
    assert.match(sql, /\bid\s*=\s*\$1\b/i);
    assert.equal(params.length, 1);
    return { rows: params[0] === id ? [article] : [] };
  });

  const localFetch = globalThis.fetch;
  const generated = (response: string) => Response.json({ success: true, result: { response } });
  let providerReply = () => generated("Editorial fixture");
  let userMessage = "";
  const provider = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.match(url, /^https:\/\/api\.cloudflare\.com\//);
    assert.equal(options.redirect, "error");
    const input = JSON.parse(String(options.body)) as { messages: Array<{ role: string; content: string }> };
    userMessage = input.messages.find(({ role }) => role === "user")?.content ?? "";
    return providerReply();
  });

  const app = express();
  const { default: routes } = await import("./article.routes");
  app.use(express.json());
  app.use("/articles", routes);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/articles`;
  const admin = signAuthToken({ subject: "env-admin", role: "admin" });
  const staff = signAuthToken({ subject: "env-admin", role: "staff" });
  const getSource = (articleId: string, token = admin) => localFetch(`${base}/${articleId}/editorial-source`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const suggest = (articleId: string, body: unknown, token?: string) => localFetch(`${base}/${articleId}/editorial-suggestion`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });

  await t.test("anonymous and staff requests fail before any DB or provider use", async () => {
    assert.equal((await localFetch(`${base}/${id}/editorial-source`)).status, 401);
    assert.equal((await getSource(id, staff)).status, 403);
    assert.equal((await suggest(id, { kind: "seo" })).status, 401);
    assert.equal((await suggest(id, { kind: "seo" }, staff)).status, 403);
    assert.equal(database.mock.callCount(), 0);
    assert.equal(provider.mock.callCount(), 0);
  });

  await t.test("missing or unpublished content never reaches the provider", async () => {
    assert.equal((await getSource(unpublishedId)).status, 404);
    assert.equal((await suggest(unpublishedId, { kind: "seo" }, admin)).status, 404);
    assert.equal(provider.mock.callCount(), 0);
  });

  await t.test("a published article with no visible text cannot trigger inference", async () => {
    const original = article.content;
    article.content = '<img src="https://example.invalid/image.png"><style>hidden-styles</style>';
    try {
      assert.equal((await getSource(id)).status, 422);
      assert.equal((await suggest(id, { kind: "headlines" }, admin)).status, 422);
      assert.equal(provider.mock.callCount(), 0);
    } finally {
      article.content = original;
    }
  });

  let text = "";
  let sourceHash = "";
  await t.test("source is full visible published text and is never cached", async () => {
    delete process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN;
    const response = await getSource(id);
    process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN = fixtureEnv.ARTICLE_EXCERPT_WORKERS_AI_TOKEN;
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    ({ text, sourceHash } = await response.json() as { text: string; sourceHash: string });
    assert.match(sourceHash, /^[a-f0-9]{64}$/);
    assert.match(text, /Published introduction\. A & B\.[\s]+Selected 🐝 text/);
    assert.ok(text.endsWith("End of the published source."));
    assert.ok(text.length > 8000);
    assert.doesNotMatch(text, /hidden-attribute|hidden-styles|<p\b/);
  });

  await t.test("request bodies allow only the fields for the selected suggestion kind", async () => {
    for (const invalid of [
      { kind: "seo", text: "Unsaved draft" },
      { kind: "headlines", start: 0, end: 5, sourceHash },
      { kind: "grammar", text: "Unsaved draft", start: 0, end: 5, sourceHash },
      { kind: "grammar", start: 0, end: 1501, sourceHash },
      { kind: "grammar", start: 0, end: 5 },
      { kind: "grammar", start: 2.5, end: 5, sourceHash },
      { kind: "translate" },
    ]) {
      assert.equal((await suggest(id, invalid, admin)).status, 400, JSON.stringify(invalid));
    }
    assert.equal(provider.mock.callCount(), 0);
  });

  await t.test("grammar sends only the requested stored UTF-16 selection and rejects stale source", async () => {
    const start = text.indexOf(selected);
    assert.ok(start > 0);
    const grammar = { kind: "grammar", start, end: start + selected.length, sourceHash };
    providerReply = () => generated("Selected 🐝 wording");
    const response = await suggest(id, grammar, admin);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await response.json(), { suggestions: ["Selected 🐝 wording"] });
    assert.deepEqual(JSON.parse(userMessage), { body: selected });

    const middleOfEmoji = text.indexOf("🐝") + 1;
    for (const range of [
      { start: text.length, end: text.length + 1 },
      { start: middleOfEmoji, end: grammar.end },
      { start, end: middleOfEmoji },
    ]) {
      assert.equal((await suggest(id, { ...grammar, ...range }, admin)).status, 400);
    }

    const original = article.content;
    article.content = "<p>Published after the editor loaded its selection.</p>";
    try {
      assert.equal((await suggest(id, grammar, admin)).status, 409);
      assert.equal(provider.mock.callCount(), 1);
    } finally {
      article.content = original;
    }
  });

  await t.test("classification uses one published-only request and canonicalizes tags before applying the limit", async () => {
    const classify = (articleId: string, token?: string, body = {}) =>
      localFetch(base + "/" + articleId + "/classification-suggestion", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
        body: JSON.stringify(body),
      });
    const before = provider.mock.callCount();
    assert.equal((await classify(id)).status, 401);
    assert.equal((await classify(id, staff)).status, 403);
    assert.equal((await classify(id, admin, { title: "Draft" })).status, 400);
    assert.equal((await classify(unpublishedId, admin)).status, 404);
    assert.equal(provider.mock.callCount(), before);

    providerReply = () => generated(JSON.stringify({
      category: "News",
      tags: [" campus  story ", "Ｃampus Story", "Commission on Higher Education", "CHED", "!!!",
        "invalid,tag", "X".repeat(51), "School", "Exam", "Awards", "Extra"],
    }));
    const response = await classify(id, admin);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(provider.mock.callCount(), before + 1);
    assert.deepEqual(await response.json(), { category: "News", tags: ["Campus Story", "CHED", "School", "Exam", "Awards"] });
    const source = JSON.parse(userMessage);
    assert.equal(source.title, article.title);
    assert.ok(source.body.length <= 8000);
    assert.deepEqual(source.existingTags, ["Campus Story"]);
    assert.ok(source.categories.includes("News"));
    for (const invalid of ["invalid JSON", '{"category":"Invented","tags":[]}', '{"category":null,"tags":[1]}']) {
      providerReply = () => generated(invalid);
      assert.equal((await classify(id, admin)).status, 503);
    }
  });

  await t.test("SEO and headlines return suggestions, while provider errors fail closed", async () => {
    const cases = [
      { kind: "seo", suggestions: ["A description of campus coverage."] },
      { kind: "headlines", suggestions: ["First title", "Second title", "Third title"] },
    ];
    for (const { kind, suggestions } of cases) {
      providerReply = () => generated(suggestions.join("\n"));
      const response = await suggest(id, { kind }, admin);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { suggestions });
      assert.match(userMessage, /Published campus story/);
      assert.match(userMessage, /Published introduction/);
      assert.doesNotMatch(userMessage, /hidden-attribute|hidden-styles/);
    }

    providerReply = () => generated("<b>Markup</b>");
    assert.equal((await suggest(id, { kind: "seo" }, admin)).status, 503);
    providerReply = () => new Response("private provider detail", { status: 429 });
    const exhausted = await suggest(id, { kind: "seo" }, admin);
    assert.equal(exhausted.status, 503);
    assert.doesNotMatch(await exhausted.text(), /private provider detail/);

    const previousCalls = provider.mock.callCount();
    delete process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN;
    assert.equal((await suggest(id, { kind: "seo" }, admin)).status, 503);
    assert.equal(provider.mock.callCount(), previousCalls);
  });
});
