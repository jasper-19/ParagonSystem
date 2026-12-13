import assert from 'node:assert/strict';
import { after, afterEach, mock, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import express from 'express';
import db from '../../config/db';
import routes from './article.routes';
import { getArticleFeed } from './article.service';
import { signAuthToken } from '../../security/auth-token';
import { errorHandler } from '../../middlewares/errorHandler';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'public-article-regression-only-secret-at-least-32';
afterEach(() => mock.restoreAll());
after(async () => { await db.end(); });

test('submitted public searches supplement weak keywords only, with quota and outage fallback', async (t) => {
  const request = globalThis.fetch;
  const original = { ...process.env };
  process.env.ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID = 'a'.repeat(32);
  process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN = 'fixture';
  t.after(() => {
    for (const key of ['ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID', 'ARTICLE_EXCERPT_WORKERS_AI_TOKEN']) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  let archivedWhileWaiting = false;
  const provider = mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const [term] = JSON.parse(String(init.body)).text;
    if (term === 'outage') {
      archivedWhileWaiting = true;
      return new Response(null, { status: 503 });
    }
    return Response.json({ success: true, result: { data: [Array(1024).fill(0.01)] } });
  });
  const row = (slug: string) => ({ slug, title: slug, status: 'Published' });
  mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('SELECT DISTINCT')) return { rows: [] };
    if (sql.includes('article_semantic_matches')) {
      if (values.includes('index-error')) throw new Error('Unavailable index');
      return { rows: [row('keyword'), row('semantic')] };
    }
    if (values.includes('outage') && !archivedWhileWaiting) return { rows: [row('keyword'), row('archived')] };
    if (values.includes('strong')) return { rows: [row('one'), row('two'), row('three')] };
    if (values.includes('exact')) return { rows: [row('EXACT')] };
    return { rows: [row('keyword')] };
  });
  const app = express();
  app.use('/articles', routes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/articles`;
  async function search(path: string) {
    const response = await request(base + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    type Cards = Array<{ slug: string }>;
    const body = await response.json() as Cards | { articles: Cards };
    return (Array.isArray(body) ? body : body.articles).map(article => article.slug);
  }
  assert.deepEqual(await search('?search=typing'), ['keyword']);
  assert.deepEqual(await search('?semantic=true&search=exact'), ['EXACT']);
  assert.deepEqual(await search('?semantic=true&search=strong&limit=1'), ['one']);
  assert.equal(provider.mock.callCount(), 0);
  assert.deepEqual(await search('?semantic=true&search=weak'), ['keyword', 'semantic']);
  assert.deepEqual(await search('/category-feed?semantic=true&search=weak'), ['keyword', 'semantic']);
  assert.deepEqual(await search('?semantic=true&search=outage'), ['keyword']);
  assert.deepEqual(await search('?semantic=true&search=index-error'), ['keyword']);
  for (let i = 0; i < 6; i++) await search('?semantic=true&search=weak');
  const calls = provider.mock.callCount();
  assert.deepEqual(await search('/category-feed?semantic=true&search=limited'), ['keyword']);
  assert.equal(provider.mock.callCount(), calls);
});

test('article feed keeps ranked cards in order and excludes them and the current story from Other Stories', async () => {
  const row = (slug: string) => ({ id: slug, slug, title: slug, tags: ['Campus'], category: 'News', status: 'Published' });
  const ranked = ['old-feature', 'new-match', 'first', 'second', 'third', 'fourth'];
  mock.method(db, 'query', async (sql: string, values: unknown[]) => {
    if (sql.includes('FROM article_credits')) return { rows: [] };
    if (sql.includes('WHERE slug = $1')) return { rows: [row('current')] };
    if (values.some(Array.isArray)) {
      assert.ok(values.includes(6));
      return { rows: ranked.map(row) };
    }
    return { rows: ['current', 'second', 'other', 'old-feature', 'another'].map(row) };
  });
  const feed = await getArticleFeed('current');
  assert.deepEqual(feed.related.map(card => card.slug), ranked);
  assert.deepEqual(feed.otherStories.map(card => card.slug), ['other', 'another']);
});

test('public slug/feed/preview/list endpoints never expose drafts, and admin editing stays protected', async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    statements.push({ sql, values });
    if (sql.includes('FROM articles')) {
      const publishedFilter = /LOWER\(status::text\) = 'published'/.test(sql) ||
        (/LOWER\(status::text\) = LOWER\(\$\d+\)/.test(sql) && values.includes('Published'));
      const slug = values[0];
      const status = slug === 'public-story' || slug === 'Published' ? 'Published' : 'Draft';
      if (publishedFilter && status !== 'Published' && typeof slug === 'string' && slug !== 'Published') return { rows: [] };
      if (/WHERE slug = \$1/.test(sql)) assert.deepEqual(values, [slug]);
      return { rows: [{ id: '11111111-1111-4111-8111-111111111111', title: status === 'Draft' ? 'Private draft' : 'Published title',
        slug: typeof slug === 'string' && slug !== 'Published' ? slug : 'public-story', status,
        excerpt: 'Public introduction', content: '<p>Article body</p>', image: 'https://images.example/news.jpg',
        seo_description: 'Alternate description', language: 'fil', content_modified_at: '2026-01-01T10:00:00.000Z',
        category: 'News', author: 'Campus writer', published_at: new Date(), created_at: new Date() }] };
    }
    if (sql.includes('FROM article_credits')) return { rows: [] };
    throw new Error('Unexpected query in isolated public-read tests');
  });
  const app = express(); app.use('/articles', routes); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/articles`;
  try {
    for (const path of ['/draft-story', '/draft-story/feed', '/draft-story/preview']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 404, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(!(await response.text()).includes('Private draft'));
    }
    const preview = await fetch(`${base}/public-story/preview`);
    assert.equal(preview.status, 200); assert.equal(preview.headers.get('cache-control'), 'no-store');
    const body = await preview.json() as Record<string, unknown>;
    assert.equal(body['title'], 'Published title');
    assert.equal(body['content'], undefined); assert.equal(body['author'], undefined);
    const feed = await fetch(base + '/public-story/feed');
    assert.equal(feed.status, 200);
    const { article } = await feed.json() as { article: Record<string, unknown> };
    assert.equal(article['status'], 'Published');
    assert.equal(article['seoDescription'], 'Alternate description');
    assert.equal(article['language'], 'fil');
    assert.equal(article['modifiedAt'], '2026-01-01T10:00:00.000Z');
    for (const status of ['Draft', 'Archived', 'Scheduled']) {
      assert.equal((await fetch(`${base}?status=${status}`)).status, 400);
    }
    const browse = await fetch(base);
    assert.match(browse.headers.get('cache-control') ?? '', /^public/);
    const search = await fetch(base + '?search=campus');
    assert.equal(search.status, 200);
    assert.equal(search.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(base + '?search=' + 'a'.repeat(256))).status, 400);
    assert.ok(statements.some(entry => /LOWER\(status::text\) = LOWER\(\$\d+\)/.test(entry.sql) && entry.values.includes('Published')));
    assert.equal((await fetch(`${base}/admin/by-slug/draft-story`)).status, 401);
    const staffToken = signAuthToken({ subject: 'env-admin', role: 'staff' });
    assert.equal((await fetch(`${base}/admin/by-slug/draft-story`, { headers: { Authorization: `Bearer ${staffToken}` } })).status, 403);
    for (const [method, suffix] of [
      ['POST', ''],
      ['PATCH', '/11111111-1111-4111-8111-111111111111'],
      ['POST', '/11111111-1111-4111-8111-111111111111/excerpt-suggestion'],
    ] as const) {
      assert.equal((await fetch(base + suffix, { method })).status, 401);
      assert.equal((await fetch(base + suffix, { method, headers: { Authorization: 'Bearer ' + staffToken } })).status, 403);
    }
    const token = signAuthToken({ subject: 'env-admin', role: 'admin' });
    const editor = await fetch(`${base}/admin/by-slug/draft-story`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(editor.status, 200);
    assert.equal(editor.headers.get('cache-control'), 'private, no-store');
    assert.equal((await editor.json() as Record<string, unknown>)['status'], 'Draft');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
