import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';

@Component({ template: '' })
class ArchiveStub {}

describe('public archive routes', () => {
  it('redirects old links and keeps repeated filters and the fragment', async () => {
    const publicRoutes = routes[0].children ?? [];
    const legacyRoute = publicRoutes.find(route => route.path === 'top-stories')!;
    const archiveRoute = publicRoutes.find(route => route.path === 'top-articles')!;
    TestBed.configureTestingModule({
      providers: [provideRouter([
        legacyRoute,
        { path: archiveRoute.path, component: ArchiveStub },
      ])],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      '/top-stories?category=News&topic=campus&topic=sports&q=campus%20life#stories-heading',
      ArchiveStub,
    );
    const router = TestBed.inject(Router);
    expect(router.url).toBe(
      '/top-articles?category=News&topic=campus&topic=sports&q=campus%20life#stories-heading',
    );
  });
});
