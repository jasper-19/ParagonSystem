import type { Pool } from 'pg';
import { supabase } from '../config/storage';
import { assertPrivatePdfAccessPolicy } from './private-pdf-policy';
import { isManagedMediaObject, mediaBucketName, mediaCloudOrigins, mediaDeliveryMode } from './publication-media-path';

export async function assertPublicationMediaStorage(db: Pick<Pool, 'query'>): Promise<void> {
  if (process.env.NODE_ENV === 'production' && !process.env.MEDIA_DELIVERY_MODE) {
    throw new Error('Production requires an explicit MEDIA_DELIVERY_MODE');
  }
  const mode = mediaDeliveryMode();
  if (mode === 'legacy') return;
  mediaCloudOrigins();
  const bucket = mediaBucketName();
  if (bucket === (process.env.SUPABASE_PDF_STORAGE_BUCKET || 'paragon-pdfs')) {
    throw new Error('Publication media and private PDFs require distinct buckets');
  }
  if (mode === 'private') {
    const { data, error } = await supabase.storage.getBucket(bucket);
    if (error || !data || data.public !== false) throw new Error('Publication media bucket must be private');
    try { await assertPrivatePdfAccessPolicy(db, bucket); }
    catch { throw new Error('Publication media bucket browser-denial policy is missing'); }
  }
}

/** Stream through the configured provider. Never sign a browser URL or follow a redirect. */
export async function readPublicationMedia(path: string, options: {
  head: boolean; range?: string | undefined; signal: AbortSignal;
}, transport: typeof fetch = fetch): Promise<Response> {
  if (!isManagedMediaObject(path)) throw new Error('Invalid publication media key');
  const { upstream } = mediaCloudOrigins();
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('Publication media credentials are unavailable');
  const source = new URL(`/storage/v1/object/authenticated/${mediaBucketName()}/${path}`, upstream);
  return transport(source, {
    method: options.head ? 'HEAD' : 'GET', redirect: 'error', signal: options.signal,
    headers: { Authorization: `Bearer ${secret}`, apikey: secret, 'Accept-Encoding': 'identity',
      ...(options.range ? { Range: options.range } : {}) },
  });
}
