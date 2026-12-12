import { PageLoaderComponent } from '../../../../../shared/components/page-loader/page-loader';
import { EditorialSuggestions } from './editorial-suggestions';
import { Component, DestroyRef, inject, signal, ElementRef, HostListener, computed, OnDestroy } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import {
  ReactiveFormsModule,
  Validators,
  NonNullableFormBuilder,
  AsyncValidatorFn,
  ValidationErrors
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ArticleService } from '../../../../../core/services/article.service';
import { Article, ArticleCategory, ArticleStatus, CreateArticleDto } from '../../../../../models/article.model';
import { RichTextEditorComponent } from '../../../../../shared/components/rich-text-editor/rich-text-editor';
import { Observable, of, timer, forkJoin } from 'rxjs';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { BoardMember } from '../../../../../models/editorial-board.model';
import { catchError, finalize, debounceTime, distinctUntilChanged, first, map, switchMap, take } from 'rxjs/operators';
import { ConfirmationModal } from '../../../../../shared/components/confirmation-modal/confirmation-modal';
import { ErrorModal } from '../../../../../shared/components/feedback-modal/error-modal';
import { CoverImagSelectorComponent } from '../../../media-library/components/cover-image-selector/cover-image-selector';
import { Media } from '../../../../../models/media.model';
import { EditorialBoardService } from '../../../../../core/services/editorial-board.service';
import { SidebarService } from '../../../../../core/services/sidebar.service';
import { SocketService } from '../../../../../core/services/socket.service';
import { GlobalSettingsService } from '../../../../../core/services/global-settings.service';

import {
  cleanTag, findArticleTags, isValidNewTag, MAX_TAG_LENGTH, sameArticleTag, suggestArticleTags, tagKey,
} from './article-tag-suggestions';

interface CreateArticleForm {
  title: string;
  category: string;
  content: string;
  status: ArticleStatus;
  featured: boolean;
}

type CreditField = 'author' | 'photoby' | 'graphicby' | 'illusrationby';

type SelectedCredit = {
  staffId: string | null;
  name: string;
};

