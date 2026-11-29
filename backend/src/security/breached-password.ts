import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

const maxBytes = 8 * 1024 * 1024;
let cached: { path: string; hashes: Promise<Set<string>> } | undefined;

async function loadHashes(path: string): Promise<Set<string>> {
  const file = await open(path, 'r');
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size < 40 || stats.size > maxBytes) throw new Error('Invalid blocklist size');
    const bytes = Buffer.alloc(stats.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stats.size) throw new Error('Blocklist changed while loading');
    const hashes = new Set<string>();
    for (const line of bytes.subarray(0, length).toString('utf8').trimEnd().split(/\r?\n/)) {
      if (!/^[a-f\d]{40}$/i.test(line)) throw new Error('Invalid blocklist format');
      hashes.add(line.toLowerCase());
    }
    return hashes;
  } finally {
    await file.close();
  }
}

async function loadConfiguredHashes(): Promise<Set<string>> {
  const path = process.env.AUTH_BREACHED_PASSWORD_FILE?.trim();
  try {
    if (!path) throw new Error('Blocklist missing');
    if (cached?.path !== path) cached = { path, hashes: loadHashes(path) };
    return await cached.hashes;
  } catch {
    if (cached?.path === path) cached = undefined;
    throw Object.assign(new Error('Password screening is temporarily unavailable.'), { statusCode: 503 });
  }
}

export async function assertPasswordScreeningReady(): Promise<void> {
  await loadConfiguredHashes();
}

export async function assertPasswordNotBreached(password: string): Promise<void> {
  if (!process.env.AUTH_BREACHED_PASSWORD_FILE?.trim() && process.env.NODE_ENV !== 'production') return;
  const hashes = await loadConfiguredHashes();
  const fingerprint = createHash('sha1').update(password, 'utf8').digest('hex');
  if (hashes.has(fingerprint)) {
    throw Object.assign(new Error('Choose a password that has not appeared in a known breach.'), { statusCode: 400 });
  }
}
