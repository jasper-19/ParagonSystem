import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContextOptions, Page } from 'playwright';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const outputDir = path.join(projectDir, 'public', 'captures');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright') as typeof import('playwright');
const desktop = { width: 1440, height: 810 };
const tablet = { width: 768, height: 1024 };
const mobile = { width: 390, height: 844 };
const baseUrl = new URL(process.env.STUDIO_CAPTURE_URL ?? 'https://paragon-system-gvlg.vercel.app/');
const record = !process.argv.includes('--stills-only');
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function isPublicDocument(url: URL) {
  return url.origin === baseUrl.origin && !/\/(?:admin|auth)(?:\/|$)/i.test(url.pathname);
}

async function makeContext(browser: Browser, viewport: { width: number; height: number }, video?: BrowserContextOptions['recordVideo']) {
  const narrow = viewport !== desktop;
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    hasTouch: narrow,
    isMobile: narrow,
    serviceWorkers: 'block',
    recordVideo: video,
  });
  // Use only trusted public or demo deployments. HTTP method filters cannot make arbitrary sites read-only.
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const readonly = safeMethods.has(request.method());
    const privatePath = /\/(?:admin|auth)(?:\/|$)/i.test(url.pathname);
    if (!readonly || privatePath || (request.resourceType() === 'document' && !isPublicDocument(url))) {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return context;
}

async function openPublicPage(page: Page, route: string) {
  const response = await page.goto(new URL(route, baseUrl).href, { waitUntil: 'domcontentloaded' });
  if (!response?.ok()) {
    throw new Error(`Could not open ${route} (HTTP ${response?.status() ?? 'unknown'}).`);
  }
  if (!isPublicDocument(new URL(response.url()))) throw new Error(`Public page ${route} redirected outside the capture scope.`);
}

async function settleAssets(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visible = Array.from(document.images).filter((image) => {
      const rect = image.getBoundingClientRect();
      return rect.top < innerHeight && rect.bottom > 0 && rect.width > 0;
    });
    await Promise.race([
      Promise.allSettled(visible.map((image) => image.decode())),
      new Promise((resolve) => setTimeout(resolve, 3500)),
    ]);
  });
}

const articleLink = (page: Page) => page.locator('a[href^="/article/"]:visible').filter({ hasText: /read article/i }).first();

async function captureHome(page: Page, destination: string) {
  await openPublicPage(page, '/');
  await articleLink(page).waitFor({ timeout: 30_000 });
  await settleAssets(page);
  await page.screenshot({ path: destination, animations: 'disabled' });
}

async function captureViewport(browser: Browser, viewport: { width: number; height: number }, destination: string) {
  const context = await makeContext(browser, viewport);
  try {
    await captureHome(await context.newPage(), destination);
  } finally {
    await context.close();
  }
}

function encodeRecording(input: string, output: string, start: number) {
  const binary = process.env.FFMPEG_PATH ?? (require('@ffmpeg-installer/ffmpeg') as { path: string }).path;
  const ffmpeg = spawnSync(binary, [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-ss', (start / 1_000).toFixed(3), '-i', input,
    '-vf', 'tpad=stop_mode=clone:stop_duration=15.25', '-t', '15.25',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-crf', '19', '-movflags', '+faststart',
    output,
  ], { encoding: 'utf8' });
  if (ffmpeg.error || ffmpeg.status !== 0) {
    throw new Error('FFmpeg could not normalize the recording.', { cause: ffmpeg.error ?? ffmpeg.stderr.trim() });
  }
}