@Component({
  selector: 'app-create-article',
  standalone: true,
  imports: [PageLoaderComponent, CommonModule, ReactiveFormsModule, RichTextEditorComponent, ConfirmationModal, CoverImagSelectorComponent, ErrorModal, EditorialSuggestions],
  templateUrl: './create-article.html',
  styleUrl: './create-article.scss'
})
export class CreateArticleComponent implements OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private fb = inject(NonNullableFormBuilder);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private articleService = inject(ArticleService);
  private elementRef = inject(ElementRef);
  private editorialBoardService = inject(EditorialBoardService);
  private socketService = inject(SocketService);
  private sidebarService = inject(SidebarService);
  private globalSettingsService = inject(GlobalSettingsService);
  readonly globalSettings = this.globalSettingsService.settings;

  readonly editingId = signal<string | null>(null);
  readonly initialLoading = signal(false);
  readonly isEditMode = computed(() => this.editingId() !== null);
  readonly originalArticle = signal<Article | null>(null);
  readonly publishedSource = computed(() => {
    const article = this.originalArticle();
    return article && article.id === this.editingId() && article.status === 'Published' ? article : null;
  });
  readonly canSuggestExcerpt = computed(() => !!this.publishedSource());
  private applyingHeadline = false;

  applyEditorialSuggestion(field: 'title' | 'seoDescription', text: string): void {
    if (!this.publishedSource()) return;
    const control = this.form.controls[field];
    this.applyingHeadline = field === 'title';
    try {
      control.setValue(text);
      control.markAsDirty();
    } finally {
      this.applyingHeadline = false;
    }
  }
  readonly suggestingExcerpt = signal(false);
  readonly excerptSuggestionError = signal('');
  private readonly excerptResult = signal<{ article: Article; excerpt: string } | null>(null);
  readonly excerptSuggestion = computed(() => {
    const result = this.excerptResult();
    return this.canSuggestExcerpt() && result?.article === this.originalArticle() ? result.excerpt : '';
  });

  readonly classifying = signal(false);
  readonly classificationError = signal('');
  readonly classification = signal<{ article: Article; category?: ArticleCategory; tags: string[] } | null>(null);

  suggestClassification(): void {
    const article = this.publishedSource();
    if (!article || this.classifying() || this.isSubmitting()) return;
    this.classifying.set(true);
    this.classification.set(null);
    this.classificationError.set('');
    this.articleService.suggestClassification(article.id).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.classifying.set(false)),
    ).subscribe({
      next: result => {
        if (this.publishedSource() !== article) return;
        const category = this.categories.find(value => value === result.category);
        const tags: string[] = [];
        for (const raw of result.tags) {
          const tag = cleanTag(raw);
          if (isValidNewTag(tag) && !tags.some(value => sameArticleTag(value, tag))) tags.push(tag);
          if (tags.length === 5) break;
        }
        this.classification.set({ article, category, tags });
      },
      error: () => {
        if (this.publishedSource() === article) {
          this.classificationError.set('Suggestions unavailable. You can still choose a category and tags manually.');
        }
      },
    });
  }

  applyCategory(category: ArticleCategory): void {
    const control = this.form.controls.category;
    control.setValue(category);
    control.markAsDirty();
  }

  remainingClassificationTags(tags: string[]): string[] {
    const selected = this.form.controls.tags.value;
    return tags.filter(tag => !selected.some(value => sameArticleTag(value, tag)));
  }

  suggestExcerpt(): void {
    const article = this.originalArticle();
    if (!article || !this.canSuggestExcerpt() || this.suggestingExcerpt()) return;

    this.suggestingExcerpt.set(true);
    this.excerptResult.set(null);
    this.excerptSuggestionError.set('');
    this.articleService.suggestExcerpt(article.id).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.suggestingExcerpt.set(false)),
    ).subscribe({
      next: ({ excerpt }) => this.excerptResult.set({ article, excerpt }),
      error: () => {
        if (this.originalArticle() === article) {
          this.excerptSuggestionError.set('Suggestion unavailable. You can still write or edit the excerpt.');
        }
      },
    });
  }

  applyExcerptSuggestion(): void {
    const excerpt = this.excerptSuggestion();
    if (!excerpt) return;

    const control = this.form.controls.excerpt;
    control.setValue(excerpt);
    control.markAsDirty();
    this.dismissExcerptSuggestion();
  }

  dismissExcerptSuggestion(): void {
    this.excerptResult.set(null);
  }

  //EB Data
  private allMembers: BoardMember[] = [];

  private removeEditorialBoardUpdatedListener:
    (() => void) | null = null;

  //Credits Shared Signals
  readonly creditSuggestions = signal<BoardMember[]>([]);
  readonly activeCreditField = signal<CreditField | null>(null);
  readonly highlightedIndex  = signal<number>(-1);
  readonly photoCreditError = signal('');
  readonly creditInput = signal<Record<CreditField, string>>({
    author: '',
    photoby: '',
    graphicby: '',
    illusrationby: '',
  });

  // Sidebar Signals
  readonly isSidebarOpen = toSignal(
    this.sidebarService.sidebarOpen$,
    {
      initialValue: this.sidebarService.value,
    }
  );

  // Form Signals
  readonly selectedCredits = signal<
    Record<CreditField, SelectedCredit[]>
  >({
    author: [],
    photoby: [],
    graphicby: [],
    illusrationby: [],
  });

  readonly saveButtonLabel = computed(() => {
    const isEdit = this.isEditMode();
    const isPublished =
      this.articleStatus() === 'Published';

    if (isEdit) {
      return isPublished
        ? 'Update & Publish'
        : 'Update Draft';
    }

    return isPublished
      ? 'Publish Article'
      : 'Save Draft';
  });

  readonly submittingLabel = computed(() => {
    if (this.isEditMode()) {
      return this.articleStatus() === 'Published'
        ? 'Updating & Publishing...'
        : 'Updating Draft...';
    }

    return this.articleStatus() === 'Published'
      ? 'Publishing...'
      : 'Saving Draft...';
  });



  //Autosave Signals
  readonly lastSavedAt = signal<Date | null>(null);
  readonly isRestoredDraft = signal(false);

  private autosaveKey = 'create-article-draft';

  readonly isSubmitting = signal(false);

  readonly slugManuallyEdited = signal(false);

  readonly suggestedTags = signal<string[]>([]);
  readonly tagQuery = signal('');
  readonly tagError = signal('');
  readonly catalogStatus = signal<'loading' | 'ready' | 'unavailable'>('loading');
  private readonly tagCatalog = signal<string[]>([]);
  readonly MAX_SELECTED = 3;
  readonly MAX_TAG_LENGTH = MAX_TAG_LENGTH;

  //Article Catergory Options
  readonly categories: ArticleCategory[] = [
  'News',
  'Feature',
  'Editorial',
  'Sports',
  'Column',
  'DevCom',
  'Literary'
];

  //Image State
  readonly selectedImageMedia = signal<Media | null>(null);
  readonly publishingPolicyBlocked = computed(() => {
    const policy = this.globalSettings()?.publishingMedia;
    if (!policy || this.form.controls.status.value !== 'Published') return false;
    return (
      !policy.allowDirectPublishing ||
      (policy.requireFeaturedImage && !this.selectedImageMedia())
    );
  });

  //Confirm Modal
  readonly showConfirmModal = signal(false);

  readonly confirmTitle = signal('');
  readonly confirmMessage = signal('');
  readonly confirmButtonText = signal('');

  private slugUniqueValidator: AsyncValidatorFn = (control): Observable<ValidationErrors | null> => {
    const slug = String(control.value ?? '').trim();
    if (!slug) return of(null);

    return timer(250).pipe(
      switchMap(() => this.articleService.isSlugTaken(slug, this.editingId() ?? undefined)),
      map((taken) => (taken ? { slugTaken: true } : null)),
      catchError(() => of(null)),
      first()
    );
  };



  // Error Modal Signals
  readonly showErrorModal = signal(false);
  readonly errorTitle = signal('Unable to Save Article');
  readonly errorMessage = signal(
    'The article could not be saved. Please try again.'
  );

  readonly form = this.fb.group({
    title: ['', Validators.required],
    slug: ['', [Validators.required], [this.slugUniqueValidator]],
    excerpt: ['', Validators.required],
    seoDescription: ['', Validators.maxLength(300)],
    language: ['mul' as 'en' | 'fil' | 'mul', Validators.required],
    content: ['', Validators.required],
    image: [''],

    author: ['', Validators.required],
    photoby: ['', Validators.maxLength(2000)],
    graphicby: [''],
    illusrationby: [''],

    category: [null as unknown as ArticleCategory, Validators.required],
    tags: [[] as string[]],

    status: ['Draft' as ArticleStatus],
    featured: [false]
  });

  private readonly selectedTags = toSignal(this.form.controls.tags.valueChanges, { initialValue: [] as string[] });
  readonly matchingTags = computed(() => {
    const matches: string[] = [];
    for (const tag of findArticleTags(this.tagCatalog(), this.tagQuery())) {
      if (!this.selectedTags().some(selected => sameArticleTag(selected, tag)) &&
          !matches.some(match => sameArticleTag(match, tag))) matches.push(tag);
      if (matches.length === 6) break;
    }
    return matches;
  });
  readonly customTag = computed(() => {
    const tag = cleanTag(this.tagQuery());
    return isValidNewTag(tag) &&
      !this.selectedTags().some(selected => sameArticleTag(selected, tag)) &&
      !this.tagCatalog().some(existing => sameArticleTag(existing, tag)) ? tag : '';
  });
  readonly tagQueryError = computed(() => {
    const query = cleanTag(this.tagQuery());
    if (!query || this.matchingTags().length || isValidNewTag(query)) return '';
    return 'Use letters or numbers and enter one tag at a time, without commas.';
  });

  readonly statuses: ArticleStatus[] = [
    'Draft',
    'Published'
  ];

