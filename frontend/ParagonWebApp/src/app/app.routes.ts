import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';

import { Home } from './features/home/home';
import { ArticlePage } from './features/articles/article'; // ✅ FIXED

import { AdminLayout } from './features/admin/admin-layout';
import { AdminDashboard } from './features/admin/dashboard/admin-dashboard';
import { AllArticlesComponent } from './features/admin/content-management/articles/all-articles/all-articles';

import { EditorialBoard } from './features/editorial-board/editorial-board';
import { EditorialBoardService } from './core/services/editorial-board.service';

import { SpecialIssues } from './features/special-issues/special-issues';
import { SpecialIssueReader } from './features/special-issues/reader/special-issues-reader';


import { PublicLayout } from './features/public-layout/public-layout';

// add near the top with other imports
import { adminAuthGuard } from './core/guards/admin-auth.guard';
import type { BreadcrumbData, BreadcrumbLabel } from './shared/components/breadcrumb/breadcrumb';

const articleBreadcrumbParents = [{ label: 'All Articles', url: '/admin/all-articles' }];
const issueBreadcrumbParents = [{ label: 'Special Issues', url: '/admin/all-special-issues' }];
const settingsTabLabels: Readonly<Record<string, string>> = {
  general: 'General',
  'publishing-media': 'Publishing & Media',
  notifications: 'Notifications',
  maintenance: 'Maintenance',
  users: 'User Accounts',
};
const settingsBreadcrumb: BreadcrumbLabel = route =>
  Object.hasOwn(settingsTabLabels, route.paramMap.get('tab') ?? '')
    ? settingsTabLabels[route.paramMap.get('tab')!]
    : 'General';

