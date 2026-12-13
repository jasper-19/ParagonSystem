import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_ENDPOINTS } from '../config/api.config';
import { ArticleService } from './article.service';
import { ArticlesUpdatedPayload, SocketService } from './socket.service';

describe('ArticleService realtime updates', () => {
  const api = API_ENDPOINTS.articles;
  const feed = { featured: [], mostViewed: [], categories: [], moreStories: [] };
  const refreshedFeed = { ...feed, categories: [{ category: 'News', articles: [] }] };
  let invalidate: (payload?: ArticlesUpdatedPayload) => void;
  let reconnect: () => void;
  let service: ArticleService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: SocketService,
          useValue: {
            onArticlesUpdated: (callback: typeof invalidate) => { invalidate = callback; },
            on: (_event: string, callback: () => void) => { reconnect = callback; },
          },
        },
      ],
    });
    service = TestBed.inject(ArticleService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends the semantic flag on submitted searches and bypasses cached keyword results', () => {
    service.searchArticles('campus').subscribe();
    http.expectOne(req => req.url === api && !req.params.has('semantic')).flush([]);
    service.searchArticles('campus', true).subscribe();
    http.expectOne(req => req.url === api && req.params.get('semantic') === 'true').flush([]);
    const filters = { search: 'campus', page: 1, limit: 6 };
    const response = { ...filters, tags: [], categories: [], articles: [], hasMore: false };
    service.getCategoryFeed(filters).subscribe();
    http.expectOne(req => req.url === api + '/category-feed' && !req.params.has('semantic')).flush(response);
    service.getCategoryFeed({ ...filters, semantic: true }).subscribe();
    http.expectOne(req => req.url === api + '/category-feed' && req.params.get('semantic') === 'true').flush(response);
  });

  it('refreshes active feeds when the server sends an event without a payload', () => {
    service.getHomepageFeed().subscribe();
    http.expectOne(`${api}/homepage-feed`).flush(feed);
    service.getSearchFeed().subscribe();
    http.expectOne(`${api}/search-feed`).flush({ recent: [], categories: [] });

    invalidate();

    http.expectOne(request =>
      request.url === `${api}/homepage-feed` && request.params.has('_refresh'),
    ).flush(refreshedFeed);
    http.expectOne(request => request.url === `${api}/search-feed` && request.params.has('_refresh'))
      .flush({ recent: [], categories: [] });
    expect(service.homepageFeed()).toEqual(refreshedFeed);
  });

  it('catches up after reconnect even when the original homepage request is still in flight', () => {
    service.getHomepageFeed().subscribe();
    const original = http.expectOne(`${api}/homepage-feed`);

    reconnect();

    http.expectOne(request => request.url === `${api}/homepage-feed` && request.params.has('_refresh'))
      .flush(refreshedFeed);
    original.flush(feed);
    expect(service.homepageFeed()).toEqual(refreshedFeed);
  });

  it.each([404, 503])('removes an unavailable story when slug resolution returns %i and recovers on refresh', status => {
    const article = { article: { slug: 'test-story' }, related: [], otherStories: [] };
    const url = `${api}/test-story/feed`;
    service.loadArticleFeed('test-story');
    http.expectOne(url).flush(article);

    invalidate();
    http.expectOne(request => request.url === url)
      .flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${api}/test-story/resolve`)
      .flush(null, { status, statusText: 'Resolution failed' });
    expect(service.articleFeed()).toBeNull();
    expect(service.articleFeedErrorStatus()).toBe(404);

    reconnect();
    http.expectOne(request => request.url === url).flush(article);
    expect(service.articleFeed()?.article.slug).toBe('test-story');
    expect(service.articleFeedErrorStatus()).toBeNull();
  });

  it('uses the public slug history when an open published story is renamed', () => {
    const url = `${api}/test-story/feed`;
    service.loadArticleFeed('test-story');
    http.expectOne(url).flush({ article: { slug: 'test-story' }, related: [], otherStories: [] });

    invalidate();
    http.expectOne(request => request.url === url)
      .flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${api}/test-story/resolve`).flush({ slug: 'renamed-story', redirect: true });

    expect(service.slugChanged()).toEqual({ previousSlug: 'test-story', currentSlug: 'renamed-story' });
  });
});