private readonly handleEditorialBoardUpdated = (): void => {
  console.log(
    '📡 Active editorial board changed — refreshing article credit options'
  );

  this.refreshActiveBoardMembers();
};

  ngOnDestroy(): void {
    this.removeEditorialBoardUpdatedListener?.();
    this.removeEditorialBoardUpdatedListener = null;
  }

  // Auto-generate slug from title
  constructor() {
  this.setupSlugAutoGeneration();
  this.setupTagSuggestions();
  this.articleService.getTags().pipe(takeUntilDestroyed()).subscribe({
    next: tags => {
      const unique = new Map<string, string>();
      for (const tag of tags) {
        if (typeof tag !== 'string' || !tagKey(tag) || tag.length > MAX_TAG_LENGTH) continue;
        if (!unique.has(tagKey(tag))) unique.set(tagKey(tag), tag);
      }
      this.tagCatalog.set([...unique.values()]);
      this.catalogStatus.set('ready');
      this.refreshSuggestedTags();
    },
    error: () => this.catalogStatus.set('unavailable'),
  });
  this.initializeArticleMode();
  this.socketService.onEditorialBoardUpdated(this.handleEditorialBoardUpdated);

  if (!this.isEditMode()) {
    this.restoreDraft();
  }

  this.setupAutosave();
}

  private extractUniqueBoardMembers(
    board: {
      sections: {
        members: BoardMember[];
      }[];
    }
  ): BoardMember[] {
    const uniqueMembers =
      new Map<string, BoardMember>();

    for (const section of board.sections) {
      for (const member of section.members) {
        if (!member.staffId) {
          continue;
        }

        uniqueMembers.set(
          member.staffId,
          member
        );
      }
    }

    return [
      ...uniqueMembers.values(),
    ];
  }

  private initializeArticleMode(): void {
    const slugParam =
      this.route.snapshot.paramMap.get(
        'slug'
      );

    const slug =
      String(slugParam ?? '').trim();

    if (!slug) {
      this.initializeCreateMode();
      return;
    }

    this.initializeEditMode(slug);
  }

  private initializeCreateMode(): void {
    this.editorialBoardService
      .loadAdminActiveBoard()
      .subscribe({
        error: err => {
          console.error(
            'Failed to load active editorial board members:',
            err
          );
        },
      });

    this.subscribeToBoardMembers();
  }

  private initializeEditMode(
    slug: string
  ): void {
    this.initialLoading.set(true);
    const article$ =
      this.articleService
        .getEditorBySlug(slug)
        .pipe(take(1));

    const board$ =
      this.editorialBoardService
        .loadAdminActiveBoard()
        .pipe(
          switchMap(() =>
            this.editorialBoardService
              .board$
              .pipe(take(1))
          )
        );

    forkJoin({
      article: article$,
      board: board$,
    }).pipe(finalize(() => this.initialLoading.set(false))).subscribe({
      next: ({
        article,
        board,
      }) => {
        this.allMembers =
          this.extractUniqueBoardMembers(
            board
          );

        this.originalArticle.set(
          article
        );

        this.editingId.set(
          article.id
        );

        this.autosaveKey =
          `edit-article-draft-${article.id}`;

        this.loadArticleForEdit(
          article
        );

        this.hydrateSelectedCreditsFromArticle(
          article
        );

        this.subscribeToBoardMembers();
      },

      error: err => {
        console.error(
          'Failed to initialize article editor:',
          err
        );

        this.router.navigate([
          '/admin/all-articles',
        ]);
      },
    });
  }

  private boardMembersSubscribed = false;

  private subscribeToBoardMembers(): void {
    if (this.boardMembersSubscribed) {
      return;
    }

    this.boardMembersSubscribed = true;

    this.editorialBoardService
      .board$
      .subscribe(board => {
        this.allMembers =
          this.extractUniqueBoardMembers(
            board
          );

        const activeField =
          this.activeCreditField();

        if (activeField) {
          this.updateCreditSuggestions(
            activeField,
            this.creditInput()[
              activeField
            ]
          );
        }
      });
  }

  private hydrateSelectedCreditsFromArticle(
    article: Article
  ): void {
    const credits =
      article.credits ?? [];

    const next:
      Record<
        CreditField,
        SelectedCredit[]
      > = {
        author: [],
        photoby: [],
        graphicby: [],
        illusrationby: [],
      };

    for (const credit of credits) {
      const selected: SelectedCredit = {
        staffId: credit.staffId,
        name: credit.creditedName,
      };

      switch (credit.creditType) {
        case 'author':
          next.author.push(selected);
          break;

        case 'photo':
          next.photoby.push(selected);
          break;

        case 'graphic':
          next.graphicby.push(selected);
          break;

        case 'illustration':
          next.illusrationby.push(
            selected
          );
          break;
      }
    }

    // Preserve legacy free text as one credit; commas may belong to a name.
    if (!next.photoby.length && article.photoby?.trim()) {
      next.photoby.push({ staffId: null, name: article.photoby.trim() });
    }
    this.selectedCredits.set(next);

    this.syncCreditsFieldToForm(
      'author'
    );

    this.syncCreditsFieldToForm(
      'photoby'
    );

    this.syncCreditsFieldToForm(
      'graphicby'
    );

    this.syncCreditsFieldToForm(
      'illusrationby'
    );
  }

