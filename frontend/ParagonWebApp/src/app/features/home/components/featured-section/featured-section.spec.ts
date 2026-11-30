import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Article } from '../../../../models/article.model';
import { FeaturedSection } from './featured-section';

describe('FeaturedSection', () => {
  const lead = { id: 'lead', title: 'Lead story', slug: 'lead' } as Article;
  const illustrated = { id: 'second', title: 'Second story', slug: 'second', image: '/news/large.webp' } as Article;
  const textOnly = { id: 'third', title: 'Third story', slug: 'third' } as Article;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [FeaturedSection], providers: [provideRouter([])] });
  });

  it('renders the first story as the lead and links each supporting headline and thumbnail together', () => {
    const fixture = TestBed.createComponent(FeaturedSection);
    fixture.componentRef.setInput('articles', [lead, illustrated, textOnly]);
    fixture.detectChanges();
    const section: HTMLElement = fixture.nativeElement;
    const links = section.querySelectorAll<HTMLAnchorElement>('.featured-story');

    expect(section.querySelector('.featured-lead h3 a')?.getAttribute('href')).toBe('/article/lead');
    expect(section.querySelector('.featured-lead app-image-placeholder')).not.toBeNull();
    expect(Array.from(links, link => link.getAttribute('href'))).toEqual(['/article/second', '/article/third']);
    expect(links[0].querySelector('img')?.getAttribute('src')).toBe('/news/thumbnail.webp');
    expect(links[0].querySelector('h3')?.textContent).toBe(illustrated.title);
    expect(links[1].querySelector('img')).toBeNull();
    expect(section.querySelector('button')).toBeNull();
  });

  it('shows the empty state and hides the supporting row for a single story', () => {
    const fixture = TestBed.createComponent(FeaturedSection);
    const section: HTMLElement = fixture.nativeElement;
    fixture.componentRef.setInput('articles', []);
    fixture.detectChanges();

    expect(section.querySelector('.pub-empty')?.textContent).toContain('No featured stories yet.');
    expect(section.querySelector('.featured-lead')).toBeNull();

    fixture.componentRef.setInput('articles', [lead]);
    fixture.detectChanges();

    expect(section.querySelector('.featured-lead')).not.toBeNull();
    expect(section.querySelector('.featured-stories')).toBeNull();
  });
});
