import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Article } from '../../../../models/article.model';
import { ImagePlaceholderComponent } from '../../../../shared/components/image-placeholder/image-placeholder';
import { imageVariant } from '../../../../shared/utils/image-variant.util';

@Component({
  selector: 'app-featured-section',
  standalone: true,
  templateUrl: './featured-section.html',
  styleUrl: './featured-section.scss',
  imports: [DatePipe, RouterLink, ImagePlaceholderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeaturedSection {
  readonly articles = input.required<readonly Article[]>();
  protected readonly selected = linkedSignal<readonly Article[], Article | undefined>({
    source: this.articles,
    computation: (articles, previous) =>
      articles.find(article => article.id === previous?.value?.id) ?? articles[0],
  });
  protected readonly imageVariant = imageVariant;

  protected selectArticle(article: Article): void {
    this.selected.set(article);
  }
}
