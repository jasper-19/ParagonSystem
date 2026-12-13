import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type { Navigation, ParamMap, Params } from '@angular/router';
import { BehaviorSubject, Observable, Subject, finalize, of, tap, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ArticleService } from '../../core/services/article.service';
import type { CategoryPageFeed } from '../../models/category-page-feed.model';
import { CategoriesPage } from './categories-page';

describe('Top Articles filters', () => {
  const defaultParams = { sort: 'mostViewed', category: 'News' };
  const emptyFeed: CategoryPageFeed = {
    articles: [],
    categories: [],
    tags: [],
    page: 1,
    limit: 6,
    hasMore: false,
  };
  let queryParams: BehaviorSubject<ParamMap>;
  const navigation = signal<Pick<Navigation, 'trigger'> | null>(null);
  const navigate = vi.fn();
  type FeedParams = Parameters<ArticleService['loadCategoryFeed']>[0];
  const loadCategoryFeed = vi.fn<(params: FeedParams) => Observable<CategoryPageFeed>>();

  function configurePage(params: Params): void {
    queryParams = new BehaviorSubject(convertToParamMap(params));
    const categoryFeed = signal<CategoryPageFeed | null>(null);
    TestBed.configureTestingModule({
      imports: [CategoriesPage],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParamMap: queryParams } },
        { provide: Router, useValue: { navigate, currentNavigation: navigation } },
        {
          provide: ArticleService,
          useValue: {
            categoryFeed,
            categoryArticles: signal([]),
            articlesChanged: signal(0),
            loadCategoryFeed: (filters: FeedParams) =>
              loadCategoryFeed(filters).pipe(tap(feed => categoryFeed.set(feed))),
          },
        },
      ],
    });
  }

  function createPage(params: Params = defaultParams): CategoriesPage {
    configurePage(params);
    const page = TestBed.runInInjectionContext(() => new CategoriesPage());
    TestBed.tick();
    return page;
  }

  beforeEach(() => {
    navigation.set(null);
    navigate.mockReset().mockImplementation((_commands, options) => {
      const params = queryParams.value;
      const merged: Params =
        options.queryParamsHandling === 'merge'
          ? Object.fromEntries(params.keys.map(key => [key, params.getAll(key)]))
          : {};
      Object.assign(merged, options.queryParams);
      for (const key of Object.keys(merged)) {
        if (merged[key] == null) delete merged[key];
      }
      queryParams.next(convertToParamMap(merged));
      return Promise.resolve(true);
    });
    loadCategoryFeed.mockReset().mockReturnValue(of(emptyFeed));
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('uses the category, sort, search, and topics from a deep link and restores earlier URL state', () => {
    const page = createPage({ ...defaultParams, q: 'campus arts', topic: ['music', 'visual-art'] });

    expect(page.searchQuery()).toBe('campus arts');
    expect(page.selectedTags()).toEqual(['music', 'visual-art']);
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'News',
        sort: 'mostViewed',
        search: 'campus arts',
        tags: ['music', 'visual-art'],
        page: 1,
      }),
    );

    queryParams.next(convertToParamMap({ sort: 'invalid' }));
    TestBed.tick();
    expect(page.sort()).toBe('latest');
    expect(page.selectedCategory()).toBeUndefined();
    expect(page.searchQuery()).toBe('');
    expect(page.selectedTags()).toEqual([]);
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'latest', search: '', tags: [], page: 1 }),
    );
  });

  it('only opts into semantic results after submission and restores normal ranking on clear', () => {
    vi.useFakeTimers();
    const page = createPage({ category: 'News', topic: 'science' });
    page.onSearchInput('campus labs');
    vi.advanceTimersByTime(350);
    TestBed.tick();
    expect(loadCategoryFeed.mock.lastCall?.[0].semantic).toBeUndefined();
    page.submitSearch();
    TestBed.tick();
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(expect.objectContaining({
      search: 'campus labs', semantic: true, sort: undefined, category: 'News', tags: ['science'],
    }));
    page.setSort('latest');
    TestBed.tick();
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(expect.objectContaining({ semantic: true, sort: 'latest' }));
    page.setSort('relevance');
    TestBed.tick();
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(expect.objectContaining({ semantic: true, sort: undefined }));
    page.onSearchInput('some other topic');
    vi.advanceTimersByTime(350);
    TestBed.tick();
    expect(loadCategoryFeed.mock.lastCall?.[0].semantic).toBeUndefined();
    page.clearFilters();
    TestBed.tick();
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(expect.objectContaining({ search: '', sort: 'latest' }));
  });

  it('adds and removes individual topics and clears all topics while keeping the other filters', () => {
    const page = createPage({ ...defaultParams, q: 'campus', topic: 'music' });

    page.toggleTag('visual-art');
    expect(queryParams.value.getAll('topic')).toEqual(['music', 'visual-art']);
    page.toggleTag('music');
    expect(queryParams.value.getAll('topic')).toEqual(['visual-art']);
    page.clearTopics();
    TestBed.tick();

    expect(queryParams.value.has('topic')).toBe(false);
    expect(queryParams.value.get('q')).toBe('campus');
    expect(queryParams.value.get('category')).toBe('News');
    expect(queryParams.value.get('sort')).toBe('mostViewed');
    expect(page.selectedTags()).toEqual([]);
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'campus', category: 'News', sort: 'mostViewed', tags: [] }),
    );
  });

  it('shows a selected topic after collapse and lets readers clear it from empty results', () => {
    const tags = Array.from({ length: 10 }, (_, index) => `topic-${index}`);
    loadCategoryFeed.mockReturnValue(of({ ...emptyFeed, tags: [...tags, 'visual-art'] }));
    configurePage({ ...defaultParams, q: 'campus' });
    const fixture = TestBed.createComponent(CategoriesPage);
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    const disclosure = host.querySelector<HTMLButtonElement>('.tags-toggle')!;

    disclosure.click();
    fixture.detectChanges();
    const topic = [...host.querySelectorAll<HTMLButtonElement>('.filter-chip--tag')].find(
      button => button.textContent?.trim() === 'Visual Art',
    )!;
    topic.click();
    fixture.detectChanges();
    expect(topic.getAttribute('aria-pressed')).toBe('true');

    disclosure.click();
    fixture.detectChanges();
    expect(disclosure.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[aria-label="Remove topic: Visual Art"]')).not.toBeNull();

    host.querySelector<HTMLButtonElement>('.results-empty button')!.click();
    fixture.detectChanges();
    expect(host.querySelector('[aria-label="Remove topic: Visual Art"]')).toBeNull();
    expect(host.querySelector('.results-empty button')).toBeNull();
    expect(queryParams.value.get('q')).toBe('campus');
    expect(queryParams.value.get('category')).toBe('News');
    expect(queryParams.value.get('sort')).toBe('mostViewed');
  });

  it('clears pending search text and allows repeating a previous search after clearing', () => {
    const page = createPage({ ...defaultParams, topic: 'music' });
    vi.useFakeTimers();

    page.onSearchInput('campus');
    page.clearFilters();
    vi.advanceTimersByTime(400);
    expect(page.search()).toBe('');
    expect(page.searchQuery()).toBe('');
    expect(queryParams.value.keys).toEqual([]);

    page.onSearchInput('campus');
    vi.advanceTimersByTime(400);
    expect(queryParams.value.get('q')).toBe('campus');

    page.clearFilters();
    page.onSearchInput('campus');
    vi.advanceTimersByTime(400);
    expect(queryParams.value.get('q')).toBe('campus');
  });

  it('discards a pending search when browser history restores a different filter', () => {
    const page = createPage({ ...defaultParams, q: 'campus', topic: 'music' });
    vi.useFakeTimers();
    page.onSearchInput('draft');

    navigation.set({ trigger: 'popstate' });
    queryParams.next(convertToParamMap({ ...defaultParams, q: 'campus', topic: 'visual-art' }));
    navigation.set(null);
    vi.advanceTimersByTime(400);

    expect(page.searchQuery()).toBe('campus');
    expect(page.selectedTags()).toEqual(['visual-art']);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps a newer search draft when an earlier navigation finishes', () => {
    const page = createPage();
    vi.useFakeTimers();
    let finishFirstSearch!: () => void;
    navigate.mockImplementationOnce((_commands, options) =>
      new Promise<boolean>(resolve => {
        finishFirstSearch = () => {
          queryParams.next(convertToParamMap({ ...defaultParams, ...options.queryParams }));
          resolve(true);
        };
      }),
    );

    page.onSearchInput('campus');
    vi.advanceTimersByTime(350);
    page.onSearchInput('campus arts');
    finishFirstSearch();

    expect(page.search()).toBe('campus');
    expect(page.searchQuery()).toBe('campus arts');
    vi.advanceTimersByTime(350);
    expect(queryParams.value.get('q')).toBe('campus arts');
    expect(page.search()).toBe('campus arts');
  });

  it('cancels an outdated pagination request and starts the new filter at page one', () => {
    const pendingPage = new Subject<CategoryPageFeed>();
    const dispose = vi.fn();
    loadCategoryFeed
      .mockReturnValueOnce(of({ ...emptyFeed, hasMore: true }))
      .mockReturnValueOnce(pendingPage.pipe(finalize(dispose)));
    const page = createPage();

    page.onLoadMore();
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    expect(dispose).not.toHaveBeenCalled();

    queryParams.next(convertToParamMap({ ...defaultParams, topic: 'music' }));
    TestBed.tick();
    expect(dispose).toHaveBeenCalledOnce();
    expect(loadCategoryFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, tags: ['music'] }),
    );

    pendingPage.next({ ...emptyFeed, page: 2, hasMore: true });
    pendingPage.complete();
    expect(page.hasMore()).toBe(false);
    expect(page.loadError()).toBeNull();
  });

  it('exposes a failed request and retries the same page without advancing pagination', () => {
    loadCategoryFeed
      .mockReturnValueOnce(of({ ...emptyFeed, hasMore: true }))
      .mockReturnValueOnce(throwError(() => new Error('Offline')));
    const page = createPage();

    page.onLoadMore();
    expect(page.loadError()).toContain('try again');
    expect(page.currentPage()).toBe(2);

    page.retryLoad();
    expect(loadCategoryFeed.mock.calls.map(([params]) => params.page)).toEqual([1, 2, 2]);
    expect(page.loadError()).toBeNull();
    expect(page.currentPage()).toBe(3);
  });
});
