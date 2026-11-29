import { productionDatabaseConfig } from './database-tls';

const stagingProject = 'ggatqtibmizmwijchyqx';
const stagingHost = 'paragon-api-staging-wf4d.onrender.com';

export function isRenderStaging(): boolean {
  return process.env.RENDER_EXTERNAL_HOSTNAME === stagingHost;
}

function assertStagingIsolation(databaseUrl: string, storageUrl: string, apiUrl: string): void {
  if (!isRenderStaging() && new URL(apiUrl).hostname !== stagingHost) return;
  const database = new URL(databaseUrl);
  const dedicatedDatabase = database.hostname === `db.${stagingProject}.supabase.co`;
  const stagingPooler = database.hostname.endsWith('.pooler.supabase.com') &&
    decodeURIComponent(database.username).endsWith(`.${stagingProject}`);
  if ((!dedicatedDatabase && !stagingPooler) || new URL(storageUrl).hostname !== `${stagingProject}.supabase.co` ||
    new URL(apiUrl).hostname !== stagingHost) {
    throw new Error('Staging API must use the staging database, storage project, and API origin');
  }
}

function requireEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
}

function requireHttpsUrl(name: string): void {
  const value = requireEnvironmentVariable(name);
  const url = new URL(value);

  if (url.protocol !== "https:") {
    throw new Error(`${name} must use HTTPS in production`);
  }
}

export function validateEnvironment(): void {
  if (process.env.NODE_ENV !== "production") {
    return;
  }

  if (process.env.ALLOW_ENV_ADMIN === "true") {
    throw new Error("ALLOW_ENV_ADMIN must be disabled in production");
  }

  const jwtSecret = requireEnvironmentVariable("JWT_SECRET");
  if (Buffer.byteLength(jwtSecret, "utf8") < 32) {
    throw new Error("JWT_SECRET must be at least 32 bytes in production");
  }

  const database = productionDatabaseConfig(process.env);
  requireEnvironmentVariable("SUPABASE_SERVICE_ROLE_KEY");
  requireHttpsUrl("SUPABASE_URL");

  requireHttpsUrl("API_BASE_URL");
  assertStagingIsolation(database.connectionString!, process.env.SUPABASE_URL!, process.env.API_BASE_URL!);
  const pdfBucket = process.env.SUPABASE_PDF_STORAGE_BUCKET || 'paragon-pdfs';
  if (!/^[a-zA-Z0-9_-]+$/.test(pdfBucket) || pdfBucket === (process.env.SUPABASE_STORAGE_BUCKET || 'paragon-media')) {
    throw new Error('PDF storage must use a separate private bucket');
  }

}
