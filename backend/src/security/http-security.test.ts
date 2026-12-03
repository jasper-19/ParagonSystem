import assert from "node:assert/strict";
import { after, afterEach, mock, test } from "node:test";
import { AddressInfo } from "node:net";
import express from "express";
import pool from "../config/db";
import { authenticate } from "../middlewares/authenticate";
import { requireAdmin } from "../middlewares/requireAdmin";
import { csrfProtection } from "../middlewares/csrf";
import { errorHandler } from "../middlewares/errorHandler";
import apiRoutes from "../routes";
import { signAuthToken } from "./auth-token";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "http-security-test-secret-at-least-32-bytes";
afterEach(() => mock.restoreAll());
after(() => pool.end());

async function withApi(run: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json(), csrfProtection);
  app.use("/api", apiRoutes);
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test("HTTP rejects stale credentials, disabled identities and hostile cookie mutations", async () => {
  let hash = "original-hash";
  let version = "0";
  let active = true;
  let available = true;
  mock.method(pool, "query", async (sql: string) => {
    if (!available) throw new Error("private connection detail");
    return {
      rows: !active ? [] : sql.startsWith("SELECT") ? [{ password_hash: hash, auth_version: version }] : [{ id: "session" }],
    };
  });
  const app = express();
  app.use(csrfProtection);
  app.post('/private', authenticate, requireAdmin, (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/private`;
  const mint = () => signAuthToken({ subject: '11111111-1111-4111-8111-111111111111',
    sid: '22222222-2222-4222-8222-222222222222', role: 'admin', passwordHash: hash, authVersion: version });
  const oldToken = mint();
  const post = (token: string, origin = 'http://localhost:4200', csrf = true) => fetch(url, {
    method: 'POST', headers: { Cookie: `paragon_session=${token}`, Origin: origin,
      ...(csrf ? { 'X-CSRF-Protection': '1' } : {}) },
  });
  try {
    assert.equal((await post(oldToken)).status, 200);
    assert.equal((await post(oldToken, 'https://hostile.example')).status, 403);
    assert.equal((await post(oldToken, 'http://localhost:4200.attacker.example')).status, 403);
    assert.equal((await post(oldToken, 'http://localhost:4200', false)).status, 403);
    hash = 'reset-hash';
    assert.equal((await post(oldToken)).status, 401);
    const newToken = mint();
    assert.equal((await post(newToken)).status, 200);
    version = '2'; // account was disabled and re-enabled, credentials unchanged
    assert.equal((await post(newToken)).status, 401);
    assert.equal((await post(mint())).status, 200);
    available = false;
    const unavailable = await post(mint());
    assert.equal(unavailable.status, 503);
    assert.match(unavailable.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await unavailable.json(), { error: "Internal server error" });
    available = true;
    assert.equal((await post(mint())).status, 200);
    active = false;
    assert.equal((await post(newToken)).status, 401);
    const anonymous = await fetch(url, { method: 'POST' });
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get("cache-control") ?? "", /no-store/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("registered admin routes distinguish missing sessions, staff and unregistered paths", async () => {
  const subject = "11111111-1111-4111-8111-111111111111";
  const sid = "22222222-2222-4222-8222-222222222222";
  const identity = { subject, sid, passwordHash: "fixture-hash", authVersion: "0" };
  const staff = signAuthToken({ ...identity, role: "staff" });
  const admin = signAuthToken({ ...identity, role: "admin" });
  let expectController = false;
  const query = mock.method(pool, "query", async (sql: string) => {
    if (sql.includes("FROM users u JOIN user_sessions")) {
      return { rows: [{ password_hash: "fixture-hash", auth_version: "0" }] };
    }
    if (sql.includes("UPDATE user_sessions")) return { rows: [{ id: sid }] };
    if (expectController && /FROM (?:staff_members|editorial_boards)/.test(sql)) return { rows: [] };
    assert.fail("Protected route reached its controller");
  });
  const privateRoutes = [
    ["GET", "/applications"],
    ["PATCH", "/applications/settings"],
    ["GET", "/staff"],
    ["GET", "/editorial-board/active/admin"],
    ["DELETE", `/editorial-board/${subject}/members/${sid}`],
    ["GET", "/special-issues/admin"],
    ["POST", "/special-issues"],
    ["PATCH", `/special-issues/${subject}/pdf`],
  ] as const;
  await withApi(async base => {
    const staffHeaders = { Authorization: `Bearer ${staff}` };
    for (const [method, path] of privateRoutes) {
      const anonymous = await fetch(base + path, { method });
      assert.equal(anonymous.status, 401, `${method} ${path}`);
      assert.equal(anonymous.headers.get("location"), null);
      const forbidden = await fetch(base + path, { method, headers: staffHeaders });
      assert.equal(forbidden.status, 403, `${method} ${path}`);
      assert.match(forbidden.headers.get("cache-control") ?? "", /no-store/);
    }
    const before = query.mock.callCount();
    for (const section of ["applications", "staff", "editorial-board", "special-issues"]) {
      const missing = `${base}/${section}/unknown/endpoint`;
      assert.equal((await fetch(missing)).status, 404);
      const staffResponse = await fetch(missing, { headers: staffHeaders });
      assert.equal(staffResponse.status, 404);
      assert.deepEqual(await staffResponse.json(), { error: "Not found" });
    }
    assert.equal(query.mock.callCount(), before);
    expectController = true;
    const publicBoard = await fetch(base + "/editorial-board/active");
    assert.deepEqual(await publicBoard.json(), { error: "No editorial board found" });
    const authorized = await fetch(base + "/staff", { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(authorized.status, 200);
    assert.deepEqual(await authorized.json(), []);
  });
});

test("OAuth callback only clears the pending login after matching its state", async () => {
  const previousFrontend = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "http://localhost:4200";
  let cancelled = 0;
  const query = mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    if (sql.startsWith("DELETE")) {
      cancelled++;
      return { rows: [] };
    }
    assert.match(sql, /data->>'state' = \$2/);
    return { rows: params[1] === "fixture-matching-state" ? [{ data: {} }] : [] };
  });
  try {
    await withApi(async base => {
      const callback = `${base}/auth/google/callback`;
      const options = {
        redirect: "manual" as const,
        headers: { Cookie: `paragon_login=${"a".repeat(43)}` },
      };
      for (const suffix of ["", "?state=wrong", "?state=one&state=two"]) {
        const response = await fetch(callback + suffix, options);
        assert.equal(response.status, 303);
        assert.equal(response.headers.get("location"), "http://localhost:4200/admin/login?google=error");
        assert.equal(response.headers.get("set-cookie"), null);
      }
      assert.equal(query.mock.callCount(), 1);
      assert.equal(cancelled, 0);
      const response = await fetch(callback + "?state=fixture-matching-state&error=access_denied", options);
      assert.equal(response.status, 303);
      assert.match(response.headers.get("set-cookie") ?? "", /paragon_login=;/);
      assert.equal(cancelled, 1);
    });
  } finally {
    if (previousFrontend === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previousFrontend;
  }
});

test("browser origin rejects cross-site login before consuming its credential attempt budget", async () => {
  await withApi(async base => {
    const login = (origin: string) => fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "X-CSRF-Protection": "1" },
      body: "{}",
    });
    for (let attempt = 0; attempt < 6; attempt++) {
      assert.equal((await login("https://hostile.example")).status, 403);
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await login("http://localhost:4200")).status, 400);
    }
    const limited = await login("http://localhost:4200");
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
  });
});
