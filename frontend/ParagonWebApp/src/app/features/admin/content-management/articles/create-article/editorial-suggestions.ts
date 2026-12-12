import { Component, inject, input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { ArticleService } from '../../../../../core/services/article.service';
import { Article } from '../../../../../models/article.model';

@Component({
  selector: 'app-editorial-suggestions',
  templateUrl: './editorial-suggestions.html',
  styles: [`
    :host { display: block; color: #000035; font-size: .875rem; }
    button { padding: .5rem .75rem; border: 1px solid #cbd5e1; border-radius: .5rem; font-weight: 600; }
    button:hover, button:focus-visible { border-color: #f4b400; }
    button:disabled { opacity: .6; }
    p { overflow-wrap: anywhere; }
  `],
})
export class EditorialSuggestions implements OnChanges, OnDestroy {
  readonly article = input.required<Article>();
  readonly kind = input.required<'seo' | 'headlines' | 'grammar'>();
  readonly chosen = output<string>();
  readonly source = signal<{ text: string; sourceHash: string } | null>(null);
  readonly suggestions = signal<string[]>([]);
  readonly original = signal('');
  readonly message = signal('');
  readonly busy = signal(false);
  private readonly articles = inject(ArticleService);
  private pending?: Subscription;

  ngOnChanges(): void { this.dismiss(); }
  ngOnDestroy(): void { this.pending?.unsubscribe(); }

  dismiss(): void {
    this.pending?.unsubscribe();
    this.busy.set(false);
    this.source.set(null);
    this.original.set('');
    this.suggestions.set([]);
    this.message.set('');
  }

  private load<T>(request: Observable<T>, accept: (value: T) => void): void {
    this.busy.set(true);
    this.message.set('');
    this.suggestions.set([]);
    this.pending = request.subscribe({
      next: accept,
      complete: () => this.busy.set(false),
      error: error => {
        this.busy.set(false);
        this.message.set(error.status === 409 || error.status === 404
          ? 'The published version changed. Reload the article before trying again.'
          : 'Suggestion unavailable. You can continue editing manually.');
      },
    });
  }

  request(): void {
    if (this.busy()) return;
    const kind = this.kind();
    const id = this.article().id;
    if (kind === 'grammar') {
      this.load(this.articles.getEditorialSource(id), source => this.source.set(source));
    } else {
      this.load(this.articles.suggestEditorial(id, { kind }), result => this.suggestions.set(result.suggestions));
    }
  }

  review(field: HTMLTextAreaElement): void {
    const source = this.source();
    if (!source || this.busy()) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const passage = source.text.slice(start, end);
    if (!passage.trim() || passage.length > 1500) {
      this.suggestions.set([]);
      this.message.set('Select a passage of up to 1,500 characters.');
      return;
    }
    this.original.set(passage);
    this.load(this.articles.suggestEditorial(this.article().id, {
      kind: 'grammar', start, end, sourceHash: source.sourceHash,
    }), result => this.suggestions.set(result.suggestions));
  }

  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.message.set('Copied. Paste the revision where you want it in the editor.');
    } catch {
      this.message.set('Select and copy the suggested wording manually.');
    }
  }
}
