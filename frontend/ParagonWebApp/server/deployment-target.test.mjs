import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentTarget } from './deployment-target.mjs';

test('only the staging preview targets the staging API', () => {
  const defaults = { apiBase: 'https://production.example/api', siteOrigin: 'https://production.example' };
  const env = { VERCEL_GIT_COMMIT_REF: 'staging/special-issues-pdf-hardening',
    VERCEL_BRANCH_URL: 'preview.example', PUBLIC_API_BASE_URL: 'https://other.example/api' };
  assert.deepEqual(deploymentTarget(defaults, { ...env, VERCEL_ENV: 'preview' }), {
    apiBase: 'https://paragon-api-staging-wf4d.onrender.com/api', siteOrigin: 'https://preview.example',
  });
  assert.equal(deploymentTarget(defaults, { ...env, VERCEL_ENV: 'production' }).apiBase, env.PUBLIC_API_BASE_URL);
  assert.equal(deploymentTarget(defaults, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'unrelated' }).apiBase, defaults.apiBase);
});
