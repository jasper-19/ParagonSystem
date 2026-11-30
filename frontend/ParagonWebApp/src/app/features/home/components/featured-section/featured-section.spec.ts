import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Article } from '../../../../models/article.model';
import { FeaturedSection } from './featured-section';

describe('FeaturedSection', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [FeaturedSection], providers: [provideRouter([])] });
  });

  it('renders the first article as the lead with the remaining stories linked in feed order', () => {
    const fixture = TestBed.createComponent(FeaturedSection);
    const articles = ['lead', 'second', 'third'].map(id => ({ id, title: id, slug: id }) as Article);
    fixture.componentRef.setInput('articles', articles);
    fixture.detectChanges();
    const section: HTMLElement = fixture.nativeElement;

    expect(section.querySelector('.featured-lead h3 a')?.getAttribute('href')).toBe('/article/lead');
    expect(Array.from(section.querySelectorAll('.featured-stories a'), link => link.getAttribute('href')))
      .toEqual(['/article/second', '/article/third']);
    expect(section.querySelector('button')).toBeNull();
  });

  it('shows the empty state and omits the supporting column for a single article', () => {
    const fixture = TestBed.createComponent(FeaturedSection);
    const section: HTMLElement = fixture.nativeElement;
    fixture.componentRef.setInput('articles', []);
    fixture.detectChanges();

    expect(section.querySelector('.pub-empty')?.textContent).toContain('No featured stories yet.');
    expect(section.querySelector('.featured-spread')).toBeNull();

    fixture.componentRef.setInput('articles', [{ id: 'lead', title: 'Lead', slug: 'lead' } as Article]);
    fixture.detectChanges();

    expect(section.querySelector('.featured-lead app-image-placeholder')).not.toBeNull();
    expect(section.querySelector('.featured-supporting')).toBeNull();
  });
});
