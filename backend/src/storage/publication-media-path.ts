const storagePrefix = '/storage/v1/object/public/';
const proxyPrefix = '/api/media/objects/';
const mediaObject = /^(?:media|articles|special-issues)\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+){0,4}\.(?:jpg|jpeg|png|gif|webp|pdf|mp4|webm|mp3|ogg|wav)$/i;
const variantObject = /^(?:media|articles)\/[a-f\d-]{36}\/(?:large|medium|thumbnail)\.webp$/i;

export type MediaDeliveryMode = 'legacy' | 'transition' | 'private';

export function mediaDeliveryMode(): MediaDeliveryMode {
  const mode = process.env.MEDIA_DELIVERY_MODE ?? 'legacy';
  if (mode !== 'legacy' && mode !== 'transition' && mode !== 'private') throw new Error('Invalid MEDIA_DELIVERY_MODE');
  return mode;
}

export function mediaBucketName(): string {
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'paragon-media';
  if (!/^[a-zA-Z0-9_-]+$/.test(bucket)) throw new Error('Invalid media bucket name');
  return bucket;
}

function trustedOrigin(value: string | undefined): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return;
    return url;
  } catch { return; }
}

export function mediaCloudOrigins(): { upstream: URL; api: URL } {
  const upstream = trustedOrigin(process.env.SUPABASE_URL);
  const api = trustedOrigin(process.env.API_BASE_URL);
  if (!upstream || !api) throw new Error('Protected media requires HTTPS API and Supabase origins');
  return { upstream, api };
}

export function isManagedMediaObject(path: string): boolean {
  return path.length <= 280 && mediaObject.test(path) && path.split('/').every(part => part !== '.' && part !== '..');
}

export function masterMediaObject(path: string): string {
  return variantObject.test(path) ? path.replace(/(?:medium|thumbnail)\.webp$/i, 'large.webp') : path;
}

export function mediaObjectVariants(path: string): string[] {
  const master = masterMediaObject(path);
  if (!variantObject.test(master)) return [path];
  return [master, master.replace(/large\.webp$/i, 'medium.webp'), master.replace(/large\.webp$/i, 'thumbnail.webp')];
}

export function mediaObjectDeliveryUrl(path: string): string {
  return new URL(`${proxyPrefix}${path}`, mediaCloudOrigins().api).href;
}

export function managedMediaObjectFromUrl(value: string): string | undefined {
  if (!value.startsWith('https://')) return;
  const { upstream } = mediaCloudOrigins();
  const prefix = `${upstream.origin}${storagePrefix}${mediaBucketName()}/`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : undefined;
}

export function rewriteManagedMediaUrl(value: string): string {
  if (mediaDeliveryMode() === 'legacy') return value;
  const path = managedMediaObjectFromUrl(value);
  if (path === undefined) return value;
  return isManagedMediaObject(path) ? mediaObjectDeliveryUrl(path) : '';
}

/** Values used for exact matches on public content. Browser-supplied origins never enter the set. */
export function mediaPublicationUrls(path: string, id?: string): string[] {
  const { upstream, api } = mediaCloudOrigins();
  const variants = mediaObjectVariants(path);
  // Some older articles reference original.webp while readers request an
  // optimized sibling. A derivative reference never exposes the original.
  if (path.startsWith('articles/') && variants.length > 1) {
    variants.push(masterMediaObject(path).replace(/large\.webp$/i, 'original.webp'));
  }
  const urls = variants.flatMap(variant => [
    new URL(`${storagePrefix}${mediaBucketName()}/${variant}`, upstream).href,
    mediaObjectDeliveryUrl(variant),
  ]);
  if (id) {
    const base = new URL(`/api/media/${id}/file`, api).href;
    urls.push(base, ...['large', 'medium', 'thumbnail'].map(variant => `${base}?variant=${variant}`));
  }
  return urls;
}

/** Article HTML has already passed the application's allowlist. */
export function rewriteManagedMediaLinks(html: string): string {
  if (mediaDeliveryMode() === 'legacy') return html;
  return html.replace(/(<a\b[^>]*?\shref=")([^"]+)(")/gi,
    (_match, start: string, value: string, end: string) => `${start}${rewriteManagedMediaUrl(value)}${end}`);
}
