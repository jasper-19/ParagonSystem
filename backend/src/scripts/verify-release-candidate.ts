import 'dotenv/config';
import type { Pool } from 'pg';
import { validateEnvironment } from '../config/env';
import { requireMailConfiguration } from '../modules/auth/email-code.service';
import { startGoogleOAuth } from '../modules/auth/google-oauth.service';
import { assertAuthVersionSchema } from '../security/auth-version';
import { assertPasswordScreeningReady } from '../security/breached-password';
import { assertRestrictedDatabaseRole } from '../security/database-role';
import { developerAuthenticatorSecret } from '../security/developer-authenticator';
import { assertGoogleEmailSchema } from '../security/google-email-schema';
import { assertPrivatePdfAccessPolicy } from '../storage/private-pdf-policy';
import { mediaDeliveryMode } from '../storage/publication-media-path';

async function assertAdministrativeEnrollment(pool: Pool): Promise<void> {
  const accounts = await pool.query<{ id: string; developer: boolean; eligible_staff: boolean }>(`
    SELECT u.id, u.developer_email IS NOT NULL AS developer,
      COALESCE(lower(trim(s.email)) ~ '^[^[:space:]@]+@gmail[.]com$', false) AS eligible_staff
    FROM public.users u LEFT JOIN public.staff_members s ON s.id = u.staff_id
    WHERE u.is_active AND u.role = 'admin'`);
  if (!accounts.rows.length || accounts.rows.some(account =>
    account.developer ? !developerAuthenticatorSecret(account.id) : !account.eligible_staff
  )) throw new Error('Administrator enrollment is incomplete');
}

async function main(): Promise<void> {
  let pool: Pool | undefined;
  try {
    if (process.env.NODE_ENV !== 'production') {
      console.error('Use production-mode settings for the intended staging or production runtime.');
      process.exitCode = 1;
      return;
    }
    validateEnvironment();
    const { default: database } = await import('../config/db');
    pool = database;
    console.log('PASS Production-mode configuration');
    const checks: [string, () => unknown | Promise<unknown>][] = [
      ['Restricted runtime database role', () => assertRestrictedDatabaseRole(database)],
      ['Authentication schema', async () => { await assertAuthVersionSchema(database); await assertGoogleEmailSchema(database); }],
      ['Password blocklist', assertPasswordScreeningReady],
      ['Google and email configuration', () => { startGoogleOAuth(); requireMailConfiguration(); }],
      ['Administrator enrollment prerequisites', () => assertAdministrativeEnrollment(database)],
      ['Private PDF storage', async () => {
        const { SupabasePrivatePdfStorage } = await import('../storage/private-pdf-storage');
        await new SupabasePrivatePdfStorage().assertPrivate();
        await assertPrivatePdfAccessPolicy(database);
      }],
      ['Private publication media storage', async () => {
        if (mediaDeliveryMode() !== 'private') throw new Error('Publication media cutover is incomplete');
        const { assertPublicationMediaStorage } = await import('../storage/publication-media-storage');
        await assertPublicationMediaStorage(database);
      }],
    ];
    for (const [label, check] of checks) {
      try {
        await check();
        console.log(`PASS ${label}`);
      } catch {
        console.error(`FAIL ${label}`);
        process.exitCode = 1;
      }
    }
  } catch {
    console.error('FAIL Production-mode configuration');
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}

void main();
