import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AskPanel } from './ask-panel';

describe('Ask PARAGON panel', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders verified citations and distinguishes source-only replies', () => {
    TestBed.configureTestingModule({
      imports: [AskPanel],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(AskPanel);
    const panel = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    const root: HTMLElement = fixture.nativeElement;
    const source = {
      slug: 'campus-games', title: 'Campus games', category: 'Sports', publishedAt: '2025-08-01',
    };
    fixture.detectChanges();
    expect(root.querySelector('#ask-note')?.textContent).toContain('Check sources');
    panel.send('Games?');
    fixture.detectChanges();
    expect(root.querySelector('button[aria-label="Stop"]')).toBeTruthy();
    http.expectOne(req => req.url.endsWith('/api/ask')).flush({
      code: 'answered', answer: 'Games begin on Monday [1].', sources: [source],
    });
    fixture.detectChanges();
    expect(panel.pose()).toBe('success');
    expect(root.querySelector('.answer a')?.getAttribute('href')).toBe('/article/campus-games');
    expect(root.querySelector('.source')?.getAttribute('href')).toBe('/article/campus-games');
    expect(root.querySelector('button[aria-label="Stop"]')).toBeNull();

    panel.send('When?');
    fixture.detectChanges();
    const next = http.expectOne(req => req.url.endsWith('/api/ask'));
    expect(next.request.body.history[0].question).toBe('Games?');
    next.flush({ code: 'fallback', sources: [source] });
    fixture.detectChanges();
    expect(root.querySelector('section:last-child h4')?.textContent).toBe('Related articles');
    expect(root.querySelector('section:last-child .answer a')).toBeNull();
    expect(root.querySelector('section:last-child [aria-pressed]')).toBeNull();
    http.verify();
  });
});
