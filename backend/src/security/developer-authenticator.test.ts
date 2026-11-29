import assert from 'node:assert/strict';
import { test } from 'node:test';
import { developerAuthenticatorSecret, matchingAuthenticatorStep } from './developer-authenticator';

test('authenticator decodes operator seeds and matches RFC 6238 time steps', () => {
  const original = process.env.AUTH_DEVELOPER_TOTP_SECRETS;
  process.env.AUTH_DEVELOPER_TOTP_SECRETS = JSON.stringify({ operator: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' });
  try {
    const secret = developerAuthenticatorSecret('operator')!;
    assert.deepEqual(secret, Buffer.from('12345678901234567890'));
    assert.equal(developerAuthenticatorSecret('toString'), undefined);
    // Last six digits of the RFC SHA-1 example outputs.
    assert.equal(matchingAuthenticatorStep(secret, '287082', 59_000), 1);
    assert.equal(matchingAuthenticatorStep(secret, '287082', 60_000), 1);
    assert.equal(matchingAuthenticatorStep(secret, '287082', 90_000), undefined);
    assert.equal(matchingAuthenticatorStep(secret, '081804', 1_111_111_109_000), 37_037_036);
  } finally {
    if (original === undefined) delete process.env.AUTH_DEVELOPER_TOTP_SECRETS;
    else process.env.AUTH_DEVELOPER_TOTP_SECRETS = original;
  }
});