export const routes: Routes = [
  {
    path: '',
    component: PublicLayout,
    children: [
      { path: '', component: Home, data: { breadcrumb: 'Home' } },

      { path: 'article/:slug', component: ArticlePage, data: { breadcrumb: 'Article' } },

      {
        path: 'top-articles',
        loadComponent: () =>
          import('./features/categories/categories-page').then(m => m.CategoriesPage),
        data: { breadcrumb: 'Top Articles' }
      },
      {
        path: 'top-stories',
        pathMatch: 'full',
        redirectTo: ({ queryParams, fragment }) =>
          inject(Router).createUrlTree(['/top-articles'], { queryParams, fragment: fragment ?? undefined }),
      },

       {
         path: 'special-issues',
         data: { breadcrumb: 'Special Issues' },
         children: [
           { path: '', component: SpecialIssues, data: { breadcrumb: null } },
           { path: ':slug', component: SpecialIssueReader, data: { breadcrumb: 'Read Issue' } },
         ],
       },

      {
        path: 'editorial-board',
        component: EditorialBoard,
        providers: [EditorialBoardService],
        data: { breadcrumb: 'Editorial Board' },
      },

      {
        path: 'join',
        loadComponent: () => import('./features/join/join').then(m => m.JoinPage),
      },
      ...(['our-story', 'ethics-policy', 'contact-us', 'privacy-policy', 'terms-of-service'] as const).map(page => ({
        path: page,
        loadComponent: () => import('./features/public-information/public-information').then(m => m.PublicInformationPage),
        data: { page },
      })),
    ],
  },

  {
    path: 'admin/login/verify',
    loadComponent: () =>
      import('./features/admin/login/admin-login').then(m => m.AdminLoginComponent),
    data: { verification: true },
    title: 'Verify your email | Paragon',
  },
  {
    path: 'admin/login',
    loadComponent: () =>
      import('./features/admin/login/admin-login').then(m => m.AdminLoginComponent),
    data: { breadcrumb: 'Admin Login' }
  },

  {
    path: 'admin',
    component: AdminLayout,
    canMatch: [adminAuthGuard],
    data: { breadcrumb: 'Admin' },
    children: [
      // keep all your existing admin children here
      { path: '', loadComponent: () => import('./features/admin/dashboard/admin-dashboard').then(m => m.AdminDashboard), data: { breadcrumb: 'Dashboard' } },
      { path: 'profile', loadComponent: () => import('./features/admin/profile/admin-profile').then(m => m.AdminProfile),data: { breadcrumb: 'Profile' }},

      //System Management
      { path: 'settings',loadComponent: () => import('./features/admin/settings/settings').then(m => m.SettingsComponent),data: { breadcrumb: 'Settings' }},
      { path: 'settings/:tab',loadComponent: () => import('./features/admin/settings/settings').then(m => m.SettingsComponent),data: { breadcrumb: settingsBreadcrumb, breadcrumbParents: [{ label: 'Settings', url: '/admin/settings' }] } satisfies BreadcrumbData},
      { path: 'activity-logs',loadComponent: () => import('./features/admin/activity-logs/activity-logs').then(m => m.ActivityLogsComponent),data: { breadcrumb: 'Activity Logs' }},

      // Media Library
      { path: 'media-library', loadComponent: () => import('./features/admin/media-library/media-library').then(m => m.MediaLibraryComponent), data: { breadcrumb: 'Media Library' } },

      // Articles Management
      { path: 'all-articles', loadComponent: () => import('./features/admin/content-management/articles/all-articles/all-articles').then(m => m.AllArticlesComponent), data: { breadcrumb: 'All Articles' } },
      { path: 'create-article', loadComponent: () => import('./features/admin/content-management/articles/create-article/create-article').then(m => m.CreateArticleComponent), data: { breadcrumb: 'Create Article', breadcrumbParents: articleBreadcrumbParents } satisfies BreadcrumbData },
      { path: 'edit-article/:slug', loadComponent: () => import('./features/admin/content-management/articles/create-article/create-article').then(m => m.CreateArticleComponent), data: { breadcrumb: 'Edit Article', breadcrumbParents: articleBreadcrumbParents } satisfies BreadcrumbData },

      // Special Issues Management
       { path: 'all-special-issues', loadComponent: () => import('./features/admin/content-management/special-issues/all-special-issues/all-special-issues').then(m => m.AllSpecialIssuesComponent), data: { breadcrumb: 'Special Issues' } },
       { path: 'create-special-issue', loadComponent: () => import('./features/admin/content-management/special-issues/create-special-issue/create-special-issue').then(m => m.CreateSpecialIssueComponent), data: { breadcrumb: 'Create Special Issue', breadcrumbParents: issueBreadcrumbParents } satisfies BreadcrumbData },
       { path: 'edit-special-issue/:slug', loadComponent: () => import('./features/admin/content-management/special-issues/create-special-issue/create-special-issue').then(m => m.CreateSpecialIssueComponent), data: { breadcrumb: 'Edit Special Issue', breadcrumbParents: issueBreadcrumbParents } satisfies BreadcrumbData },

      // Editorial Board
      { path: 'applications', loadComponent: () => import('./features/admin/editorial-board/applications/applications').then(m => m.ApplicationsComponent), data: { breadcrumb: 'Applications' } },
      { path: 'staff-directory', loadComponent: () => import('./features/admin/editorial-board/staff-directory/staff-directory').then(m => m.StaffDirectoryComponent), data: { breadcrumb: 'Staff Directory' } },
      { path: 'public-board-preview', loadComponent: () => import('./features/admin/editorial-board/public-board-preview/public-board-preview').then(m => m.PublicBoardPreviewComponent), data: { breadcrumb: 'Public Board Preview' } },
    ],
  },

  { path: 'error/:status', loadComponent: () => import('./shared/components/error-page/error-route').then(m => m.ErrorRoute), title: 'Page unavailable | The Paragon' },
  { path: '**', loadComponent: () => import('./shared/components/error-page/error-route').then(m => m.ErrorRoute), data: { status: 404 }, title: 'Page not found | The Paragon' },
];
