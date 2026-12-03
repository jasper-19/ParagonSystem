import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

interface HttpResult {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

// Send the HTTP path verbatim so the client cannot normalize dot segments.
function send(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1",
      port,
      path,
      method: options.method ?? "GET",
      headers: options.headers,
    }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { body += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.setTimeout(5_000, () => req.destroy(new Error("HTTP fixture request timed out")));
    req.on("error", reject);
    req.end(options.body);
  });
}

test("Express request protection preserves public traffic and rejects abusive requests", async t => {
  process.env.NODE_ENV = "test";
  process.env.SUPABASE_URL = "https://supabase.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "local-test-fixture";
  process.env.API_RATE_LIMIT_MAX = "8";
  process.env.API_RATE_LIMIT_WINDOW_SECONDS = "90";

  t.mock.method(console, "log", () => {});
  const errorLog = t.mock.method(console, "error", () => {});
  const { default: db } = await import("../config/db");
  const { default: app } = await import("../app");
  const { drainAuditLogs } = await import("../modules/activity-logs/activity-log.audit");
  const audits: unknown[][] = [];
  const articleQueries: { sql: string; values: unknown[] }[] = [];
  t.mock.method(db, "query", async (sql: string, values: unknown[] = []) => {
    if (sql.includes("INSERT INTO activity_logs")) {
      audits.push(values);
      return { rows: [{ id: "audit", action: values[1], resource_type: values[2], details: values[4] }] };
    }
    if (sql.includes("FROM system_settings")) {
      return { rows: [{ version: 1, updated_at: new Date(0) }] };
    }
    if (sql.includes("FROM articles")) {
      articleQueries.push({ sql, values });
      return { rows: [] };
    }
    throw new Error("Unexpected query in request-protection fixture");
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const origin = "http://localhost:4200";
  const fixtureMarker = "request-fixture-private-marker";
  const trusted = { Origin: origin };

  try {
    await t.test("rejects unsafe paths before routing and audits only bounded categories", async () => {
      const targets = [
        ["/api/articles/%2e%2e/health", "path_traversal"],
        ["/api/articles/folder%2Fentry", "path_traversal"],
        ["/api/articles/%E0%A4", "invalid_path"],
        ["/.git/config", "sensitive_file"],
        ["/api/%2eenv.local", "sensitive_file"],
      ];
      for (const [path, reason] of targets) {
        const response = await send(port, `${path}?debug=${fixtureMarker}`, {
          headers: { ...trusted, Cookie: `fixture=${fixtureMarker}`, "User-Agent": fixtureMarker },
        });
        assert.equal(response.status, 404, path);
        assert.deepEqual(JSON.parse(response.body), { error: "Not found" });
        assert.equal(response.headers["cache-control"], "no-store");
        assert.equal(response.headers["access-control-allow-origin"], origin);
        await drainAuditLogs();
        const entry = audits.at(-1);
        assert.equal(entry?.[1], "REQUEST_TARGET_BLOCKED");
        assert.equal((entry?.[4] as { reason?: string })?.reason, reason);
      }
      assert.equal(articleQueries.length, 0);
      assert.doesNotMatch(JSON.stringify(audits), /request-fixture-private-marker|%2e%2e|\.env\.local/i);
    });

    await t.test("preserves preflight, crawler reads and punctuation in bound search values", async () => {
      const preflight = await send(port, "/api/articles", {
        method: "OPTIONS",
        headers: { ...trusted, "Access-Control-Request-Method": "GET" },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers["access-control-allow-origin"], origin);

      const search = "Student's SELECT / ../ .env";
      const articles = await send(port, `/api/articles?search=${encodeURIComponent(search)}`, { headers: trusted });
      assert.equal(articles.status, 200);
      assert.deepEqual(JSON.parse(articles.body), []);
      assert.equal(articles.headers["access-control-allow-origin"], origin);
      const query = articleQueries.at(-1);
      assert.ok(query);
      assert.match(query.sql, /ILIKE \$\d+/);
      assert.equal(query.sql.includes(search), false);
      assert.ok(query.values.includes(`%${search}%`));

      const sitemap = await send(port, "/api/articles/sitemap/page?page=1&limit=10");
      assert.equal(sitemap.status, 200);
      assert.deepEqual(JSON.parse(sitemap.body), { items: [], page: 1, limit: 10, hasMore: false });

      const articleQueryCount = articleQueries.length;
      const invalidSitemap = await send(port, "/api/articles/sitemap/page?page=invalid");
      assert.equal(invalidSitemap.status, 400);
      assert.deepEqual(JSON.parse(invalidSitemap.body), { error: "Invalid sitemap query" });
      assert.equal(articleQueries.length, articleQueryCount);

      const unknown = await send(port, "/api/request-protection-missing", {
        headers: { Origin: "https://untrusted.invalid" },
      });
      assert.equal(unknown.status, 404);
      assert.equal(unknown.headers["access-control-allow-origin"], undefined);
      assert.deepEqual(JSON.parse(unknown.body), { error: "Not found" });
    });

    await t.test("returns a generic parser failure without leaking submitted details", async () => {
      const response = await send(port, "/api/request-protection-missing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: `{"fixture":"${fixtureMarker}"`,
      });
      assert.equal(response.status, 400);
      assert.deepEqual(JSON.parse(response.body), { error: "Invalid JSON request body" });
      assert.equal(response.headers["cache-control"], "no-store");
      assert.doesNotMatch(
        JSON.stringify(errorLog.mock.calls.map(call => call.arguments)),
        /request-fixture-private-marker|request-protection-missing/,
      );
      await drainAuditLogs();
      assert.doesNotMatch(JSON.stringify(audits), /request-fixture-private-marker/);
    });

    await t.test("returns uncached JSON 429 and retry guidance while keeping health available", async () => {
      let response = await send(port, "/api/request-protection-missing", { headers: trusted });
      assert.equal(response.headers["ratelimit-limit"], "8");
      assert.equal(response.headers["ratelimit-policy"], "8;w=90");
      for (let attempt = 0; response.status !== 429 && attempt < 8; attempt++) {
        assert.equal(response.status, 404);
        response = await send(port, "/api/request-protection-missing", { headers: trusted });
      }
      assert.equal(response.status, 429);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.match(String(response.headers["retry-after"]), /^\d+$/);
      assert.ok(Number(response.headers["retry-after"]) > 0);
      assert.match(String(response.headers["access-control-expose-headers"]), /Retry-After/i);
      assert.equal(response.headers["access-control-allow-origin"], origin);
      assert.deepEqual(JSON.parse(response.body), { error: "Too many requests, please try again later." });
      await drainAuditLogs();
      assert.ok(audits.some(entry => entry[1] === "RATE_LIMITED"));

      const health = await send(port, "/health");
      assert.equal(health.status, 200);
      assert.deepEqual(JSON.parse(health.body), { ok: true });
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await drainAuditLogs();
    await db.end();
  }
});
