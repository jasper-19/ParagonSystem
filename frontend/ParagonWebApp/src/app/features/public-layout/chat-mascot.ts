import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';

const frames = new Map<string, number>([
  ['idle', 16], ['greeting', 12], ['listening', 10], ['thinking', 12],
  ['reading', 24], ['writing', 16], ['typing', 18], ['confused', 10],
  ['success', 10], ['sleeping', 16], ['wake-up', 20],
]);

@Component({
  selector: 'app-chat-mascot',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[class.motion-enabled]': 'motionEnabled()' },
  template: `
    @for (name of [visiblePose()]; track name) {
      <span class="sprite" [attr.data-pose]="name"
        [style.background-image]="'url(/mascot/' + name + '.png)'"
        [style.--frames]="frames.get(name)"
        [style.animation-duration.s]="name === 'idle' ? 5.778 : frames.get(name)! / 9"></span>
    }
  `,
  styles: `
    :host { display: block; flex: none; aspect-ratio: 1; }
    .sprite {
      display: block;
      width: 100%;
      height: 100%;
      image-rendering: pixelated;
      background-size: calc(var(--frames) * 100%) 100%;
      background-repeat: no-repeat;
      animation: play steps(var(--frames), jump-none) infinite;
    }
    @keyframes play { to { background-position-x: 100%; } }
    .sprite[data-pose="idle"] { animation-name: breathe; }
    @keyframes breathe {
      0% { background-position-x: 0; animation-timing-function: steps(15, end); }
      28.85%, 100% { background-position-x: 100%; }
    }
    .sprite:is([data-pose="success"], [data-pose="greeting"], [data-pose="wake-up"]) {
      animation-iteration-count: 1;
      animation-fill-mode: forwards;
    }
    @media (prefers-reduced-motion: reduce) {
      :host(:not(.motion-enabled)) .sprite { animation: none; }
    }
  `,
})
export class ChatMascot {
  readonly pose = input('idle');
  readonly motionEnabled = input(false);
  protected readonly frames = frames;
  protected readonly visiblePose = signal('idle');

  constructor() {
    // Keep the current frame visible while the next sprite sheet loads.
    effect((onCleanup) => {
      const name = this.pose();
      if (!frames.has(name) || name === 'idle' || typeof Image === 'undefined') {
        this.visiblePose.set('idle');
        return;
      }
      const sheet = new Image();
      sheet.onload = () => this.visiblePose.set(name);
      sheet.onerror = () => this.visiblePose.set('idle');
      onCleanup(() => { sheet.onload = sheet.onerror = null; });
      sheet.src = '/mascot/' + name + '.png';
    });
  }
}
