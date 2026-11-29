export interface ApplicationSettings {
  isOpen: boolean;
  announcement: string;
  updatedAt: string;
  applicantPrivacyNotice?: string;
}

export type UpdateApplicationSettings = Partial<Pick<ApplicationSettings, 'isOpen' | 'announcement' | 'applicantPrivacyNotice'>>;
