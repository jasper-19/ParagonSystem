import type { RequestHandler } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getAuthToken } from '../../security/auth-token';
import { authorizeLiveAdmin } from '../../security/live-session';
import { exactPdfBytes } from '../../storage/pdf-stream';
import { isManagedMediaObject, masterMediaObject, mediaDeliveryMode, mediaObjectVariants } from '../../storage/publication-media-path';
import { readPublicationMedia } from '../../storage/publication-media-storage';
import { findMediaIdsByStoragePath, findStorageById, hasPublishedMediaReference } from './media.repository';

const mimeTypes: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
};
const maxBytes = 100 * 1024 * 1024;

type Dependencies = {
  findStorage: typeof findStorageById;
  findIds: typeof findMediaIdsByStoragePath;
  isPublished: typeof hasPublishedMediaReference;
  authorize: typeof authorizeLiveAdmin;
  read: typeof readPublicationMedia;
};

const defaults = { findStorage: findStorageById, findIds: findMediaIdsByStoragePath,
  isPublished: hasPublishedMediaReference, authorize: authorizeLiveAdmin, read: readPublicationMedia };

export function createPublicationMediaHandler(deps: Dependencies = defaults): RequestHandler {
  let active = 0;
  return async (req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    let admitted = false;
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    const deadline = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
    const notFound = () => res.status(404).json({ error: 'Media not found' });
    try {
      if (mediaDeliveryMode() === 'legacy') { notFound(); return; }
      if (active >= 24) { res.status(503).set('Retry-After', '5').json({ error: 'Media delivery is busy' }); return; }
      active++; admitted = true;
      const id = req.params['id'];
      let path: string;
      let ids: string[];
      if (typeof id === 'string') {
        const record = await deps.findStorage(id);
        if (!record) { notFound(); return; }
        const variant = req.query.variant;
        if (variant !== undefined && (typeof variant !== 'string' || !['thumbnail', 'medium', 'large'].includes(variant))) {
          notFound(); return;
        }
        const variants = mediaObjectVariants(record.storagePath);
        path = typeof variant === 'string' && variants.length > 1
          ? variants.find(name => name.endsWith(`/${variant}.webp`)) ?? record.storagePath : record.storagePath;
        ids = [id];
      } else {
        const parts = req.params['objectPath'];
        path = Array.isArray(parts) ? parts.join('/') : '';
        if (!isManagedMediaObject(path)) { notFound(); return; }
        ids = await deps.findIds(masterMediaObject(path));
      }
      if (!isManagedMediaObject(path)) { notFound(); return; }
      if (!await deps.isPublished(path, ids)) {
        const token = getAuthToken(req)?.token;
        // A live administrator can preview unpublished records and legacy objects.
        if (!token || !await deps.authorize(token)) { notFound(); return; }
      }
      const range = req.get('Range');
      if (range !== undefined && !/^bytes=(?:\d{1,9}-\d{0,9}|-\d{1,9})$/.test(range)) {
        res.status(416).end(); return;
      }
      const head = req.method === 'HEAD';
      const response = await deps.read(path, { head, range, signal: deadline });
      if ([400, 403, 404].includes(response.status)) { await response.body?.cancel(); notFound(); return; }
      if (response.status === 416) { await response.body?.cancel(); res.status(416).end(); return; }
      const length = Number(response.headers.get('Content-Length'));
      const encoding = response.headers.get('Content-Encoding');
      const contentRange = response.headers.get('Content-Range');
      const rangeMatch = contentRange && /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange);
      if ((response.status !== 200 && (response.status !== 206 || !range || !rangeMatch ||
        Number(rangeMatch[2]) - Number(rangeMatch[1]) + 1 !== length ||
        Number(rangeMatch[3]) > maxBytes || Number(rangeMatch[2]) >= Number(rangeMatch[3]))) ||
        (!head && !response.body) || !Number.isSafeInteger(length) || length < 1 || length > maxBytes ||
        (encoding !== null && encoding !== 'identity')) {
        await response.body?.cancel();
        throw new Error('Invalid media response');
      }
      const mimeType = mimeTypes[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]!;
      res.status(response.status).set({ 'Content-Type': mimeType, 'Content-Length': String(length), 'Accept-Ranges': 'bytes' });
      if (response.status === 206 && contentRange) res.set('Content-Range', contentRange);
      if (head) { await response.body?.cancel(); res.end(); return; }
      await pipeline(Readable.fromWeb(response.body as any), exactPdfBytes(length), res, { signal: deadline });
    } catch {
      if (res.headersSent || deadline.aborted) res.destroy();
      else {
        res.removeHeader('Content-Length'); res.removeHeader('Content-Range'); res.removeHeader('Content-Type');
        next(Object.assign(new Error('Media delivery is unavailable'), { statusCode: 503 }));
      }
    } finally {
      if (admitted) active--;
      res.removeListener('close', abort);
    }
  };
}
