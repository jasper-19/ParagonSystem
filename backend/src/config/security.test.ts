import assert from "node:assert/strict";
import { test } from "node:test";
import { getAllowedOrigins, getRequestSecurityConfig, isAllowedOrigin } from "./security";

test("production origin configuration isolates staging and requires an exact request origin", t => {
  const originalEnv = process.env;
  t.after(() => { process.env = originalEnv; });
  process.env = { NODE_ENV: "production", FRONTEND_URL: "https://staging.example" };
  assert.deepEqual(getAllowedOrigins(), ["https://staging.example"]);
  assert.equal(isAllowedOrigin("https://staging.example"), true);
  assert.equal(isAllowedOrigin("https://staging.example/path"), false);
  assert.equal(isAllowedOrigin("https://paragon-system-gvlg.vercel.app"), false);
});

test("request security configuration permits direct ingress and rejects invalid limits", t => {
  const originalEnv = process.env;
  t.after(() => { process.env = originalEnv; });
  process.env = {
    NODE_ENV: "production", TRUST_PROXY_HOPS: "0",
    API_RATE_LIMIT_MAX: "45", API_RATE_LIMIT_WINDOW_SECONDS: "60",
  };
  assert.deepEqual(getRequestSecurityConfig(), {
    trustedProxyHops: 0, apiLimit: 45, apiWindowMs: 60_000,
    mediaLimit: 600, socketHandshakeLimit: 120,
  });
  process.env.TRUST_PROXY_HOPS = "1.5";
  assert.throws(getRequestSecurityConfig, /TRUST_PROXY_HOPS must be an integer/);
});
