const DEFAULT_PRODUCTION_FRONTEND =
  "https://paragon-system-gvlg.vercel.app";

function readInteger(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function getRequestSecurityConfig() {
  const production = process.env.NODE_ENV === "production";
  return {
    trustedProxyHops: production ? readInteger("TRUST_PROXY_HOPS", 1, 0, 8) : 0,
    apiWindowMs: readInteger("API_RATE_LIMIT_WINDOW_SECONDS", 900, 1, 3600) * 1000,
    apiLimit: readInteger("API_RATE_LIMIT_MAX", 300, 1, 100_000),
    mediaLimit: readInteger("MEDIA_RATE_LIMIT_MAX_PER_MINUTE", 600, 1, 100_000),
    socketHandshakeLimit: readInteger("SOCKET_HANDSHAKE_LIMIT_PER_MINUTE", 120, 1, 100_000),
  };
}

function normalizeOrigin(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined;
    }

    return url.origin;
  } catch {
    return undefined;
  }
}

export function getAllowedOrigins(): string[] {
  const configuredOrigins = [
    process.env.FRONTEND_URL,
    ...(process.env.FRONTEND_URLS?.split(",") ?? []),
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .map(normalizeOrigin)
    .filter((value): value is string => Boolean(value));

  if (process.env.NODE_ENV === "production") {
    return configuredOrigins.length ? [...new Set(configuredOrigins)] : [DEFAULT_PRODUCTION_FRONTEND];
  }

  const defaults = ["http://localhost:4200", "http://localhost:3000"];
  return [...new Set([...defaults, ...configuredOrigins])];
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return false;
  }

  return getAllowedOrigins().includes(origin);
}
