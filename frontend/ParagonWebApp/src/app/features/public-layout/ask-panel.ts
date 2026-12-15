import { DatePipe } from '@angular/common';
import {
  afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect,
  ElementRef, inject, input, output, signal, viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AskSession, Turn } from './ask-session';
import { ChatMascot } from './chat-mascot';

@Component({
  selector: 'app-ask-panel',
  imports: [ChatMascot, DatePipe, RouterLink],
  templateUrl: './ask-panel.html',
  styleUrl: './ask-panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AskPanel {
  readonly promptIcons = [
    'M3 9l9-5 9 5-9 5z M6 11v6l6 3 6-3v-6M21 9v7',
    'M7 4h10v6a5 5 0 0 1-10 0z M7 6H3q0 6 4 6m10-6h4q0 6-4 6m-5 3v5m-4 0h8',
    'M4 9h4l12-5v16L8 15H4z M8 9v6l2 5H7l-2-5',
    'M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2q2 0 5-4m4-5q2-3 5-3h2m-3-3 3 3-3 3',
  ];
  readonly closed = output<void>();
  readonly motionEnabled = input(false);
  readonly session = inject(AskSession);
  readonly away = signal(false);
  readonly feedback = signal<{ turn: Turn; message: string } | null>(null);
  readonly pose = signal('greeting');
  readonly latest = computed(() => this.session.turns().at(-1));
  readonly messages = computed(() => this.session.turns().map(turn => ({
    turn,
    parts: turn.answer.split(/(\[\d+\])/g).map((text, index) => ({
      text, source: index % 2 ? turn.sources[Number(text.slice(1, -1)) - 1] : undefined,
    })),
  })));
  private readonly panel = viewChild.required<ElementRef<HTMLDialogElement>>('panel');
  private readonly composer = viewChild.required<ElementRef<HTMLTextAreaElement>>('composer');
  private readonly feed = viewChild.required<ElementRef<HTMLElement>>('feed');
  private readonly destroy = inject(DestroyRef);
  private sleepTimer?: number;
  private idleTimer?: number;
  private frame?: number;
  private feedbackTimer?: number;

  constructor() {
    afterNextRender(() => {
      const panel = this.panel().nativeElement;
      const mobile = window.matchMedia?.('(max-width: 640px)');
      const viewport = window.visualViewport;
      let overflow: string | undefined;
      const unlock = () => {
        if (overflow !== undefined) {
          document.body.style.overflow = overflow;
          overflow = undefined;
        }
      };
      const fit = () => {
        panel.style.setProperty('--vh', (viewport?.height ?? window.innerHeight) + 'px');
        panel.style.setProperty('--offset', (viewport?.offsetTop ?? 0) + 'px');
      };
      const show = () => {
        if (panel.open) panel.close();
        if (mobile?.matches) {
          panel.showModal();
          overflow = document.body.style.overflow;
          document.body.style.overflow = 'hidden';
        } else {
          unlock();
          panel.open = true;
          this.composer().nativeElement.focus({ preventScroll: true });
        }
        fit();
        this.resize();
        this.scrollDown();
      };
      show();
      this.activity();
      this.play('greeting', 1333);
      mobile?.addEventListener('change', show);
      viewport?.addEventListener('resize', fit);
      viewport?.addEventListener('scroll', fit);
      this.destroy.onDestroy(() => {
        unlock();
        viewport?.removeEventListener('resize', fit);
        viewport?.removeEventListener('scroll', fit);
        mobile?.removeEventListener('change', show);
        window.clearTimeout(this.sleepTimer);
        window.clearTimeout(this.idleTimer);
        window.clearTimeout(this.feedbackTimer);
        if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      });
    });
    let previous: Turn['status'] | undefined;
    effect(() => {
      const status = this.latest()?.status;
      if (previous === 'pending' && status && status !== 'pending') {
        const pose = status === 'done' ? 'success' : status === 'fallback' ? 'reading'
          : status === 'stopped' ? 'idle' : 'confused';
        this.play(pose, 1800);
        if (!this.away()) this.scrollDown(true);
      }
      previous = status;
    });
  }

  activity() {
    if (this.pose() === 'sleeping') this.play('wake-up', 2222);
    window.clearTimeout(this.sleepTimer);
    this.sleepTimer = window.setTimeout(() => this.pose.set('sleeping'), 60_000);
  }

  private play(pose: string, ms: number) {
    window.clearTimeout(this.idleTimer);
    this.pose.set(pose);
    this.idleTimer = window.setTimeout(() => this.pose.set('idle'), ms);
  }

  edit(value: string) {
    this.session.draft.set(value);
    this.play('listening', 2000);
    this.resize();
  }

  private resize() {
    const field = this.composer().nativeElement;
    field.style.height = 'auto';
    field.style.height = field.scrollHeight + 'px';
  }

  key(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!this.session.busy()) this.send();
  }

  send(question?: string) {
    if (this.session.busy() || !(question ?? this.session.draft()).trim()) return;
    this.session.send(question);
    this.scrollDown();
  }

  reset() {
    this.session.reset();
    this.feedback.set(null);
    this.play('greeting', 1333);
    this.scrollDown();
  }

  trackScroll() {
    const feed = this.feed().nativeElement;
    this.away.set(feed.scrollHeight - feed.scrollTop - feed.clientHeight > 48);
  }

  scrollDown(showAnswer = false) {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.resize();
      const feed = this.feed().nativeElement;
      const answer = showAnswer ? feed.lastElementChild : null;
      feed.scrollTop = answer
        ? feed.scrollTop + answer.getBoundingClientRect().top - feed.getBoundingClientRect().top - 12
        : this.latest() ? feed.scrollHeight : 0;
      this.trackScroll();
    });
  }

  async copy(turn: Turn) {
    const sources = turn.sources.map((source, index) =>
      `[${index + 1}] ${source.title} — ${location.origin}/article/${encodeURIComponent(source.slug)}`);
    let message = 'Copied';
    try {
      await navigator.clipboard.writeText([turn.answer, ...sources].join('\n'));
    } catch {
      message = 'Copy failed';
    }
    if (this.destroy.destroyed) return;
    this.feedback.set({ turn, message });
    window.clearTimeout(this.feedbackTimer);
    this.feedbackTimer = window.setTimeout(() => this.feedback.set(null), 2500);
  }
}
