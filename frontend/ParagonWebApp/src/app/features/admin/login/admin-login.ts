import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule, UrlSerializer } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize, Subscription, take, timer } from 'rxjs';
import { AdminAuthService, LoginResult } from '../../../core/services/admin-auth.service';
import { adminReturnUrl } from '../../../core/guards/admin-return-url';

@Component({
  selector: 'app-admin-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule],
  templateUrl: './admin-login.html',
  styleUrl: './admin-login.scss',
})
export class AdminLoginComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AdminAuthService);
  private readonly router = inject(Router);
  private readonly urlSerializer = inject(UrlSerializer);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private resendCountdown?: Subscription;

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly showPassword = signal(false);
  readonly capsLockOn = signal(false);
  readonly verificationPage = this.route.snapshot.data?.['verification'] === true;
  readonly factor = signal<'email' | 'authenticator' | null>(null);
  readonly emailStep = computed(() => this.factor() === 'email');
  readonly codeStep = computed(() => this.factor() !== null);
  readonly digitSlots = [0, 1, 2, 3, 4, 5];
  readonly googleLinkStep = signal(false);
  readonly googleConfirmStep = signal(false);
  readonly maskedEmail = signal('');
  readonly message = signal('');
  readonly resendSeconds = signal(0);

  readonly codeForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });

  readonly form = this.fb.nonNullable.group({
    username: ['', [Validators.required]],
    password: ['', [Validators.required]],
  });

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.has('twoFaChanged')) {
      this.message.set('Two-factor authentication was updated. Please sign in again.');
    }
    const google = this.verificationPage ? null : this.route.snapshot.queryParamMap.get('google');
    if (google === 'error') {
      this.error.set('Google sign-in could not be completed. Please try again using your registered staff Gmail account.');
      return;
    }
    this.loading.set(true);
    if (google === 'success') {
      // The URL is only a status hint. Confirm the server session before entering admin.
      this.auth.finishGoogleLogin().pipe(
        finalize(() => this.loading.set(false)), takeUntilDestroyed(this.destroyRef)
      ).subscribe({
        next: ({ user }) => {
          if (user?.role === 'admin') this.navigateAfterLogin();
          else if (user) void this.router.navigateByUrl('/');
          else this.error.set('Please sign in again.');
        },
        error: () => this.error.set('Your Google session could not be verified. Please sign in again.'),
      });
      return;
    }
    this.auth.loginChallenge().pipe(
      finalize(() => this.loading.set(false)), takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: challenge => {
        const codeRequired = challenge.kind === 'email' || challenge.kind === 'authenticator';
        if (codeRequired && !this.verificationPage) {
          this.openVerification();
          return;
        }
        if (this.verificationPage && !codeRequired) {
          this.error.set('No sign-in verification is pending. Return to sign in.');
          return;
        }
        this.maskedEmail.set(challenge.kind === 'authenticator' ? '' : challenge.maskedEmail);
        this.googleLinkStep.set(challenge.kind === 'google-link');
        this.googleConfirmStep.set(challenge.kind === 'google-confirm');
        if (challenge.kind === 'email') this.startResendCountdown();
        if (challenge.kind === 'email' || challenge.kind === 'authenticator') {
          this.factor.set(challenge.kind);
          this.focusCode();
        }
      },
      error: (err: HttpErrorResponse) => {
        if (this.verificationPage || google === 'link' || google === 'verify' || err.status !== 404) {
          this.error.set('Your sign-in request expired or could not be loaded. Please sign in again.');
        }
      },
    });
  }

  startGoogleLogin(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set(null);
    this.auth.startGoogleLogin().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: result => {
        try {
          const url = new URL(result.authorizationUrl);
          if (url.protocol === 'https:' && url.host === 'accounts.google.com' && !url.username && !url.password) {
            window.location.assign(url.href);
            return;
          }
        } catch {
          // Present the same message for an invalid or unusable authorization URL.
        }
        this.loading.set(false);
        this.error.set('Unable to start Google sign-in.');
      },
      error: err => { this.loading.set(false); this.error.set(this.getLoginErrorMessage(err)); },
    });
  }

  updateCode(input: HTMLInputElement): void {
    const original = input.value;
    const caret = input.selectionStart ?? original.length;
    const digits = original.replace(/[^0-9]/g, '').slice(0, 6);
    if (original !== digits) {
      input.value = digits;
      const position = Math.min(digits.length, original.slice(0, caret).replace(/[^0-9]/g, '').length);
      input.setSelectionRange(position, position);
    }
    this.codeForm.controls.code.setValue(digits);
    this.codeForm.controls.code.markAsDirty();
  }

  verifyCode(): void {
    if (!this.codeStep() || this.loading()) return;
    if (this.codeForm.invalid) { this.codeForm.markAllAsTouched(); this.focusCode(); return; }
    this.loading.set(true);
    this.error.set(null);
    this.auth.verifyLoginCode(this.codeForm.getRawValue().code).pipe(
      finalize(() => this.loading.set(false)), takeUntilDestroyed(this.destroyRef)
    ).subscribe({ next: result => this.handleLoginResult(result), error: err => this.error.set(this.getLoginErrorMessage(err)) });
  }

  resendCode(): void {
    if (!this.emailStep() || this.loading() || this.resendSeconds() > 0) return;
    this.loading.set(true);
    this.error.set(null);
    this.message.set('');
    this.auth.resendLoginCode().pipe(
      finalize(() => this.loading.set(false)), takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: result => {
        this.maskedEmail.set(result.maskedEmail);
        this.codeForm.reset();
        this.message.set('A new code has been sent. Use the most recent email.');
        this.startResendCountdown(); this.focusCode();
      },
      error: err => this.error.set(this.getLoginErrorMessage(err)),
    });
  }

  backToLogin(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.auth.cancelLogin().pipe(
      finalize(() => this.loading.set(false)), takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: () => {
        this.resendCountdown?.unsubscribe(); this.resendSeconds.set(0);
        this.factor.set(null); this.googleLinkStep.set(false); this.googleConfirmStep.set(false);
        this.codeForm.reset(); this.form.reset(); this.error.set(null); this.message.set('');
        void this.router.navigate(['/admin/login'], { queryParams: this.returnQuery(), replaceUrl: true });
      },
      error: err => this.error.set(this.getLoginErrorMessage(err)),
    });
  }

  private startResendCountdown(): void {
    this.resendCountdown?.unsubscribe();
    this.resendSeconds.set(60);
    this.resendCountdown = timer(1000, 1000).pipe(take(60), takeUntilDestroyed(this.destroyRef)).subscribe(tick => this.resendSeconds.set(59 - tick));
  }

  private focusCode(): void {
    queueMicrotask(() => document.getElementById('admin-email-code')?.focus());
  }

  private handleLoginResult(result: LoginResult): void {
    this.form.controls.password.reset();
    if ('twoFactorRequired' in result) {
      this.openVerification();
    } else if (result.ok) this.navigateAfterLogin();
  }

  private returnQuery(): { returnUrl: string | null } {
    return { returnUrl: this.routeReturnUrl };
  }

  get routeReturnUrl(): string | null {
    return adminReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), this.urlSerializer);
  }

  private openVerification(): void {
    void this.router.navigate(['/admin/login/verify'], { queryParams: this.returnQuery(), replaceUrl: true });
  }

  private navigateAfterLogin(): void {
    void this.router.navigateByUrl(this.routeReturnUrl ?? '/admin');
  }

  togglePasswordVisibility(): void {
    this.showPassword.update(v => !v);
  }

  updateCapsLock(event: KeyboardEvent): void {
    this.capsLockOn.set(event.getModifierState('CapsLock'));
  }

  clearCapsLockState(): void {
    this.capsLockOn.set(false);
  }

  submit(): void {
    if (this.verificationPage || this.loading()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstInvalidField();
      return;
    }

    this.loading.set(true);
    this.error.set(null);

    const { username, password } = this.form.getRawValue();

    const request = this.googleLinkStep() || this.googleConfirmStep()
      ? this.auth.linkGoogleAccount(username.trim(), password)
      : this.auth.login(username.trim(), password);
    request
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
      next: result => this.handleLoginResult(result),
      error: (err: unknown) => {
        this.error.set(this.getLoginErrorMessage(err));
      },
    });
  }

  private focusFirstInvalidField(): void {
    queueMicrotask(() => {
      const invalidField = document.querySelector<HTMLElement>(
        'app-admin-login input.ng-invalid'
      );
      invalidField?.focus();
    });
  }

  private getLoginErrorMessage(error: unknown): string {
    if (!(error instanceof HttpErrorResponse)) {
      return error instanceof Error
        ? error.message
        : 'Unable to sign in. Please try again.';
    }

    if (error.status === 0) {
      return 'Unable to reach the server. Check your connection and try again.';
    }

    if (error.status === 429) {
      return 'Too many sign-in attempts. Please wait a moment and try again.';
    }

    if ((error.status === 401 || error.status === 403) && !this.codeStep() && !this.googleLinkStep() && !this.googleConfirmStep()) {
      return 'The username or password is incorrect.';
    }

    return (
      error.error?.error ??
      error.error?.message ??
      'Unable to sign in. Please try again.'
    );
  }
}
