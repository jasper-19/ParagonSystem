import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPasswordNotBreached } from './breached-password';

test('screens offline and fails closed on missing or invalid production data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'paragon-breached-password-'));
  const previous = { stage: process.env.NODE_ENV, file: process.env.AUTH_BREACHED_PASSWORD_FILE };
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_BREACHED_PASSWORD_FILE;
    await assert.rejects(assertPasswordNotBreached('fixture password'), { statusCode: 503 });

    const dataFile = join(directory, 'known-hashes.txt');
    process.env.AUTH_BREACHED_PASSWORD_FILE = dataFile;
    await writeFile(dataFile, 'invalid');
    await assert.rejects(assertPasswordNotBreached('fixture password'), { statusCode: 503 });
    const digest = createHash('sha1').update('fixture password').digest('hex').toUpperCase();
    await writeFile(dataFile, `${digest}\n`);
    await assert.rejects(assertPasswordNotBreached('fixture password'), { statusCode: 400 });
    await assert.doesNotReject(assertPasswordNotBreached('different fixture password'));
  } finally {
    if (previous.stage === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.stage;
    if (previous.file === undefined) delete process.env.AUTH_BREACHED_PASSWORD_FILE;
    else process.env.AUTH_BREACHED_PASSWORD_FILE = previous.file;
    await rm(directory, { recursive: true, force: true });
  }
});
