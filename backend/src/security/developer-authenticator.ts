import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function developerAuthenticatorSecret(userId: string): Buffer | undefined {
  try {
    const configured: unknown = JSON.parse(process.env.AUTH_DEVELOPER_TOTP_SECRETS ?? '{}');
    if (typeof configured !== 'object' || configured === null ||
        !Object.prototype.hasOwnProperty.call(configured, userId)) return;
    const secret = (configured as Record<string, unknown>)[userId];
    // Operator-generated 160-bit seed, compatible with standard authenticator apps.
    if (typeof secret !== 'string' || !/^[A-Z2-7]{32}$/.test(secret)) return;
    const bytes = Buffer.alloc(20);
    let bits = 0;
    let value = 0;
    let index = 0;
    for (const character of secret) {
      value = (value << 5) | BASE32.indexOf(character);
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        bytes[index++] = (value >>> bits) & 255;
      }
    }
    return bytes;
  } catch {
    return;
  }
}

export function developerAuthenticatorFingerprint(secret: Buffer): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function matchingAuthenticatorStep(secret: Buffer, code: string, nowMs = Date.now()): number | undefined {
  if (!/^\d{6}$/.test(code)) return;
  const currentStep = Math.floor(nowMs / 1000 / STEP_SECONDS);
  const submitted = Buffer.from(code);
  for (const step of [currentStep, currentStep - 1, currentStep + 1]) {
    if (step < 0) continue;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const mac = createHmac('sha1', secret).update(counter).digest();
    const binary = mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fff_ffff;
    const expected = Buffer.from(String(binary % 1_000_000).padStart(6, '0'));
    if (timingSafeEqual(submitted, expected)) return step;
  }
}
