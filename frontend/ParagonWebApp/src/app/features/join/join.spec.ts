import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ApplicationService } from '../../core/services/application.service';
import { ApplicationSettings } from '../../models/application-settings.model';
import { JoinPage } from './join';
import { JoinService } from './services/join.service';

describe('JoinPage realtime settings recovery', () => {
  it('reopens applications when fresh settings arrive after the initial request fails', () => {
    const settings = new BehaviorSubject<ApplicationSettings | null>(null);
    const queryParamMap = convertToParamMap({});
    TestBed.configureTestingModule({
      imports: [JoinPage],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParamMap: of(queryParamMap), snapshot: { queryParamMap } } },
        { provide: JoinService, useValue: { getOpenPositions: () => of([]) } },
        {
          provide: ApplicationService,
          useValue: {
            applicationSettings$: settings.asObservable(),
            getApplicationSettings: () => throwError(() => new Error('Offline')),
          },
        },
      ],
    });
    TestBed.overrideComponent(JoinPage, { set: { template: '' } });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const page = TestBed.createComponent(JoinPage).componentInstance;
      expect(page.settingsError()).toBe(true);
      expect(page.applicationsOpen()).toBe(false);

      settings.next({
        isOpen: true,
        announcement: 'Applications are open',
        updatedAt: '2026-01-01T00:00:00Z',
        applicantPrivacyNotice: 'Applicant privacy notice',
      });
      expect(page.settingsError()).toBe(false);
      expect(page.applicationsOpen()).toBe(true);
    } finally {
      log.mockRestore();
    }
  });
});
