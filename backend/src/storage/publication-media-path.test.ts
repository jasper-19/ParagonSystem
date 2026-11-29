import assert from 'node:assert/strict';
import test from 'node:test';
import { isManagedMediaObject, mediaPublicationUrls, rewriteManagedMediaLinks, rewriteManagedMediaUrl } from './publication-media-path';

const id = '11111111-1111-4111-8111-111111111111';
const root = 'https://storage.invalid/storage/v1/object/public/paragon-media/';
const origin = 'https://api.invalid';
const asset = `media/${id}/large.webp`;

test('managed URLs follow configured delivery mode and preserve unrelated links', t => {
  const env = process.env;
  process.env = { ...env, MEDIA_DELIVERY_MODE: 'legacy', SUPABASE_URL: 'https://storage.invalid',
    SUPABASE_STORAGE_BUCKET: 'paragon-media', API_BASE_URL: `${origin}/` };
  t.after(() => { process.env = env; });

  assert.equal(rewriteManagedMediaUrl(root + asset), root + asset);
  for (const mode of ['transition', 'private']) {
    process.env.MEDIA_DELIVERY_MODE = mode;
    const proxy = `${origin}/api/media/objects/${asset}`;
    assert.equal(rewriteManagedMediaUrl(root + asset), proxy);
    assert.equal(rewriteManagedMediaUrl('https://external.invalid/file.webp'), 'https://external.invalid/file.webp');
    assert.equal(rewriteManagedMediaUrl(root + 'media/../logo.jpg'), '');
    assert.equal(isManagedMediaObject('media/folder/../../asset.jpg'), false);
    assert.equal(isManagedMediaObject('media/folder/asset.svg'), false);
    assert.equal(rewriteManagedMediaLinks(`<a href="${root}${asset}">Asset</a>`), `<a href="${proxy}">Asset</a>`);
    assert.ok(mediaPublicationUrls(asset, id).includes(`${origin}/api/media/${id}/file?variant=thumbnail`));
    assert.ok(mediaPublicationUrls(`articles/${id}/medium.webp`).includes(`${root}articles/${id}/original.webp`));
    assert.ok(!mediaPublicationUrls(`articles/${id}/original.webp`).includes(`${root}articles/${id}/large.webp`));
  }
});