private loadArticleForEdit(article: Article): void {

  // In edit mode, keep the current slug unless user intentionally edits it.
  this.slugManuallyEdited.set(true);

  this.form.patchValue({
    title: article.title,
    slug: article.slug,
    excerpt: article.excerpt,
    seoDescription: article.seoDescription ?? '',
    language: article.language ?? 'mul',
    content: article.content,
    image: article.image,

    author: article.author,
    photoby: article.photoby,
    graphicby: article.graphicby,
    illusrationby: article.illusrationby,

    category: article.category,
    tags: article.tags ?? [],

    status: article.status,
    featured: article.featured
  }, { emitEvent: false });

  this.form.controls.tags.setValue(article.tags ?? [], { onlySelf: true });
  this.resetTagPicker();
  this.refreshSuggestedTags();

  // Hydrate multi-select UI state from stored comma-separated values.
  this.creditInput.set({ author: '', photoby: '', graphicby: '', illusrationby: '' });
  this.selectedCredits.set({ author: [], photoby: [], graphicby: [], illusrationby: [] });

  this.selectedImageMedia.set(this.buildMediaFromUrl(article.image));
}

private setupSlugAutoGeneration(): void {

    const titleControl = this.form.controls.title;
    const slugControl = this.form.controls.slug;

    titleControl.valueChanges.subscribe(title => {

      // If slug manually edited → stop auto update
      if (this.applyingHeadline || this.slugManuallyEdited()) return;

      const generated = this.generateSlug(title);
      slugControl.setValue(generated, { emitEvent: false });
    });

  }

private setupTagSuggestions(): void {
  this.form.valueChanges.pipe(
    map(() => {
      const { title, excerpt, content } = this.form.getRawValue();
      return { title, excerpt, content };
    }),
    distinctUntilChanged((previous, next) =>
      previous.title === next.title && previous.excerpt === next.excerpt && previous.content === next.content),
    debounceTime(300),
    takeUntilDestroyed()
  ).subscribe(() => this.refreshSuggestedTags());
}

private refreshSuggestedTags(): void {
  const { title, excerpt, content, tags } = this.form.getRawValue();
  const template = this.document.createElement('template');
  template.innerHTML = content;
  const paragraphs = Array.from(template.content.querySelectorAll('p'));
  const lead = paragraphs.find(paragraph => paragraph.textContent?.trim())?.textContent ??
    template.content.textContent ?? '';
  this.suggestedTags.set(suggestArticleTags(title, excerpt, lead.slice(0, 600), this.tagCatalog(), tags));
}

    private generateSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')     // remove special chars
    .replace(/\s+/g, '-')             // spaces → dash
    .replace(/-+/g, '-');             // collapse dashes
}

