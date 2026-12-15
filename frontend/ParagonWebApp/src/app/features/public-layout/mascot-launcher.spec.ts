import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { MascotLauncher } from './mascot-launcher';

describe('MascotLauncher', () => {
  let fixture: ComponentFixture<MascotLauncher>;

  function render() {
    fixture = TestBed.createComponent(MascotLauncher);
    fixture.detectChanges();
    fixture.detectChanges(); // Reflect the browser preferences loaded after first render.
  }

  function button(label: string): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector(`button[aria-label="${label}"]`);
  }

  function state() {
    fixture.detectChanges();
    return button('Ask PARAGON')?.dataset['state'];
  }

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({ imports: [MascotLauncher] });
    render();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it('greets once for five seconds and remembers the visit across sessions', () => {
    const greeting = 'Hi! Ask me about PARAGON.';
    expect(state()).toBe('greeting');
    vi.advanceTimersByTime(4999);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(greeting);
    vi.advanceTimersByTime(1);
    expect(state()).toBe('idle');
    expect(fixture.nativeElement.textContent).not.toContain(greeting);
    fixture.destroy();
    sessionStorage.clear();
    render();
    expect(state()).toBe('idle');
    expect(fixture.nativeElement.textContent).not.toContain(greeting);
  });

  it('replays the wave and remembers opt-in motion for the session', () => {
    vi.advanceTimersByTime(6000);
    button('Play mascot animations')!.click();
    expect(state()).toBe('greeting');
    fixture.destroy();
    render();
    expect(button('Pause mascot animations')).toBeTruthy();
    button('Pause mascot animations')!.click();
    fixture.detectChanges();
    expect(button('Play mascot animations')).toBeTruthy();
  });

  it('keeps the mascot hidden across remounts until the reader restores it', () => {
    button('Hide mascot')!.click();
    fixture.detectChanges();
    expect(button('Ask PARAGON')).toBeNull();
    expect(document.activeElement).toBe(button('Restore mascot'));
    fixture.destroy();
    render();
    expect(button('Ask PARAGON')).toBeNull();
    button('Restore mascot')!.click();
    fixture.detectChanges();
    expect(button('Ask PARAGON')).toBeTruthy();
    expect(button('Restore mascot')).toBeNull();
    expect(document.activeElement).toBe(button('Ask PARAGON'));
    fixture.destroy();
    render();
    expect(button('Ask PARAGON')).toBeTruthy();
  });

  it('restarts the inactivity clock on activity and wakes on the next pointer interaction', () => {
    vi.advanceTimersByTime(40_000);
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(59_999);
    expect(state()).toBe('idle');
    vi.advanceTimersByTime(1);
    expect(state()).toBe('sleeping');
    window.dispatchEvent(new Event('pointerdown'));
    expect(state()).toBe('wake-up');
    vi.advanceTimersByTime(3000);
    expect(state()).toBe('idle');
  });
});
