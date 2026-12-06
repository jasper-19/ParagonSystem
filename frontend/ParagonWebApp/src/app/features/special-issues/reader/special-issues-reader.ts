import { ErrorPage } from '../../../shared/components/error-page/error-page';
import { PageLoaderComponent } from '../../../shared/components/page-loader/page-loader';

import { CommonModule, isPlatformBrowser } from "@angular/common";
import {
  Component,
  inject,
  PLATFORM_ID,
  HostListener,
  OnInit,
  AfterViewInit,
  OnDestroy,
  ViewChild,
  ElementRef,
  ChangeDetectorRef,
  NgZone
} from "@angular/core";
import { ActivatedRoute, RouterModule } from "@angular/router";
import { SpecialIssue } from "../../../models/special-issue.model";
import { SpecialIssueService } from "../../../core/services/special-issue.service";
import type * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { SeoService } from '../../../core/services/seo.service';
import { Subscription } from "rxjs";
import { ownPageFlipAnimation } from "./page-flip-lifecycle";
import { PdfRenderQueue } from "./pdf-render-queue";

type PageText = Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>>;
type ReaderLayout = 'auto' | 'spread' | 'single';
type ReaderFit = 'whole' | 'width';

@Component({
  selector: 'app-special-issues-reader',
  standalone: true,
  imports: [ErrorPage, CommonModule, RouterModule, PageLoaderComponent],
  templateUrl: './special-issues-reader.html',
  styleUrl: './special-issues-reader.scss',
})
export class SpecialIssueReader implements OnInit, AfterViewInit, OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly seo = inject(SeoService);
  /**
   * Container for the PDF reader
   */
  @ViewChild('readerContainer')
  readerContainer!: ElementRef<HTMLDivElement>;

  @ViewChild('fullscreenContainer')
  fullscreenContainer!: ElementRef<HTMLDivElement>;
  isFullscreen = false;

  /**
   * Container for flipbook mode (PageFlip)
   */
  @ViewChild('flipbookContainer')
  flipbookContainer?: ElementRef<HTMLDivElement>;

  /**
   * The special issue being displayed
   */
  issue?: SpecialIssue;

  /**
   * PDF.js document proxy
   */
  pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
  currentPage = 1;
  totalPages = 0;
  textView = false;
  textPage = 1;
  pageText = '';
  pageTextLanguage: string | null = null;
  textLoading = false;
  textError = false;
  private textRequest = 0;
  private textReader?: ReadableStreamDefaultReader<PageText>;

  // Layout
  isSpreadMode = true;
  readerLayout: ReaderLayout = 'auto';
  private fitPreference: ReaderFit | null = null;
  private selectedPage: number | null = null;
  private pageExceedsStage = false;

  isLoading = false;
  zoom = 1;
  private stopBookAnimation?: () => void;
  private prefetchTimer?: ReturnType<typeof setTimeout>;
  private prefetchRequest = 0;
  private cornerPreviewMedia?: MediaQueryList;
  private reducedMotionMedia?: MediaQueryList;
  private pageCurlOverride: boolean | null = null;
  private viewReady = false;
  private resizeTimeout?: ReturnType<typeof setTimeout>;
  errorMessage = '';
  visualRenderError = '';
  errorStatus = 500;
  reloadPublication(): void { window.location.reload(); }
  private destroyed = false;
  private loadSubscription?: Subscription;
  private loadingTask?: pdfjsLib.PDFDocumentLoadingTask;
  private generation = 0;
  private preparingTurn = false;
  private pageDrag?: { pointerId: number; x: number; y: number; generation: number; page: number };
  private readonly ignoreNativeTouch = (event: TouchEvent): void => event.stopPropagation();
  private initialization = 0;
  private readonly renderQueue = new PdfRenderQueue(2);
  private pendingPages = new Map<number, Promise<void>>();
  private renderTasks = new Set<pdfjsLib.RenderTask>();

  // Flipbook engine (PageFlip / StPageFlip)
  flipbookAvailable = true;
  private pageFlip: any = null;
  private pageFlipPageWidth = 0;
  private pageFlipPageHeight = 0;
  private pageImageUrlCache = new Map<number, string>();

  constructor(
    private route: ActivatedRoute,
    private issueService: SpecialIssueService,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone
  ) {}


  /**
   * Initialize the component, load the PDF document
   */
  async ngOnInit(): Promise<void> {
    if (this.isBrowser) {
      try {
        const preference = window.localStorage.getItem('paragon-reader-page-curl');
        if (preference === 'on' || preference === 'off') this.pageCurlOverride = preference === 'on';
      } catch { /* The per-visit setting remains usable when storage is blocked. */ }
    }
    const slug = this.route.snapshot.paramMap.get('slug');
    if (!slug) { this.errorStatus = 404; this.errorMessage = 'Publication not found.'; return; }

    this.isLoading = true;
    this.loadSubscription = this.issueService
      .getIssueBySlug(slug)
      .subscribe({
        next: async (issue) => {
          try {
            if (this.destroyed) return;
            this.issue = issue;
            this.seo.setIssue(issue);
            if (!this.isBrowser) return;
            const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
            if (this.destroyed) return;
            if (!this.issue?.pdfUrl) throw new Error('PDF unavailable');

            // Set PDF.js worker
            pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/pdfjs/pdf.worker.min.mjs';

            // Load PDF document
            const loadingTask = this.loadingTask = pdfjsLib.getDocument({
              url: this.issue.pdfUrl,
              // PDF image codecs such as JBIG2 are loaded separately from the worker.
              wasmUrl: new URL('/assets/pdfjs/wasm/', window.location.origin).href,
              // PDF.js 5.7 requires disabling streaming for disableAutoFetch to work.
              // Range-capable stores fetch only needed chunks; others fall back to a full request.
              disableRange: false,
              disableStream: true,
              disableAutoFetch: true,
              rangeChunkSize: 256 * 1024,
              maxImageSize: 40_000_000,
              stopAtErrors: true,
            });
            const doc = await loadingTask.promise;
            if (this.destroyed) return;
            this.pdfDoc = doc;

            this.totalPages = this.pdfDoc.numPages;
            this.currentPage = 1;
            this.selectedPage = null;

            await this.tryInitialRender();
          } catch (err) {
            if (!this.destroyed) this.errorMessage = 'Unable to load this PDF. Please try again later.';
          } finally {
            if (!this.destroyed) { this.isLoading = false; this.cdr.markForCheck(); }
          }
        },
        error: (err) => {
          this.isLoading = false;
          this.errorStatus = err?.status ?? 500;
          this.seo.setUnavailable('/special-issues/' + slug, this.errorStatus);
          this.errorMessage = 'This publication could not be loaded.';
          this.cdr.markForCheck();
        },
      });
  }


  /**
   * Called after the view is initialized
   */
  ngAfterViewInit(): void {
    if (!this.isBrowser) return;
    // Keep PageFlip's window-level touch handlers out of stage gestures.
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) {
      this.readerContainer?.nativeElement.addEventListener(type, this.ignoreNativeTouch, { capture: true, passive: true });
    }
    this.cornerPreviewMedia = window.matchMedia?.('(any-hover: hover) and (any-pointer: fine)');
    this.reducedMotionMedia = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.cornerPreviewMedia?.addEventListener('change', this.updateCornerPreview);
    this.reducedMotionMedia?.addEventListener('change', this.onReducedMotionChange);
    this.viewReady = true;
    this.tryInitialRender();
  }

  ngOnDestroy(): void {
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) {
      this.readerContainer?.nativeElement.removeEventListener(type, this.ignoreNativeTouch, true);
    }
    this.cornerPreviewMedia?.removeEventListener('change', this.updateCornerPreview);
    this.reducedMotionMedia?.removeEventListener('change', this.onReducedMotionChange);
    this.destroyed = true;
    this.initialization++;
    this.cancelTextRequest();
    clearTimeout(this.resizeTimeout);
    this.loadSubscription?.unsubscribe();
    this.destroyFlipbook();
    void this.loadingTask?.destroy().catch(() => {});
    this.pdfDoc = null;
  }


  get readerFit(): ReaderFit {
    return this.fitPreference ?? (this.issue?.type === 'Tabloid' ? 'width' : 'whole');
  }

  get scrollableStage(): boolean {
    return this.readerFit === 'width' || this.zoom > 1;
  }

  setReaderLayout(layout: ReaderLayout): void {
    if (layout === this.readerLayout) return;
    this.readerLayout = layout;
    void this.tryInitialRender();
  }

  setReaderFit(fit: ReaderFit): void {
    if (fit === this.readerFit) return;
    this.fitPreference = fit;
    this.zoom = 1;
    this.cdr.detectChanges();
    void this.tryInitialRender();
  }


  /**
   * Try to render the initial page(s) if ready
   */
  private async tryInitialRender(): Promise<void> {
    if (this.viewReady && this.pdfDoc && !this.destroyed && !this.textView) {
      const initialization = this.initialization + 1;
      try { await this.initFlipbook(); }
      catch {
        if (this.destroyed || initialization !== this.initialization) return;
        this.visualRenderError = 'Unable to render this PDF.';
        this.destroyFlipbook();
        this.cdr.markForCheck();
      }
    }
  }

  private destroyFlipbook(): void {
    this.generation++;
    this.preparingTurn = false;
    this.flipbookContainer?.nativeElement.classList.remove('reader__book--turn-requested');
    clearTimeout(this.prefetchTimer);
    this.stopBookAnimation?.();
    this.stopBookAnimation = undefined;
    for (const task of this.renderTasks) task.cancel();
    this.renderTasks.clear();
    this.pendingPages.clear();
    this.renderQueue.cancelPending();
    try {
      this.pageFlip?.off?.('flip');
      if (this.pageFlip?.destroy) this.pageFlip.destroy();
    } catch {}
    this.pageFlip = null;

    for (const url of this.pageImageUrlCache.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    this.pageImageUrlCache.clear();
  }

  private bookContainerSize(): { width: number; height: number } {
    const el = this.readerContainer?.nativeElement;
    const style = el ? getComputedStyle(el) : null;
    const horizontalPadding = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0;
    const verticalPadding = style ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) : 0;
    const width = Math.max(1, Math.floor((el?.clientWidth ?? 1) - horizontalPadding));
    const height = Math.max(1, Math.floor((el?.clientHeight ?? 1) - verticalPadding));
    return { width, height };
  }

  private async initFlipbook(): Promise<void> {
    if (!this.pdfDoc || this.destroyed || this.textView) return;
    const initialization = ++this.initialization;
    if (!this.viewReady) return;
    if (typeof document === 'undefined') return;
    const containerEl = this.flipbookContainer?.nativeElement;
    if (!containerEl) return;
    const stage = this.readerContainer?.nativeElement;
    const previousLeft = stage?.scrollLeft ?? 0;
    const previousTop = stage?.scrollTop ?? 0;

    // Load PageFlip dynamically.
    let PageFlipCtor: any;
    try {
      const mod: any = await import('page-flip');
      PageFlipCtor = mod?.PageFlip ?? mod?.default?.PageFlip ?? mod?.default;
      if (!PageFlipCtor) throw new Error('PageFlip export not found');
    } catch (e) {
      if (this.destroyed || initialization !== this.initialization) return;
      this.flipbookAvailable = false;
      this.destroyFlipbook();
      this.cdr.detectChanges();
      return;
    }

    if (this.destroyed || initialization !== this.initialization) return;
    this.flipbookAvailable = true;
    this.visualRenderError = '';
    this.destroyFlipbook();

    // PageFlip uses one leaf size. Use the first interior page so a differently
    // sized cover does not set the dimensions for the whole publication.
    const interiorPage = await this.pdfDoc.getPage(this.totalPages > 1 ? 2 : 1);
    if (this.destroyed || initialization !== this.initialization) return;
    const generation = this.generation;
    const viewport = interiorPage.getViewport({ scale: 1 });
    const pageAspect = viewport.width / viewport.height;
    const { width: containerWidth, height: containerHeight } = this.bookContainerSize();
    const fittedLeafWidth = Math.min(containerWidth / 2, containerHeight * pageAspect);
    this.isSpreadMode = this.totalPages > 1 && (this.readerLayout === 'spread' ||
      (this.readerLayout === 'auto' && pageAspect <= 1 &&
        (this.readerFit === 'width' ? containerWidth / 2 : fittedLeafWidth) >= 320));
    const selectedPage = this.selectedPage ?? this.currentPage;
    this.selectedPage = selectedPage;
    this.currentPage = this.firstPageInView(selectedPage);
    const availableLeafWidth = containerWidth / (this.isSpreadMode ? 2 : 1);
    const pageWidth = this.readerFit === 'width'
      ? availableLeafWidth
      : Math.min(availableLeafWidth, containerHeight * pageAspect);
    const pageHeight = pageWidth / pageAspect;

    this.pageFlipPageWidth = Math.max(1, Math.floor(pageWidth * this.zoom));
    this.pageFlipPageHeight = Math.max(1, Math.floor(pageHeight * this.zoom));
    this.pageExceedsStage = this.pageFlipPageHeight > containerHeight;

    // Constrain the measured book, not its centering wrapper. PageFlip otherwise
    // chooses a spread on wide, short screens even when single-page mode is set.
    containerEl.style.width = `${this.pageFlipPageWidth * (this.isSpreadMode ? 2 : 1)}px`;
    containerEl.style.height = `${this.pageFlipPageHeight}px`;

    // Build HTML pages (empty placeholders). We'll render PDF pages lazily into <img> tags.
    containerEl.replaceChildren();
    // PageFlip.destroy removes its root; retain the Angular-owned container.
    const bookRoot = document.createElement('div');
    // Keep compatibility mouse events out of the native PageFlip drag handler.
    bookRoot.addEventListener('mousedown', event => {
      if ((event as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean } })
        .sourceCapabilities?.firesTouchEvents) event.stopPropagation();
    }, { capture: true });
    // Let touch/mouse scroll the enlarged pages; controls still turn pages.
    bookRoot.style.pointerEvents = this.zoom > 1 || this.pageExceedsStage ? 'none' : '';
    containerEl.appendChild(bookRoot);
    const pageElements: HTMLElement[] = [];
    for (let p = 1; p <= this.totalPages; p++) {
      const pageEl = document.createElement('div');
      pageEl.style.width = '100%';
      pageEl.style.height = '100%';
      pageEl.style.background = '#ffffff';
      pageEl.style.display = 'flex';
      pageEl.style.alignItems = 'center';
      pageEl.style.justifyContent = 'center';

      const img = document.createElement('img');
      img.setAttribute('data-page', String(p));
      img.alt = `Page ${p}`;
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'contain';
      img.style.userSelect = 'none';
      img.style.pointerEvents = 'none';
      pageEl.appendChild(img);

      pageElements.push(pageEl);
    }

    // Init PageFlip outside Angular to reduce change detection churn.
    this.ngZone.runOutsideAngular(() => {
      this.pageFlip = new PageFlipCtor(bookRoot, {
        width: this.pageFlipPageWidth,
        height: this.pageFlipPageHeight,
        size: 'fixed',
        usePortrait: !this.isSpreadMode,
        useMouseEvents: true,
        startPage: Math.max(0, this.currentPage - 1),
        autoSize: true,
        showCover: true,
        showPageCorners: false,
        mobileScrollSupport: true,
        flippingTime: 450,
        maxShadowOpacity: 0.25,
      });

      this.stopBookAnimation = ownPageFlipAnimation(this.pageFlip);
      if (this.pageFlip?.loadFromHTML) {
        this.pageFlip.loadFromHTML(pageElements);
      }

      if (this.pageFlip?.on) {
        this.pageFlip.on('flip', (e: any) => {
          if (this.destroyed || generation !== this.generation) return;
          const pageIndex = e?.data ?? 0; // 0-based
          const pageNumber = Math.max(1, Math.min(this.totalPages, Number(pageIndex) + 1));
          this.ngZone.run(() => {
            // Keep currentPage aligned with spread label logic.
            this.currentPage = this.firstPageInView(pageNumber);
            if (this.selectedPage === null || this.firstPageInView(this.selectedPage) !== this.currentPage) {
              this.selectedPage = pageNumber;
            }
            void this.renderVisibleAndPrefetch(pageNumber).catch(() => {
              if (!this.destroyed && generation === this.generation) {
                this.visualRenderError = 'Unable to render this page.';
                this.destroyFlipbook();
                this.cdr.markForCheck();
              }
            });
            this.cdr.detectChanges();
          });
        });
      }
    });

    // Jump to current page and render initial surrounding pages.
    const initialPage = Math.max(1, Math.min(this.totalPages, this.currentPage));
    await this.renderVisibleAndPrefetch(initialPage);
    if (!this.destroyed && generation === this.generation && this.currentPage === initialPage) {
      if (stage && this.scrollableStage) {
        if (previousLeft) stage.scrollLeft = previousLeft;
        stage.scrollTop = previousTop;
      }
      this.cdr.detectChanges();
    }
  }

  private async renderVisibleAndPrefetch(page: number): Promise<void> {
    const generation = this.generation;
    const request = ++this.prefetchRequest;
    const isCurrent = () => !this.destroyed && generation === this.generation && request === this.prefetchRequest;
    const book = this.flipbookContainer?.nativeElement;
    book?.classList.add('reader__book--preparing');
    this.updateCornerPreview();
    // Display the requested page/spread before spending CPU on neighboring pages.
    try {
      await this.ensureFlipbookPagesRendered(page, true);
    } catch (error) {
      if (isCurrent()) throw error;
      return;
    }
    if (!isCurrent()) return;
    book?.classList.remove('reader__book--preparing');
    this.updateCornerPreview();
    if (this.scrollableStage) {
      // PageFlip places the standalone cover in the right-hand half of a spread.
      // Start panning at that page rather than an enlarged empty left cover slot.
      const stage = this.readerContainer?.nativeElement;
      if (stage) {
        stage.scrollLeft = this.isSpreadMode && this.currentPage === 1 ? this.pageFlipPageWidth : 0;
        stage.scrollTop = 0;
      }
    }
    clearTimeout(this.prefetchTimer);
    this.prefetchTimer = setTimeout(() => {
      if (!isCurrent()) return;
      // Prefetch failures must not hide already readable pages; navigation retries them.
      void this.ensureFlipbookPagesRendered(page).catch(() => {});
    }, 0);
  }

  private firstPageInView(page: number): number {
    return this.isSpreadMode && page > 1 && page % 2 !== 0 ? page - 1 : page;
  }

  private async ensureFlipbookPagesRendered(centerPage: number, visibleOnly = false): Promise<void> {
    if (!this.pdfDoc) return;
    const containerEl = this.flipbookContainer?.nativeElement;
    if (!containerEl) return;

    const radius = this.isSpreadMode ? 2 : 1;
    const firstVisible = this.firstPageInView(centerPage);
    const lastVisible = this.isSpreadMode && firstVisible > 1 ? firstVisible + 1 : firstVisible;
    const start = Math.max(1, visibleOnly ? firstVisible : firstVisible - radius);
    const end = Math.min(this.totalPages, visibleOnly ? lastVisible : lastVisible + radius);

    const generation = this.generation;
    // Warm the next spread before the previous one for forward reading.
    const pages = Array.from({ length: end - start + 1 }, (_, index) => start + index);
    if (!visibleOnly) pages.reverse();
    for (const p of pages) {
      if (this.destroyed || generation !== this.generation) return;
      if (this.pageImageUrlCache.has(p)) continue;
      let pending = this.pendingPages.get(p);
      if (!pending) {
        pending = this.renderPdfPageToObjectUrl(p, this.pageFlipPageWidth, visibleOnly).then(async url => {
          if (!url) return;
          if (this.destroyed || generation !== this.generation) { URL.revokeObjectURL(url); return; }
          const img = containerEl.querySelector('img[data-page="' + p + '"]') as HTMLImageElement | null;
          if (img) {
            img.src = url;
            try { await img.decode?.(); } catch {
              URL.revokeObjectURL(url);
              throw new Error('Unable to decode the rendered page.');
            }
          }
          if (generation !== this.generation) { URL.revokeObjectURL(url); return; }
          this.pageImageUrlCache.set(p, url);
        }).finally(() => { if (generation === this.generation) this.pendingPages.delete(p); });
        this.pendingPages.set(p, pending);
      }
      await pending;
    }
    if (generation !== this.generation || this.preparingTurn) return;
    for (const [page, url] of this.pageImageUrlCache) {
      if (Math.abs(page - this.currentPage) <= 6 || (page >= start && page <= end)) continue;
      URL.revokeObjectURL(url);
      this.pageImageUrlCache.delete(page);
      containerEl.querySelector('img[data-page="' + page + '"]')?.removeAttribute('src');
    }
  }

  private renderPdfPageToObjectUrl(pageNumber: number, targetWidth: number, requested = false): Promise<string> {
    const generation = this.generation;
    return this.renderQueue.run(() => {
      if (this.destroyed || generation !== this.generation || (!requested && Math.abs(pageNumber - this.currentPage) > 4)) return Promise.resolve('');
      return this.rasterizePdfPage(pageNumber, targetWidth);
    });
  }

  private async rasterizePdfPage(pageNumber: number, targetWidth: number): Promise<string> {
    if (!this.pdfDoc) throw new Error('PDF not loaded');
    if (typeof document === 'undefined') throw new Error('Document not available');

    const generation = this.generation;
    const page = await this.pdfDoc.getPage(pageNumber);
    if (this.destroyed || generation !== this.generation) throw new Error('Render cancelled');
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(targetWidth / baseViewport.width, 4096 / baseViewport.width, 4096 / baseViewport.height, Math.sqrt(8_000_000 / (baseViewport.width * baseViewport.height)));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));

    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available');
      const task = page.render({ canvas, canvasContext: ctx, viewport });
      this.renderTasks.add(task);
      try { await task.promise; } finally { this.renderTasks.delete(task); }
      const blob: Blob = await new Promise((resolve, reject) => {
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Failed to create blob'))), 'image/jpeg', 0.92);
      });
      return URL.createObjectURL(blob);
    } finally {
      // Also release backing pixels when rendering, cancellation, or encoding fails.
      canvas.width = canvas.height = 0;
    }
  }

  setZoom(value: number): void {
    if (!this.pdfDoc || this.isLoading || !Number.isFinite(value)) return;
    const zoom = Math.max(1, Math.min(3, Math.round(value * 4) / 4));
    if (zoom === this.zoom) return;
    this.zoom = zoom;
    this.readerContainer.nativeElement.scrollTo?.({ left: 0, top: 0 });
    void this.tryInitialRender();
  }

  prefersReducedMotion(): boolean {
    if (this.pageCurlOverride !== null) return !this.pageCurlOverride;
    return this.isBrowser && (this.reducedMotionMedia?.matches ??
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  }

  togglePageCurl(): void {
    this.pageCurlOverride = this.prefersReducedMotion();
    try {
      window.localStorage.setItem('paragon-reader-page-curl', this.pageCurlOverride ? 'on' : 'off');
    } catch { /* The per-visit setting remains usable when storage is blocked. */ }
    this.onReducedMotionChange();
  }

  private readonly onReducedMotionChange = (): void => {
    this.pageDrag = undefined;
    this.updateCornerPreview();
    this.cdr.markForCheck();
  };

  startPageDrag(event: PointerEvent): void {
    const touch = event.pointerType === 'touch';
    if ((!touch && !this.prefersReducedMotion()) || this.zoom !== 1 || this.pageExceedsStage || !event.isPrimary || event.button !== 0 ||
        this.navigationUnavailable || this.textView || !this.pageFlip || this.preparingTurn) return;
    const book = this.flipbookContainer?.nativeElement;
    if (!book || book.classList.contains('reader__book--preparing')) return;
    const bounds = book.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) return;
    if (touch) event.preventDefault(); // Suppress compatibility mouse events without blocking vertical scrolling.

    this.pageDrag = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      generation: this.generation, page: this.currentPage,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  finishPageDrag(event: PointerEvent): void {
    const drag = this.pageDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.pageDrag = undefined;
    if (drag.generation !== this.generation || drag.page !== this.currentPage ||
        (event.pointerType !== 'touch' && !this.prefersReducedMotion()) || this.zoom !== 1 || this.pageExceedsStage ||
        this.textView || this.navigationUnavailable) return;

    const horizontal = event.clientX - drag.x;
    const vertical = event.clientY - drag.y;
    if (Math.abs(horizontal) < 40 || Math.abs(horizontal) < 1.5 * Math.abs(vertical)) return;
    if (horizontal < 0) this.nextPage();
    else this.prevPage();
  }

  cancelPageDrag(event: PointerEvent): void {
    if (this.pageDrag?.pointerId === event.pointerId) this.pageDrag = undefined;
  }

  private readonly updateCornerPreview = (): void => {
    const book = this.pageFlip;
    if (!book?.getSettings) return;
    const preparing = this.flipbookContainer?.nativeElement.classList.contains('reader__book--preparing');
    const enabled = !!this.cornerPreviewMedia?.matches && !this.prefersReducedMotion() &&
      this.zoom === 1 && !this.pageExceedsStage && !preparing && !this.preparingTurn;
    book.getSettings().showPageCorners = enabled;
    if (!enabled) this.dismissCornerPreview(book);
  };

  private dismissCornerPreview(book: typeof this.pageFlip): void {
    if (book.getState?.() !== 'fold_corner') return;
    book.getFlipController().showCorner({ x: -1, y: -1 });
    book.getRender().finishAnimation();
  }

  private async turnWhenReady(page: number, turn: () => void): Promise<void> {
    const book = this.pageFlip;
    if (this.preparingTurn) return;
    this.dismissCornerPreview(book);
    if (book.getState && book.getState() !== 'read') return;
    const generation = this.generation;
    const currentPage = this.currentPage;
    const container = this.flipbookContainer?.nativeElement;
    this.preparingTurn = true;
    this.updateCornerPreview();
    container?.classList.add('reader__book--turn-requested');
    try {
      if (this.pdfDoc) await this.ensureFlipbookPagesRendered(page, true);
      if (generation === this.generation && currentPage === this.currentPage &&
          (!book.getState || book.getState() === 'read')) {
        turn();
        if (book.getState?.() === 'flipping') container?.classList.add('reader__book--preparing');
      }
    } catch {
      // Keep the current spread readable. Another request can retry the destination.
    } finally {
      if (generation === this.generation) {
        this.preparingTurn = false;
        container?.classList.remove('reader__book--turn-requested');
        this.updateCornerPreview();
      }
    }
  }

  nextPage() {
    if (this.textView) {
      this.jumpToPage(this.textPage + 1);
      return;
    }
    if (!this.canGoNext) return;
    if (this.pageFlip) {
      const step = this.isSpreadMode && this.currentPage > 1 ? 2 : 1;
      void this.turnWhenReady(this.currentPage + step, () => {
        const turn = this.prefersReducedMotion() ? 'turnToNextPage' : 'flipNext';
        this.pageFlip[turn]();
      });
      return;
    }
    void this.initFlipbook();
  }

  prevPage() {
    if (this.textView) {
      this.jumpToPage(this.textPage - 1);
      return;
    }
    if (!this.canGoPrev) return;
    if (this.pageFlip) {
      const step = this.isSpreadMode && this.currentPage > 2 ? 2 : 1;
      void this.turnWhenReady(this.currentPage - step, () => {
        const turn = this.prefersReducedMotion() ? 'turnToPrevPage' : 'flipPrev';
        this.pageFlip[turn]();
      });
      return;
    }
    void this.initFlipbook();
  }

  jumpToPage(value: number) {
    const page = Number(value);
    if (!Number.isInteger(page) || page < 1 || page > this.totalPages) return;
    if (this.textView) {
      if (page !== this.textPage) {
        this.textPage = page;
        void this.loadPageText();
      }
      return;
    }

    if (this.pageFlip) {
      void this.turnWhenReady(page, () => {
        this.selectedPage = page;
        this.pageFlip.turnToPage(page - 1);
      });
      return;
    }

    void this.initFlipbook();
  }

  toggleTextView(): void {
    if (!this.pdfDoc || this.isLoading || this.errorMessage || this.destroyed) return;
    this.textView = !this.textView;

    if (this.textView) {
      this.textPage = this.selectedPage ?? this.currentPage;
      this.initialization++;
      this.destroyFlipbook();
      void this.loadPageText();
      return;
    }

    this.cancelTextRequest();
    this.pageText = '';
    this.pageTextLanguage = null;
    this.textLoading = false;
    this.currentPage = this.textPage;
    this.selectedPage = this.textPage;
    // The stage must be visible when the flipbook measures its available space.
    this.cdr.detectChanges();
    void this.tryInitialRender();
  }

  private cancelTextRequest(): void {
    this.textRequest++;
    const reader = this.textReader;
    this.textReader = undefined;
    void reader?.cancel().catch(() => {});
  }

  async loadPageText(): Promise<void> {
    if (!this.textView || !this.pdfDoc || this.destroyed) return;
    this.cancelTextRequest();
    const request = this.textRequest;
    this.pageText = '';
    this.pageTextLanguage = null;
    this.textLoading = true;
    this.textError = false;
    let reader: ReadableStreamDefaultReader<PageText> | undefined;

    try {
      const page = await this.pdfDoc.getPage(this.textPage);
      if (request !== this.textRequest) return;
      reader = this.textReader = page.streamTextContent().getReader();
      const text: string[] = [];
      let language: string | null = null;
      while (request === this.textRequest) {
        const { done, value } = await reader.read();
        if (done) break;
        language ||= value.lang;
        for (const item of value.items) {
          if ('str' in item) {
            text.push(item.str);
            if (item.hasEOL) text.push('\n');
          }
        }
      }
      if (request === this.textRequest) {
        this.pageText = text.join('').trim();
        this.pageTextLanguage = language;
      }
    } catch {
      if (request === this.textRequest) this.textError = true;
    } finally {
      reader?.releaseLock();
      if (request === this.textRequest) {
        this.textReader = undefined;
        this.textLoading = false;
        this.cdr.markForCheck();
      }
    }
  }

  get activePage(): number {
    return this.textView ? this.textPage : this.currentPage;
  }

  get navigationUnavailable(): boolean {
    return this.isLoading || !!this.errorMessage || (!this.textView && (!this.flipbookAvailable || !!this.visualRenderError));
  }

  /**
   * Whether the next page is available
   */
  get canGoNext() {
    if (this.textView) return this.textPage < this.totalPages;
    return !this.isLoading && (this.isSpreadMode && this.currentPage > 1 ? this.currentPage + 1 < this.totalPages : this.currentPage < this.totalPages);
  }

  //Spread Indicator
   get pageLabel(): string {
    if (!this.totalPages) return  '-';
    if (this.textView) return `${this.textPage} / ${this.totalPages}`;

    if (!this.isSpreadMode || this.currentPage === 1) {
      return  `${this.currentPage} / ${this.totalPages}`
    }

    //Spread Mode
    let left = this.currentPage;
    let right = this.currentPage + 1;

    if (right > this.totalPages) {
      return `${left} / ${this.totalPages}`;
    }
    return `${left} - ${right} / ${this.totalPages}`;
   }

  /**
   * Whether the previous page is available
   */
  get canGoPrev() {
    return this.activePage > 1;
  }

  /**
   * Toggle fullscreen mode for the reader
   */
  toggleFullscreen() {
    const el = this.fullscreenContainer?.nativeElement ?? this.readerContainer.nativeElement;
    if (!document.fullscreenElement) {
      void el.requestFullscreen?.().catch(() => {});
    } else {
      void document.exitFullscreen?.().catch(() => {});
    }
  }


  /**
   * Keyboard navigation handler
   */
  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent) {
    if (this.textView || this.navigationUnavailable || (event.target instanceof HTMLElement && (event.target.isContentEditable || !!event.target.closest('input, textarea, select, button, a')))) return;
    const stage = this.readerContainer?.nativeElement;
    if (stage && event.target === stage && stage.scrollWidth > stage.clientWidth) return;
    if (event.key === 'ArrowRight' && this.canGoNext) {
      event.preventDefault();
      this.nextPage();
    }
    if (event.key === 'ArrowLeft' && this.canGoPrev) {
      event.preventDefault();
      this.prevPage();
    }
  }

  /**
   * Handle window resize and update layout/render
   */
  @HostListener('document:fullscreenchange')
  @HostListener('window:resize')
  onResize() {
    this.isFullscreen = !!this.fullscreenContainer && document.fullscreenElement === this.fullscreenContainer.nativeElement;
    if (!this.pdfDoc) return;
    clearTimeout(this.resizeTimeout);
    this.resizeTimeout = setTimeout(() => {
      void this.tryInitialRender();
    }, 200);
  }
}