onSlugInput(): void {
  const slugValue =  this.form.controls.slug.value;
  const expected = this.generateSlug(this.form.controls.title.value ?? '');

  // If slug matches the auto-generated value, keep it in "auto" mode.
  if (slugValue === expected) {
    this.slugManuallyEdited.set(false);
    return;
  }

  if (!slugValue) {
    this.slugManuallyEdited.set(false);
    return;
  }

  this.slugManuallyEdited.set(true);
}

onTagQuery(event: Event): void {
  this.tagQuery.set((event.target as HTMLInputElement).value);
  this.tagError.set('');
}

onTagSearchKeydown(event: KeyboardEvent, options: HTMLElement): void {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    const matches = this.matchingTags();
    const query = tagKey(this.tagQuery());
    const exact = matches.find(match => sameArticleTag(match, this.tagQuery()));
    const uniquePrefix = matches.length === 1 && tagKey(matches[0]).startsWith(query);
    const tag = exact ?? (uniquePrefix ? matches[0] : matches.length === 0 ? this.customTag() : '');
    if (tag) this.addTag(tag);
    else options.querySelector('button')?.focus();
  } else if (event.key === 'ArrowDown') {
    const first = options.querySelector('button');
    if (first) {
      event.preventDefault();
      first.focus();
    }
  } else if (event.key === 'Escape' && this.tagQuery()) {
    event.preventDefault();
    this.resetTagPicker();
  }
}

addTag(tag: string): void {
  const current = this.form.controls.tags.value;
  const key = tagKey(tag);
  const existing = this.tagCatalog().find(candidate => tagKey(candidate) === key) ??
    this.tagCatalog().find(candidate => sameArticleTag(candidate, tag));
  const cleaned = existing ?? cleanTag(tag);
  if ((!existing && !isValidNewTag(cleaned)) || current.length >= this.MAX_SELECTED ||
      current.some(selected => sameArticleTag(selected, tag))) return;

  this.form.controls.tags.setValue([...current, cleaned]);
  this.resetTagPicker();
  this.refreshSuggestedTags();
}

removeTag(tag: string): void {
  const current = this.form.controls.tags.value;
  const index = current.indexOf(tag);
  if (index < 0) return;
  this.form.controls.tags.setValue(current.filter((_, position) => position !== index));
  this.tagError.set('');
  this.refreshSuggestedTags();
}

private resetTagPicker(): void {
  this.tagQuery.set('');
  this.tagError.set('');
}

private validateTags(): boolean {
  const tags = this.form.controls.tags.value;
  if (!tags.some(tag => tagKey(tag))) {
    this.tagError.set('Choose at least one tag.');
    return false;
  }
  return true;
}

onCoverMediaChange(media: Media | null): void {
  this.selectedImageMedia.set(media);
  this.form.controls.image.setValue(media?.fileUrl || media?.filePath || '');
}

private hydrateSelectedCreditsFromForm(): void {
  const current = this.selectedCredits();
  const next: Record<CreditField, SelectedCredit[]> = {
    author: [...current.author],
    photoby: [...current.photoby],
    graphicby: [...current.graphicby],
    illusrationby: [...current.illusrationby],
  };
  const fields: CreditField[] = [
    'author',
    'photoby',
    'graphicby',
    'illusrationby',
  ];
  for (const field of fields) {
    if (next[field].length > 0) {
      continue;
    }
    const raw = String(
      this.form.controls[field].value ?? ''
    ).trim();

    if (!raw) {
      continue;
    }
    if (field === 'photoby') {
      const member = this.allMembers.find(candidate => candidate.name.trim().toLowerCase() === raw.toLowerCase());
      next.photoby = [{ staffId: member?.staffId ?? null, name: raw }];
      continue;
    }
    const names = raw
      .split(',')
      .map(name => name.trim())
      .filter(Boolean);
    next[field] = names
      .map((name): SelectedCredit | null => {
        const member = this.allMembers.find(
          candidate =>
            candidate.name.trim().toLowerCase() ===
            name.toLowerCase()
        );
        if (!member?.staffId) {
          return null;
        }
        return {
          staffId: member.staffId,
          name: member.name,
        };
      })
      .filter(
        (credit): credit is SelectedCredit =>
          credit !== null
      );
  }
  this.selectedCredits.set(next);
}

private syncCreditsFieldToForm(
  field: CreditField
): void {
  const names = this.selectedCredits()[field]
    .map(credit => credit.name);
  this.form.controls[field].setValue(
    names.join(', ')
  );
}

private addCredit(
  field: CreditField,
  member: BoardMember
): void {
  const staffId = member.staffId;
  const name = member.name.trim();
  if (!staffId || !name) {
    return;
  }
  const current = this.selectedCredits();
  const existing = current[field];
  if (
    existing.some(
      credit => credit.staffId === staffId ||
        (field === 'photoby' && credit.name.toLowerCase() === name.toLowerCase())
    )
  ) {
    return;
  }
  this.selectedCredits.set({
    ...current,
    [field]: [
      ...existing,
      {
        staffId,
        name,
      },
    ],
  });
  this.syncCreditsFieldToForm(field);
}

