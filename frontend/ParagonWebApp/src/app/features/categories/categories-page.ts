import { Component, signal, computed, effect, inject, DestroyRef, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { Subject, Subscription, debounceTime } from 'rxjs';
import { GetArticlesParams, ArticleSortOption } from '../../models/article-query.model';
import { ArticleService } from '../../core/services/article.service';
import { CategoriesHero } from './components/hero-section/categories-hero';
import { CategoriesArticles } from './components/articles-section/categories-articles';

const COLLAPSED_TOPIC_COUNT = 10;
const PAGE_SIZE = 6;

@Component({
  selector: 'app-categories-page',
  standalone: true,
  imports: [CommonModule, CategoriesHero, CategoriesArticles],
  templateUrl: './categories-page.html',
  styleUrl: './categories-page.scss',
})
export class CategoriesPage {
  private readonly articleService = inject(ArticleService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly searchChanges = new Subject<string | null>();
  private request?: Subscription;
  private pendingQueryParams?: Params;

  readonly search = signal('');
  readonly searchQuery = signal('');
  private readonly submittedQuery = signal('');
  readonly submitted = computed(() => !!this.search() && this.search() === this.submittedQuery());
  readonly selectedCategory = signal<string | undefined>(undefined);
  readonly sort = signal<ArticleSortOption>('latest');
  private readonly explicitLatest = signal(false);
  readonly useRelevance = computed(() =>
    this.submitted() && this.sort() === 'latest' && !this.explicitLatest()
  );
  readonly selectedTags = signal<string[]>([], {
    equal: (previous, next) =>
      previous.length === next.length && previous.every((tag, index) => tag === next[index]),
  });
  readonly showAllTags = signal(false);
  readonly currentPage = signal(1);
  readonly loading = signal(false);
  readonly initialLoading = signal(true);
  readonly loadError = signal<string | null>(null);

  readonly categories = computed(() => this.articleService.categoryFeed()?.categories ?? []);
  readonly tags = computed(() =>
    (this.articleService.categoryFeed()?.tags ?? []).filter(tag => tag.trim().length > 0)
  );
  readonly articles = computed(() =>
    this.currentPage() === 1 ? [] : this.articleService.categoryArticles()
  );
  readonly hasMore = computed(() => this.articleService.categoryFeed()?.hasMore ?? true);
  readonly total = computed(() => this.articles().length);
  readonly visibleTags = computed(() =>
    this.showAllTags() ? this.tags() : this.tags().slice(0, COLLAPSED_TOPIC_COUNT)
  );
  readonly hiddenTagCount = computed(() => Math.max(0, this.tags().length - COLLAPSED_TOPIC_COUNT));
  readonly activeFilterCount = computed(() =>
    (this.search().trim() ? 1 : 0) +
    (this.selectedCategory() ? 1 : 0) +
    (this.sort() !== 'latest' ? 1 : 0) +
    this.selectedTags().length
  );
  readonly hasActiveFilters = computed(() => this.activeFilterCount() > 0);

  private readonly filters = computed(() => ({
    search: this.search(),
    category: this.selectedCategory(),
    sort: this.useRelevance() ? undefined : this.sort(),
    semantic: this.submitted() || undefined,
    tags: this.selectedTags(),
  }));

  constructor() {
    this.searchChanges.pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef)).subscribe(value => {
      const search = value?.trim();
      const pendingSearch = this.pendingQueryParams?.['q'];
      const targetSearch = pendingSearch === undefined ? this.search() : pendingSearch ?? '';
      if (search !== undefined && search !== targetSearch) {
        this.updateUrl({ q: search || null });
      }
    });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const pendingSearch = this.pendingQueryParams?.['q'];
      this.pendingQueryParams = undefined;
      const search = params.get('q')?.trim() ?? '';
      const isHistoryNavigation = this.router.currentNavigation?.()?.trigger === 'popstate';
      const isOwnSearch = pendingSearch !== undefined && (pendingSearch ?? '') === search;
      if (isHistoryNavigation || search !== this.submittedQuery()) this.submittedQuery.set('');
      if (isHistoryNavigation || (search !== this.search() && !isOwnSearch)) {
        this.searchChanges.next(null);
        this.searchQuery.set(search);
      }
      this.search.set(search);
      this.selectedCategory.set(params.get('category')?.trim() || undefined);
      const sort = params.get('sort');
      this.explicitLatest.set(sort === 'latest');
      this.sort.set(sort === 'oldest' || sort === 'mostViewed' ? sort : 'latest');
      this.selectedTags.set([...new Set(params.getAll('topic').filter(tag => tag.trim()))].sort());
    });

    effect(() => {
      this.filters();
      this.articleService.articlesChanged();
      untracked(() => {
        this.request?.unsubscribe();
        this.currentPage.set(1);
        this.loading.set(false);
        this.initialLoading.set(true);
        this.loadArticles();
      });
    });

    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
  }

  private loadArticles(): void {
    const page = this.currentPage();
    if (this.loading() || (page > 1 && !this.hasMore())) return;

    this.loading.set(true);
    this.loadError.set(null);

    const params: GetArticlesParams = { ...this.filters(), page, limit: PAGE_SIZE };
    this.request = this.articleService.loadCategoryFeed(params).subscribe({
      next: () => {
        this.currentPage.set(page + 1);
        this.loading.set(false);
        this.initialLoading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.initialLoading.set(false);
        this.loadError.set('Articles could not be loaded. Check your connection and try again.');
      },
    });
  }

  onLoadMore(): void {
    this.loadArticles();
  }

  retryLoad(): void {
    this.loadArticles();
  }

  setSort(value: string): void {
    if (value === 'relevance' && this.submitted()) {
      this.updateUrl({ sort: null });
      return;
    }
    if (value !== 'latest' && value !== 'oldest' && value !== 'mostViewed') return;
    this.updateUrl({ sort: value === 'latest' && !this.submitted() ? null : value });
  }

  onSearchInput(value: string): void {
    this.searchQuery.set(value);
    this.searchChanges.next(value);
  }

  submitSearch(): void {
    const query = this.searchQuery().trim();
    this.searchChanges.next(null);
    this.submittedQuery.set(query);
    if (query !== this.search() || this.pendingQueryParams?.['q'] !== undefined) {
      this.updateUrl({ q: query || null });
    }
  }

  toggleTag(tag: string): void {
    const pendingTopics = this.pendingQueryParams?.['topic'];
    const current: string[] = pendingTopics === undefined ? this.selectedTags() : pendingTopics ?? [];
    const topics = current.includes(tag)
      ? current.filter(topic => topic !== tag)
      : [...current, tag].sort();
    this.updateUrl({ topic: topics.length ? topics : null });
  }

  toggleTagVisibility(): void {
    this.showAllTags.update(value => !value);
  }

  setCategory(category?: string): void {
    this.updateUrl({ category: category || null });
  }

  clearTopics(): void {
    this.updateUrl({ topic: null });
  }

  clearFilters(): void {
    this.searchChanges.next(null);
    this.searchQuery.set('');
    this.showAllTags.set(false);
    this.updateUrl({ category: null, sort: null, q: null, topic: null });
  }

  private updateUrl(queryParams: Params): void {
    const pending = { ...this.pendingQueryParams, ...queryParams };
    this.pendingQueryParams = pending;
    const settle = () => {
      if (this.pendingQueryParams === pending) this.pendingQueryParams = undefined;
    };
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: pending,
      queryParamsHandling: 'merge',
      preserveFragment: true,
      scroll: 'manual',
    }).then(settle, settle);
  }

  formatTag(tag: string): string {
    return tag
      .trim()
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\b\w/g, char => char.toUpperCase());
  }
}
