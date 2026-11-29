import db from '../config/db';
import { isRenderStaging } from '../config/env';
import { supabase } from '../config/storage';
import { assertPrivatePdfAccessPolicy } from './private-pdf-policy';
import { mediaBucketName, mediaCloudOrigins, mediaDeliveryMode } from './publication-media-path';

const prefix = 'media/paragon-release-probe-20261129';
const publishedPath = `${prefix}/published.png`;
const unpublishedPath = `${prefix}/unpublished.png`;
const fixtureSlug = 'paragon-staging-release-probe-20261129';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4soUBAARIAak7TyfZAAAAAElFTkSuQmCC', 'base64');

/** The staging Render service keeps the storage credential. Never run this against production. */
export async function runStagingMediaProbe(): Promise<void> {
  const action = process.env.PARAGON_STAGE_MEDIA_PROBE;
  if (!action) return;
  if (!isRenderStaging() || mediaCloudOrigins().upstream.hostname !== 'ggatqtibmizmwijchyqx.supabase.co') {
    throw new Error('Staging media probe requires isolated staging storage');
  }
  const bucket = mediaBucketName();
  if (bucket !== 'paragon-media') throw new Error('Unexpected staging media bucket');
  const store = supabase.storage.from(bucket);
  const bucketInfo = await supabase.storage.getBucket(bucket);
  if (bucketInfo.error || !bucketInfo.data) throw new Error('Staging media bucket is unavailable');

  if (action === 'seed' && mediaDeliveryMode() === 'transition' && bucketInfo.data.public) {
    for (const path of [publishedPath, unpublishedPath]) {
      const result = await store.upload(path, pixel, { contentType: 'image/png', upsert: false, cacheControl: '0' });
      if (result.error && ![result.error.statusCode, result.error.status].some(value => String(value) === '409')) {
        throw new Error('Staging probe object upload failed');
      }
    }
    const { data } = store.getPublicUrl(publishedPath);
    await db.query(`INSERT INTO public.articles (slug,title,excerpt,content,author,category,status,image,published_at)
      VALUES ($1,'Staging media verification','Synthetic release test','<p>Synthetic release test</p>',
        'Staging QA','News','Published',$2,NOW()) ON CONFLICT (slug) DO NOTHING`, [fixtureSlug, data.publicUrl]);
    return;
  }
  if (action === 'private' && mediaDeliveryMode() === 'private') {
    await assertPrivatePdfAccessPolicy(db, bucket);
    if (bucketInfo.data.public) {
      const result = await supabase.storage.updateBucket(bucket, { public: false });
      if (result.error) throw new Error('Staging media bucket visibility change failed');
    }
    return;
  }
  throw new Error('Unsupported staging media probe configuration');
}