removeCredit(
  field: CreditField,
  staffId: string | null,
  name?: string
): void {
  const current = this.selectedCredits();
  const nextList = current[field].filter(
    credit => staffId === null ? credit.name !== name : credit.staffId !== staffId
  );
  this.selectedCredits.set({
    ...current,
    [field]: nextList,
  });
  this.syncCreditsFieldToForm(field);
  if (field === 'photoby') this.photoCreditError.set('');
}

addExternalPhotoCredit(): void {
  const name = this.creditInput().photoby.trim();
  if (!name) return;
  const current = this.selectedCredits();
  if (current.photoby.some(credit => credit.name.toLowerCase() === name.toLowerCase())) {
    this.creditInput.set({ ...this.creditInput(), photoby: '' });
    this.closeCreditSuggestions();
    return;
  }
  const externalCount = current.photoby.filter(credit => credit.staffId === null).length;
  const totalLength = [...current.photoby.map(credit => credit.name), name].join(', ').length;
  if (externalCount >= 20 || totalLength > 2000) {
    this.photoCreditError.set('Use at most 20 external credits and 2,000 characters in total.');
    return;
  }
  this.selectedCredits.set({ ...current, photoby: [...current.photoby, { staffId: null, name }] });
  this.photoCreditError.set('');
  this.creditInput.set({ ...this.creditInput(), photoby: '' });
  this.syncCreditsFieldToForm('photoby');
  this.closeCreditSuggestions();
}

onCreditFocus(field: CreditField): void {
  this.activeCreditField.set(field);
  this.highlightedIndex.set(0);
  this.updateCreditSuggestions(field, this.creditInput()[field]);
}

onCreditInput(field: CreditField, event: Event): void {
  const input = event.target as HTMLInputElement;
  const value = input.value ?? '';
  if (field === 'photoby') this.photoCreditError.set('');
  this.creditInput.set({ ...this.creditInput(), [field]: value });
  this.activeCreditField.set(field);
  this.highlightedIndex.set(0);
  this.updateCreditSuggestions(field, value);
}

isCreditStillActive(
  credit: SelectedCredit
): boolean {
  return this.allMembers.some(
    member => member.staffId === credit.staffId
  );
}

private updateCreditSuggestions(
  field: CreditField,
  raw: string
): void {
  const search = raw.trim().toLowerCase();
  const selectedIds = new Set(
    this.selectedCredits()[field].map(
      credit => credit.staffId
    )
  );
  const availableMembers =
    this.allMembers.filter(
      member =>
        !!member.staffId &&
        !selectedIds.has(member.staffId)
    );
  const filtered =
    !search || search.length < 2
      ? availableMembers
      : availableMembers.filter(member =>
          member.name
            .toLowerCase()
            .includes(search)
        );
  this.creditSuggestions.set(filtered);
  this.highlightedIndex.set(
    field === 'photoby' && search ? -1 : filtered.length ? 0 : -1
  );
}

private commitTypedCredit(
  field: CreditField
): void {
  const typed =
    this.creditInput()[field]
      .trim()
      .toLowerCase();
  if (!typed) return;
  const exactMatch = this.allMembers.find(
    member =>
      member.name.trim().toLowerCase() === typed
  );
  if (!exactMatch) {
    if (field === 'photoby') this.addExternalPhotoCredit();
    return;
  }
  this.addCredit(field, exactMatch);
  this.creditInput.set({
    ...this.creditInput(),
    [field]: '',
  });
}

private commitAllTypedCredits(): void {
  const fields: CreditField[] = ['author', 'photoby', 'graphicby', 'illusrationby'];
  for (const field of fields) this.commitTypedCredit(field);
}

selectCredit(member: BoardMember): void {
  const field = this.activeCreditField();
  if (!field) return;

  this.addCredit(field, member);
  this.creditInput.set({ ...this.creditInput(), [field]: '' });

  this.creditSuggestions.set([]);
  this.activeCreditField.set(null);
  this.highlightedIndex.set(-1);
}

private getSelectedCreditIds(
  field: CreditField
): string[] {
  return this.selectedCredits()[field]
    .map(credit => credit.staffId)
    .filter((id): id is string => id !== null);
}

//autosave methods
private setupAutosave(): void {

  this.form.valueChanges
    .pipe(
      debounceTime(1500),
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b))
    )
    .subscribe(value => {

      localStorage.setItem(
        this.autosaveKey,
        JSON.stringify({ ...value, selectedCredits: this.selectedCredits() })
      );

      this.lastSavedAt.set(new Date());

    });

}

