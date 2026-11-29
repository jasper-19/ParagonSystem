import db from "../config/db";
import { withStorageCancellation } from './storage-fetch';
import { hasPublishedMediaReference } from '../modules/media/media.repository';
import { isManagedMediaObject, mediaDeliveryMode } from './publication-media-path';

export type StorageUploadConnection = Pick<typeof db, 'query'>;

export async function withReservedPdfUpload<T>(
  storagePath: string,
  write: (connection: StorageUploadConnection) => Promise<T>
): Promise<T> {
  const client = await db.connect();
  let transactionStarted = false;
  let discardConnection = false;
  try {
    // The worker sees failed uploads even when the process exits after storage I/O.
    const reservation = await client.query<{ id: string }>(
      `INSERT INTO paragon_internal.storage_cleanup_jobs (storage_path, reason)
       VALUES ($1, 'special-issue-upload-pending') RETURNING id`, [storagePath]);
    const id = reservation.rows[0]!.id;
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '120s'");
    const locked = await client.query(
      `SELECT id FROM paragon_internal.storage_cleanup_jobs
       WHERE id = $1 AND completed_at IS NULL AND attempts = 0 FOR UPDATE`, [id]);
    if (!locked.rows.length) throw new Error('PDF upload recovery reservation expired');
    const result = await write(client);
    await client.query(
      `UPDATE paragon_internal.storage_cleanup_jobs SET completed_at = NOW(), updated_at = NOW()
       WHERE id = $1`, [id]);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => { discardConnection = true; });
    throw error;
  } finally {
    client.release(discardConnection);
  }
}

// Recheck immediately before deletion while application reference writers are
// excluded. Claim-time checks alone cannot protect a later storage operation.
export async function removeUnreferencedStorageObject(storagePath: string, remove: () => Promise<void>): Promise<boolean> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Storage transport is bounded to 60s; retain locks beyond that deadline.
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '120s'");
    const checkProtection = () => client.query<{ enabled: boolean }>(`SELECT count(*) = 2 AS enabled
      FROM pg_trigger WHERE tgrelid IN ('special_issues'::regclass, 'media_files'::regclass)
      AND tgname = 'protect_storage_reference' AND tgenabled IN ('O', 'A')
      AND tgfoid = to_regprocedure('paragon_internal.lock_storage_reference()')`);
    if ((await checkProtection()).rows[0]?.enabled) {
      // This lock excludes trigger DDL while allowing ordinary concurrent writes.
      await client.query('LOCK TABLE special_issues, media_files IN ROW EXCLUSIVE MODE');
      if (!(await checkProtection()).rows[0]?.enabled) {
        await client.query('COMMIT');
        return false;
      }
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended(
        regexp_replace($1, '/(thumbnail|medium)[.]webp$', '/large.webp'), 425013))`, [storagePath]);
    } else {
      // Older schemas keep the previous conservative locking behavior.
      await client.query('LOCK TABLE special_issues, media_files IN SHARE ROW EXCLUSIVE MODE');
    }
    const references = await client.query(`SELECT 1 FROM special_issues WHERE pdf_storage_path=$1
      UNION ALL SELECT 1 FROM media_files WHERE storage_path=$1
        OR storage_path = regexp_replace($1, '/(thumbnail|medium)[.]webp$', '/large.webp') LIMIT 1`, [storagePath]);
    if (references.rows.length || (mediaDeliveryMode() !== 'legacy' && isManagedMediaObject(storagePath) &&
      await hasPublishedMediaReference(storagePath, [], client))) {
      await client.query('COMMIT');
      return false;
    }
    await withStorageCancellation(AbortSignal.timeout(60_000), remove);
    await client.query('COMMIT');
    return true;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export type StorageCleanupJob = {
  id: string;
  storagePath: string;
  reason: string;
  attempts: number;
};

export async function claimNextStorageCleanupJob(
  maxAttempts: number
): Promise<StorageCleanupJob | null> {
  const result = await db.query(
    `WITH candidate AS (
       SELECT id
       FROM paragon_internal.storage_cleanup_jobs AS queued
       WHERE completed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM special_issues s WHERE s.pdf_storage_path = queued.storage_path)
         AND NOT EXISTS (SELECT 1 FROM media_files m WHERE m.storage_path = queued.storage_path
           OR m.storage_path = regexp_replace(queued.storage_path, '/(thumbnail|medium)[.]webp$', '/large.webp'))
         AND attempts < $1
         AND (
           (attempts = 0 AND reason <> 'special-issue-upload-pending')
           OR updated_at < NOW() - INTERVAL '10 minutes'
         )
       ORDER BY created_at, id
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE paragon_internal.storage_cleanup_jobs AS job
     SET attempts = job.attempts + 1,
         updated_at = NOW()
     FROM candidate
     WHERE job.id = candidate.id
     RETURNING job.id, job.storage_path, job.reason, job.attempts`,
    [maxAttempts]
  );

  const row = result.rows[0];
  return row
    ? {
        id: String(row.id),
        storagePath: String(row.storage_path),
        reason: String(row.reason),
        attempts: Number(row.attempts),
      }
    : null;
}

export async function completeStorageCleanupJob(id: string): Promise<void> {
  await db.query(
    `UPDATE paragon_internal.storage_cleanup_jobs
     SET completed_at = NOW(),
         last_error = NULL,
         updated_at = NOW()
     WHERE id = $1
       AND completed_at IS NULL`,
    [id]
  );
}

export async function deferReferencedStorageCleanupJob(id: string): Promise<void> {
  await db.query(
    `UPDATE paragon_internal.storage_cleanup_jobs
     SET attempts = GREATEST(attempts - 1, 0), updated_at = NOW()
     WHERE id = $1 AND completed_at IS NULL`,
    [id]
  );
}

export async function failStorageCleanupJob(
  id: string,
  errorMessage: string
): Promise<void> {
  await db.query(
    `UPDATE paragon_internal.storage_cleanup_jobs
     SET last_error = $2,
         updated_at = NOW()
     WHERE id = $1
       AND completed_at IS NULL`,
    [id, errorMessage.slice(0, 500)]
  );
}
