import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, Injector, NgZone, signal, viewChild } from '@angular/core';

import { AskPanel } from './ask-panel';

type Pose = 'idle' | 'greeting' | 'sleeping' | 'wake-up';

@Component({
  selector: 'app-mascot-launcher',
  imports: [AskPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './mascot-launcher.css',
  template: `
    @if (open()) {
      <app-ask-panel [motionEnabled]="motionEnabled()" (closed)="closePanel()" />
    } @else if (ready()) {
      <div class="dock" [class.motion-enabled]="motionEnabled()" (keydown.escape)="dismiss()">
        @if (hidden()) {
          <button #primary type="button" class="restore" aria-label="Restore mascot"
            (click)="toggle(false)">Ask PARAGON</button>
        } @else {
        <button #primary type="button" aria-label="Ask PARAGON"
          class="launcher" aria-haspopup="dialog" [attr.data-state]="pose()" (click)="openPanel()"
          (pointerenter)="hover($event)" (pointerleave)="hovered.set(false)"
          (focus)="focused.set(primary.matches(':focus-visible'))" (blur)="focused.set(false)">
          <span class="sprite" aria-hidden="true"></span>
        </button>
        <button type="button" class="hide" aria-label="Hide mascot" (click)="toggle(true)">×</button>
        <button type="button" class="motion" (click)="toggleMotion()"
          [attr.aria-label]="motionEnabled() ? 'Pause mascot animations' : 'Play mascot animations'"
          [title]="motionEnabled() ? 'Pause mascot animations' : 'Play mascot animations'">
          <span aria-hidden="true">{{ motionEnabled() ? 'Ⅱ' : '▶' }}</span>
        </button>
        <span role="status" class="bubble">{{ message() || (hovered() || focused() ? 'Ask PARAGON' : '') }}</span>
        }
      </div>
    }
  `,
})
export class MascotLauncher {
  readonly open = signal(false);
  readonly pose = signal<Pose>('idle');
  readonly hidden = signal(false);
  readonly motionEnabled = signal(false);
  readonly ready = signal(false);
  readonly hovered = signal(false);
  readonly focused = signal(false);
  readonly message = signal('');
  private sleepTimer?: number;
  private poseTimer?: number;
  private messageTimer?: number;
  private readonly zone = inject(NgZone);
  private readonly primary = viewChild<ElementRef<HTMLButtonElement>>('primary');
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      try {
        this.hidden.set(sessionStorage.getItem('paragon.mascot.hidden') === '1');
        this.motionEnabled.set(sessionStorage.getItem('paragon.mascot.motion') === '1');
        if (!this.hidden() && !localStorage.getItem('paragon.mascot.greeted')) {
          this.play('greeting', 1333);
          this.say('Hi! Ask me about PARAGON.', 5000);
          localStorage.setItem('paragon.mascot.greeted', '1');
        }
      } catch { /* Storage may be disabled in private browsing. */ }
      this.ready.set(true);
      const events = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'focus'];
      this.zone.runOutsideAngular(() => {
        this.activity();
        for (const event of events) window.addEventListener(event, this.activity, { passive: true });
      });
      this.destroy.onDestroy(() => {
        for (const event of events) window.removeEventListener(event, this.activity);
        window.clearTimeout(this.sleepTimer);
        window.clearTimeout(this.poseTimer);
        window.clearTimeout(this.messageTimer);
      });
    });
  }

  private readonly activity = () => {
    if (this.hidden() || this.open()) return;
    if (this.pose() === 'sleeping') this.play('wake-up', 2222);
    window.clearTimeout(this.sleepTimer);
    this.sleepTimer = window.setTimeout(() => this.pose.set('sleeping'), 60_000);
  };

  private play(pose: Pose, duration: number) {
    window.clearTimeout(this.poseTimer);
    this.pose.set(pose);
    this.poseTimer = window.setTimeout(() => this.pose.set('idle'), duration);
  }

  private say(text: string, duration: number) {
    window.clearTimeout(this.messageTimer);
    this.message.set(text);
    this.messageTimer = window.setTimeout(() => this.message.set(''), duration);
  }

  hover(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    this.hovered.set(true);
    this.activity();
    if (this.pose() === 'idle') this.play('greeting', 1333);
  }

  toggleMotion() {
    this.motionEnabled.update(value => !value);
    if (this.motionEnabled()) this.play('greeting', 1333);
    try {
      sessionStorage.setItem('paragon.mascot.motion', this.motionEnabled() ? '1' : '0');
    } catch { /* Keep the choice for this view. */ }
  }

  openPanel() {
    this.dismiss();
    window.clearTimeout(this.sleepTimer);
    window.clearTimeout(this.poseTimer);
    this.pose.set('idle');
    this.open.set(true);
  }

  closePanel() {
    this.open.set(false);
    this.activity();
    afterNextRender(() => this.primary()?.nativeElement.focus({ preventScroll: true }), { injector: this.injector });
  }

  dismiss() {
    this.message.set('');
    this.hovered.set(false);
    this.focused.set(false);
  }

  toggle(hide: boolean) {
    this.dismiss();
    this.hidden.set(hide);
    try {
      if (hide) sessionStorage.setItem('paragon.mascot.hidden', '1');
      else sessionStorage.removeItem('paragon.mascot.hidden');
    } catch { /* Keep the in-memory preference. */ }
    window.clearTimeout(this.sleepTimer);
    window.clearTimeout(this.poseTimer);
    this.pose.set('idle');
    if (!hide) this.activity();
    afterNextRender(() => this.primary()?.nativeElement.focus(), { injector: this.injector });
  }
}
