import { Component, inject } from '@angular/core';
import { PageLoaderComponent } from '../../../shared/components/page-loader/page-loader';
import { ActivityFeed } from './components/activity-feed/activity-feed';
import { AnalyticsSection } from './components/analytics-section/analytics-section';
import { ApplicationsOverview } from './components/applications-overview/applications-overview';
import { ArticlesSummary } from './components/articles-summary/articles-summary';
import { QuickActions, type QuickAction } from './components/quick-actions/quick-actions';
import { SpecialIssuesSummary } from './components/special-issues-summary/special-issues-summary';
import { DashboardFacade } from './dashboard.facade';

@Component({
  selector: 'app-admin-dashboard',
  imports: [
    PageLoaderComponent,
    ArticlesSummary,
    SpecialIssuesSummary,
    ApplicationsOverview,
    AnalyticsSection,
    QuickActions,
    ActivityFeed,
  ],
  templateUrl: './admin-dashboard.html',
  styleUrl: './admin-dashboard.scss',
  providers: [DashboardFacade],
})
export class AdminDashboard {
  protected readonly facade = inject(DashboardFacade);

  protected readonly quickActions: QuickAction[] = [
    {
      label: 'New Article',
      description: 'Create and publish new content',
      route: '/admin/create-article',
      icon: 'square-pen',
    },
    {
      label: 'Upload Issue',
      description: 'Add a new special issue PDF',
      route: '/admin/create-special-issue',
      icon: 'file-up',
    },
    {
      label: 'Review Applications',
      shortLabel: 'Applications',
      description: 'Manage pending submissions',
      route: '/admin/applications',
      icon: 'clipboard-check',
    },
    {
      label: 'Media Library',
      description: 'Manage images and assets',
      route: '/admin/media-library',
      icon: 'images',
    },
  ];
}
