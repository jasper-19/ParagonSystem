import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Article } from '../../../../models/article.model';
import { FeaturedSection } from './featured-section';

describe('FeaturedSection', () => {
  const lead = { id: 'lead', title: 'Lead', slug: 'lead' } as Article;
  const second = { id: 'second', title: 'Second story', slug: 'second' } as Article;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [FeaturedSection], providers: [provideRouter([])] });
  });

  it('updates the preview and pressed state when a headline is selected', () => {
    const fixture = TestBed.createComponent(FeaturedSection);
    fixture.componentRef.setInput('articles', [lead, second]);
    fixture.detectChanges();
    const section: HTMLElement = fixture.nativeElement;
    const buttons = section.querySelectorAll<HTMLButtonElement>('.featured-stories button');
    const previewLink = section.querySelector('.featured-read');

    expect(previewLink?.getAttribute('href')).toBe('/article/lead');
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');

    buttons[1].click();
    fixture.detectChanges();

    expect(previewLink?.getAttribute('href')).toBe('/article/second');
    expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');

    fixture.componentRef.setInput('articles', [lead, { ...second, title: 'Updated title' }]);
    fixture.detectChanges();
    expect(section.querySelector('#featured-preview-heading')?.textContent).toBe('Updated title');

    fixture.componentRef.setInput('articles', [lead]);
    fixture.detectChanges();
    expect(previewLink?.getAttribute('href')).toBe('/article/lead');
    expect(section.querySelector('.featured-supporting')).toBeNull();
  });

  it('shows a message when no featured articles are available', () => {
    const fixture = TestBed.createComponent(FeaturedSection);
    fixture.componentRef.setInput('articles', []);
    fixture.detectChanges();
    const section: HTMLElement = fixture.nativeElement;

    expect(section.querySelector('.pub-empty')?.textContent).toContain('No featured stories yet.');
    expect(section.querySelector('#featured-preview')).toBeNull();
  });
});