async function capture() {
  if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('STUDIO_CAPTURE_URL must be a public HTTP(S) URL without credentials, query, or fragment.');
  }
  const stage = await mkdtemp(path.join(projectDir, '.capture-'));
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || undefined });
    const desktopContext = await makeContext(browser, desktop, record ? { dir: stage, size: desktop } : undefined);
    const page = await desktopContext.newPage();
    const start = performance.now();
    await captureHome(page, path.join(stage, 'home.png'));
    const ready = performance.now();
    const featured = articleLink(page);
    const href = await featured.getAttribute('href');
    if (!href || !/^\/article\/[a-z0-9.%_~-]+$/i.test(href)) throw new Error('The featured link must target a public article.');
    const featureImage = page.locator(`a[href="${href}"] img:visible`).first();
    const hasFeatureImage = await featureImage.isVisible();
    if (hasFeatureImage) {
      await featureImage.screenshot({ path: path.join(stage, 'feature-crop.png'), animations: 'disabled' });
    }
    if (record) {
      await page.waitForTimeout(1_800);
      await featured.hover();
      await page.waitForTimeout(1_200);
    }
    const bounds = await featured.boundingBox();
    if (!bounds) throw new Error('The featured article link has no visible bounds.');
    const clickSeconds = (performance.now() - ready) / 1_000;
    await featured.click();
    await page.waitForURL(new URL(href, baseUrl).href);
    await page.locator('main h1').first().waitFor({ timeout: 30_000 });
    await settleAssets(page);
    await page.screenshot({ path: path.join(stage, 'article.png'), animations: 'disabled' });
    const articleTitle = (await page.locator('main h1').first().innerText()).trim();
    if (record) await page.waitForTimeout(2_600);
    const scrollSeconds = (performance.now() - ready) / 1_000;
    await page.mouse.wheel(0, 1_000);
    await page.waitForFunction(() => window.scrollY > 0);
    await settleAssets(page);
    await page.screenshot({ path: path.join(stage, 'reading.png'), animations: 'disabled' });
    if (record) await page.waitForTimeout(3_000);

    const video = page.video();
    const end = performance.now();
    await desktopContext.close();
    const leadInTrim = Math.max(0, clickSeconds - 3);
    if (video) {
      const trimmedStart = ready - start + leadInTrim * 1_000;
      encodeRecording(await video.path(), path.join(stage, 'workflow.mp4'), trimmedStart);
      console.log(`Workflow click at ${(clickSeconds - leadInTrim).toFixed(2)}s, scroll at ${(scrollSeconds - leadInTrim).toFixed(2)}s`);
    }

    const secondary = await makeContext(browser, desktop);
    try {
      const issues = await secondary.newPage();
      await openPublicPage(issues, '/special-issues');
      await issues.locator('main').getByRole('heading', { name: /special issues/i }).first().waitFor({ timeout: 30_000 });
      await settleAssets(issues);
      await issues.screenshot({ path: path.join(stage, 'issues.png'), animations: 'disabled' });
    } finally {
      await secondary.close();
    }

    await captureViewport(browser, tablet, path.join(stage, 'tablet.png'));
    await captureViewport(browser, mobile, path.join(stage, 'mobile.png'));
    await writeFile(path.join(stage, 'manifest.json'), JSON.stringify({
      origin: baseUrl.origin,
      articlePath: href,
      articleTitle,
      viewports: { desktop, tablet, mobile },
      workflow: record ? {
        asset: 'workflow.mp4',
        durationSeconds: 15.25,
        sourceDurationSeconds: (end - ready) / 1_000,
        clickSeconds: clickSeconds - leadInTrim,
        scrollSeconds: scrollSeconds - leadInTrim,
        click: { x: (bounds.x + bounds.width / 2) / desktop.width, y: (bounds.y + bounds.height / 2) / desktop.height },
      } : null,
    }, null, 2) + '\n');

    await mkdir(outputDir, { recursive: true });
    const assets = ['home.png', 'article.png', 'reading.png', 'issues.png', 'tablet.png', 'mobile.png', 'manifest.json'];
    if (hasFeatureImage) assets.push('feature-crop.png');
    if (record) assets.push('workflow.mp4');
    for (const name of assets) await rename(path.join(stage, name), path.join(outputDir, name));
    console.log(`Captured ${assets.length} assets from ${baseUrl.origin} into ${outputDir}`);
  } finally {
    await browser?.close();
    await rm(stage, { recursive: true, force: true });
  }
}

capture().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
