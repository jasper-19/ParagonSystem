import { GlobalSettingsService } from '../../core/services/global-settings.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { ArticlePage } from './article';
import { ArticleService } from '../../core/services/article.service';
import { ArticleFeed } from '../../models/article-feed.model';

describe('Article reading states', () => {
  let fixture: ComponentFixture<ArticlePage>;
  const params = convertToParamMap({ slug: 'reading-example' });
  const feed = signal<ArticleFeed | null>(null);
  const error = signal<string | null>(null);
  const load = vi.fn();
  const example: ArticleFeed = {
    article: {
      id: 'reading-id', title: 'A reading example', slug: 'reading-example', excerpt: 'Article introduction.',
      content: '<h2>A section heading</h2><p>The full story with <strong>emphasis</strong>.</p><ul><li>A preserved list item</li></ul>',
      image: '', author: 'Campus Writer', photoby: 'Photo Contributor', graphicby: '', illusrationby: '',
      category: 'News', tags: ['campus'], status: 'Published', featured: false, views: 42,
      createdAt: new Date('2026-07-12'), publishedAt: new Date('2026-07-12'),
    }, related: [], otherStories: [],
  };

  beforeEach(async () => {
    feed.set(example); error.set(null); load.mockClear();
    await TestBed.configureTestingModule({ imports: [ArticlePage], providers: [
      provideRouter([]),
      { provide: GlobalSettingsService, useValue: { publicSettings: signal(null) } },
      { provide: ActivatedRoute, useValue: { paramMap: of(params), snapshot: { paramMap: params } } },
      { provide: ArticleService, useValue: {
        articleFeedErrorStatus: signal(500), articleFeed: feed.asReadonly(), articleFeedError: error.asReadonly(), slugChanged: signal(null),
        loadArticleFeed: load, releaseArticleFeed: vi.fn(), incrementViews: vi.fn().mockReturnValue(of(null)), clearSlugChanged: vi.fn(),
      } },
    ] }).compileComponents();
    fixture = TestBed.createComponent(ArticlePage);
    await fixture.whenStable();
  });

  it('preserves rich story content, credits, metadata and navigation without an empty cover tile', () => {
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('h1')?.textContent).toContain(example.article.title);
    expect(host.querySelector('.article-copy strong')?.textContent).toBe('emphasis');
    expect(host.querySelector('.article-copy li')?.textContent).toBe('A preserved list item');
    expect(host.textContent).toContain('Photo Contributor');
    expect(host.textContent).toContain('42 views');
    expect(host.querySelector('.article-cover')).toBeNull();
    expect(host.querySelector('a[href="/top-articles?category=News"]')).not.toBeNull();
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain('/assets/paragon-social-preview.jpg');
  });

  it('displays an external organization credit including commas and HTML-looking text literally', async () => {
    const name = 'Campus News Agency, Inc. <img src=x onerror=alert(1)>';
    feed.set({ ...example, article: { ...example.article, photoby: name,
      credits: [{ staffId: null, creditedName: name, creditType: 'photo' }] } });
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.article-credits')?.textContent).toContain(name);
    expect(fixture.nativeElement.querySelector('img[src="x"]')).toBeNull();
  });

  it('removes the previous story while another article loads', async () => {
    feed.set(null);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('app-page-loader')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('h1')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('A reading example');
  });

  it('offers retry and an archive link instead of an endless loader after a failed request', async () => {
    feed.set(null); error.set('The article could not be loaded. Check your connection and try again.');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[aria-live="polite"]')?.textContent).toContain('try again');
    expect(fixture.nativeElement.querySelector('app-page-loader')).toBeNull();
    fixture.nativeElement.querySelector('app-error-page button').click();
    expect(load).toHaveBeenLastCalledWith('reading-example');
    expect(fixture.nativeElement.querySelector('app-error-page a[href="/top-articles"]')?.getAttribute('href')).toBe('/top-articles');
  });

  it('uses the public fallback when the article image has an unsafe URL scheme', async () => {
    feed.set({ ...example, article: { ...example.article, image: 'javascript:alert(1)' } });
    await fixture.whenStable();
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain('/assets/paragon-social-preview.jpg');
    expect(document.querySelector('meta[name="twitter:image:alt"]')?.getAttribute('content')).toBe(example.article.title);
  });

  it('does not carry another image dimensions into browser article navigation', async () => {
    for (const [property, content] of Object.entries({ 'og:image:width': '1200', 'og:image:height': '630', 'og:image:type': 'image/jpeg' })) {
      const tag = document.createElement('meta'); tag.setAttribute('property', property); tag.content = content;
      document.head.appendChild(tag);
    }
    feed.set({ ...example, article: { ...example.article, image: 'https://images.example/different-story.webp' } });
    await fixture.whenStable();
    expect(document.querySelector('meta[property="og:image:width"]')).toBeNull();
    expect(document.querySelector('meta[property="og:image:height"]')).toBeNull();
    expect(document.querySelector('meta[property="og:image:type"]')).toBeNull();
    expect(document.querySelector('meta[property="og:image:secure_url"]')?.getAttribute('content')).toBe('https://images.example/different-story.webp');
  });
});