private restoreDraft(): void {

  const saved = localStorage.getItem(this.autosaveKey);

  if (!saved) return;

  const parsed = JSON.parse(saved);

  const tags = Array.isArray(parsed.tags) ? parsed.tags.filter((tag: unknown) => typeof tag === 'string') : [];
  this.form.patchValue({ ...parsed, tags });
  const storedCredits = parsed.selectedCredits;
  if (storedCredits && typeof storedCredits === 'object') {
    const restored = { ...this.selectedCredits() };
    for (const field of ['author', 'photoby', 'graphicby', 'illusrationby'] as CreditField[]) {
      if (Array.isArray(storedCredits[field])) {
        restored[field] = storedCredits[field].filter((credit: SelectedCredit) =>
          credit && typeof credit.name === 'string' &&
          (typeof credit.staffId === 'string' || (field === 'photoby' && credit.staffId === null))
        );
      }
    }
    this.selectedCredits.set(restored);
    // Explicit stored empty arrays represent removals, even if an older
    // draft also contains a stale display string.
    for (const field of ['author', 'photoby', 'graphicby', 'illusrationby'] as CreditField[]) {
      if (Array.isArray(storedCredits[field])) this.syncCreditsFieldToForm(field);
    }
  }
  this.refreshSuggestedTags();
  this.hydrateSelectedCreditsFromForm();
  this.selectedImageMedia.set(this.buildMediaFromUrl(this.form.controls.image.value));

  this.isRestoredDraft.set(true);
  this.lastSavedAt.set(new Date());

}

private executeSave(): void {
  if (!this.validateTags()) return;
  this.commitAllTypedCredits();
  if (this.photoCreditError()) return;
  this.form.updateValueAndValidity();

  const authorIds =
    this.getSelectedCreditIds('author');

  if (
    this.form.invalid ||
    authorIds.length === 0 ||
    this.isSubmitting()
  ) {
    if (authorIds.length === 0) {
      this.form.controls.author.markAsTouched();
    }

    return;
  }

  const raw = this.form.getRawValue();

  const dto: CreateArticleDto = {
    ...raw,

    authorIds,

    photoByIds:
      this.getSelectedCreditIds('photoby'),

    externalPhotoCredits: this.selectedCredits().photoby
      .filter(credit => credit.staffId === null)
      .map(credit => credit.name),

    graphicByIds:
      this.getSelectedCreditIds('graphicby'),

    illustrationByIds:
      this.getSelectedCreditIds(
        'illusrationby'
      ),
  };

  this.isSubmitting.set(true);

  const id = this.editingId();

  if (id !== null) {
    const existing = this.originalArticle();

    if (!existing) {
      this.isSubmitting.set(false);
      return;
    }

    this.articleService
      .updateArticle(id, dto, existing.revision)
      .subscribe({
        next: updated => {
          this.originalArticle.set(updated);
          localStorage.removeItem(
            this.autosaveKey
          );
          this.isSubmitting.set(false);

          this.router.navigate([
            '/admin/all-articles',
          ]);
        },

        error: err => {
          this.handleArticleSaveError(
            err,
            'update'
          );
        },
      });

    return;
  }

  this.articleService
    .createArticle(dto)
    .subscribe({
      next: () => {
        localStorage.removeItem(
          this.autosaveKey
        );

        this.isSubmitting.set(false);

        this.router.navigate([
          '/admin/all-articles',
        ]);
      },

      error: err => {
        this.handleArticleSaveError(
          err,
          'create'
        );
      },
    });
}

private handleArticleSaveError(
  err: any,
  action: 'create' | 'update'
): void {
  console.error(
    `Failed to ${action} article`,
    err
  );

  this.isSubmitting.set(false);

  const backendMessage =
    err?.error?.error;

  const validationDetails =
    err?.error?.details;

  this.errorTitle.set(
    action === 'create'
      ? 'Unable to Create Article'
      : 'Unable to Update Article'
  );

  if (
    backendMessage ===
    'Only members of the active editorial board can be credited.'
  ) {
    this.errorMessage.set(
      'Only members of the active editorial board can be credited. Please remove or replace any inactive contributors before saving the article.'
    );
  } else if (
    Array.isArray(validationDetails) &&
    validationDetails.length > 0
  ) {
    this.errorMessage.set(
      validationDetails
        .map(
          (detail: any) =>
            `${detail.field}: ${detail.message}`
        )
        .join('\n')
    );
  } else {
    this.errorMessage.set(
      backendMessage ??
      `Failed to ${action} the article. Please try again.`
    );
  }

  this.showErrorModal.set(true);
}

closeErrorModal(): void {
  this.showErrorModal.set(false);
}

//submit
submit(): void {
  if (!this.validateTags()) return;

  this.commitAllTypedCredits();
  this.form.updateValueAndValidity();


  if (
    this.form.invalid ||
    this.isSubmitting()
  ) {
    return;
  }

  const isEdit = this.editingId() !== null;
  const status = this.form.controls.status.value;

  this.confirmTitle.set(
    isEdit ? 'Update Article?' : 'Create Article?'
  );

  this.confirmMessage.set(
    status === 'Published'
      ? 'This article will be publicly visible immediately.'
      : 'Save this article?'
  );

  this.confirmButtonText.set(
    isEdit ? 'Update' : 'Create'
  );

  this.showConfirmModal.set(true);
}


