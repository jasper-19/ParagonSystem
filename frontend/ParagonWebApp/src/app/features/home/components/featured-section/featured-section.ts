import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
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
  protected readonly lead = computed(() => this.articles()[0]);
  protected readonly supporting = computed(() => this.articles().slice(1));
  protected readonly imageVariant = imageVariant;
}
