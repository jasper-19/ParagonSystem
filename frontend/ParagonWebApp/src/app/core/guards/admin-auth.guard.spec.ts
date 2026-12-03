import { HttpErrorResponse } from '@angular/common/http';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AdminAuthService } from '../services/admin-auth.service';
import { adminAuthGuard } from './admin-auth.guard';

@Component({ template: '' })
class TestPage {}

describe('adminAuthGuard', () => {
  const refreshMe = vi.fn();
  let router: Router;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    refreshMe.mockReset().mockReturnValue(of({ user: { role: 'admin' } }));
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminAuthService, useValue: { refreshMe } },
        provideRouter([
          { path: '', pathMatch: 'full', component: TestPage },
          { path: 'article/:slug', component: TestPage },
          { path: 'admin/login/verify', component: TestPage },
          { path: 'admin/login', component: TestPage },
          {
            path: 'admin',
            canMatch: [adminAuthGuard],
            children: [
              { path: 'profile', component: TestPage },
              { path: 'settings', component: TestPage },
            ],
          },
          { path: 'error/:status', component: TestPage },
        ]),
      ],
    });
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  it('keeps public, login, and verification routes accessible without checking a session', async () => {
    for (const path of ['/', '/article/our-story', '/admin/login', '/admin/login/verify']) {
      await harness.navigateByUrl(path);
      expect(router.url).toBe(path);
    }
    expect(refreshMe).not.toHaveBeenCalled();
  });

  it('allows the current admin and sends a subsequently expired session to login', async () => {
    await harness.navigateByUrl('/admin/profile');
    expect(router.url).toBe('/admin/profile');
    refreshMe.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    await harness.navigateByUrl('/admin/settings?example=omitted#fragment');
    const login = router.parseUrl(router.url);
    expect(login.queryParams).toEqual({ returnUrl: '/admin/settings' });
    expect(login.root.children['primary']?.toString()).toBe('admin/login');
    expect(refreshMe).toHaveBeenCalledTimes(2);
  });

  it('sends an authenticated non-admin to the homepage', async () => {
    refreshMe.mockReturnValue(of({ user: { role: 'staff' } }));
    await harness.navigateByUrl('/admin/profile');
    expect(router.url).toBe('/');
  });

  it.each([
    [403, '/'],
    [429, '/error/429'],
    [0, '/error/offline'],
    [503, '/error/503'],
  ])('routes a session check response of %s to %s', async (status, expected) => {
    refreshMe.mockReturnValue(throwError(() => new HttpErrorResponse({ status })));
    await harness.navigateByUrl('/admin/profile');
    expect(router.url).toBe(expected);
    expect(refreshMe).toHaveBeenCalledOnce();
  });
});