onConfirmSave( ): void {
  this.showConfirmModal.set(false);
  this.executeSave();
}

onCancelSave(): void {
  this.showConfirmModal.set(false);
}

cancel(): void {
  const id = this.editingId();
  this.router.navigate(['/admin/all-articles']);


  // Always clear any autosaved draft for the current mode.
  localStorage.removeItem(this.autosaveKey);
  this.isRestoredDraft.set(false);
  this.lastSavedAt.set(null);

  if (id !== null) {
    // Edit mode: reload original article values (true "refresh").
    this.resetTagPicker();
    this.suggestedTags.set([]);

    this.creditSuggestions.set([]);
    this.activeCreditField.set(null);
    this.highlightedIndex.set(-1);

    const original = this.originalArticle();
    if (original) {
      this.loadArticleForEdit(original);
      return;
    }

    const slug = this.route.snapshot.paramMap.get('slug');
    if (slug) {
      this.articleService.getEditorBySlug(slug).subscribe({
        next: (article) => {
          this.originalArticle.set(article);
          this.loadArticleForEdit(article);
        },
        error: () => this.router.navigate(['/admin/all-articles']),
      });
      return;
    }
    return;
  }

  // Create mode: clear to a blank form.
  this.clearFormState();
}

private clearFormState(): void {

  localStorage.removeItem(this.autosaveKey);

  this.slugManuallyEdited.set(false);
  this.resetTagPicker();
  this.suggestedTags.set([]);
  this.creditInput.set({ author: '', photoby: '', graphicby: '', illusrationby: '' });
  this.selectedCredits.set({ author: [], photoby: [], graphicby: [], illusrationby: [] });
  this.photoCreditError.set('');

  this.creditSuggestions.set([]);
  this.activeCreditField.set(null);
  this.highlightedIndex.set(-1);

  this.selectedImageMedia.set(null);

  this.isRestoredDraft.set(false);
  this.lastSavedAt.set(null);

  this.editingId.set(null);
  this.autosaveKey = 'create-article-draft';

  this.form.reset({
    title: '',
    slug: '',
    excerpt: '',
    seoDescription: '',
    language: 'mul',
    content: '',
    image: '',

    author: '',
    photoby: '',
    graphicby: '',
    illusrationby: '',

    category: null as unknown as ArticleCategory,
    tags: [],

    status: 'Draft' as ArticleStatus,
    featured: false
  }, { emitEvent: false });
  this.form.controls.tags.setValue([], { onlySelf: true });
}

private buildMediaFromUrl(url: string | null | undefined): Media | null {
  const imageUrl = String(url ?? '').trim();
  if (!imageUrl) return null;

  const fileName = imageUrl.split('/').pop() || 'cover-image';
  const fallbackType = fileName.includes('.') ? fileName.split('.').pop() : 'image';

  return {
    id: `cover-${imageUrl}`,
    fileName,
    filePath: imageUrl,
    fileUrl: imageUrl,
    fileType: 'image',
    mimeType: `image/${fallbackType}`,
    size: 0,
    createdAt: new Date().toISOString(),
  };
}

//Keyboard navigation for credit suggestions
handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && this.activeCreditField() === 'photoby' &&
      this.creditInput().photoby.trim() && this.highlightedIndex() < 0) {
    event.preventDefault();
    this.commitTypedCredit('photoby');
    this.closeCreditSuggestions();
    return;
  }

  const suggestions = this.creditSuggestions();

  if (!suggestions.length) return;

  switch (event.key) {

    case 'ArrowDown':
      event.preventDefault();
      this.highlightedIndex.update(i =>
        i < suggestions.length - 1 ? i + 1 : 0
      );
      break;

    case 'ArrowUp':
      event.preventDefault();
      this.highlightedIndex.update(i =>
        i > 0 ? i - 1 : suggestions.length - 1
      );
      break;

    case 'Enter':
      event.preventDefault();
      const index = this.highlightedIndex();
      if (index >= 0) {
        this.selectCredit(suggestions[index]);
      }
      break;

    case 'Escape':
      event.preventDefault();
      this.closeCreditSuggestions();
      break;
  }

}

  private refreshActiveBoardMembers(): void {
    this.editorialBoardService
      .loadAdminActiveBoard()
      .subscribe({
        error: err => {
          console.error(
            'Failed to refresh active editorial board members:',
            err
          );
        },
      });
  }

readonly articleStatus = toSignal(
  this.form.controls.status.valueChanges,
  {
    initialValue: this.form.controls.status.value,
  }
);

private closeCreditSuggestions(): void {
  this.creditSuggestions.set([]);
  this.activeCreditField.set(null);
  this.highlightedIndex.set(-1);
}

@HostListener('document:click', ['$event'])
handleOutsideClick(event: MouseEvent): void {
  if (
    !this.elementRef.nativeElement.contains(
      event.target
    )
  ) {
    this.closeCreditSuggestions();
  }
}

@HostListener('window:resize')
onWindowResize(): void {
  this.closeCreditSuggestions();
}

}
