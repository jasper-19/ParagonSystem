import { HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { CanMatchFn, Router, UrlSerializer } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AdminAuthService } from '../services/admin-auth.service';
import { adminReturnUrl } from './admin-return-url';

export const adminAuthGuard: CanMatchFn = (_route, segments) => {
  const auth = inject(AdminAuthService);
  const router = inject(Router);
  const serializer = inject(UrlSerializer);
  const login = () => {
    const path = '/' + segments.map(segment => encodeURIComponent(segment.path)).join('/');
    return router.createUrlTree(['/admin/login'], {
      queryParams: { returnUrl: adminReturnUrl(path, serializer) },
    });
  };

  return auth.refreshMe().pipe(
    map(({ user }) => {
      if (!user) return login();
      return user.role === 'admin' ? true : router.createUrlTree(['/']);
    }),
    catchError((error: unknown) => {
      const status = error instanceof HttpErrorResponse ? error.status : undefined;
      if (status === 401) return of(login());
      if (status === 403) return of(router.createUrlTree(['/']));
      const errorPage = status === 429 ? 429 : status === 0 ? 'offline' : 503;
      return of(router.createUrlTree(['/error', errorPage]));
    }),
  );
};
