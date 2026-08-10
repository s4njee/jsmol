/*
 * Minimal type declarations for postfx.js (plain JS, copied from astar).
 * The composer is framework-agnostic: it wraps a three renderer + scene +
 * camera with a postprocessing EffectComposer.
 */
export class FxComposer {
  constructor(
    renderer: unknown,
    scene: unknown,
    camera: unknown,
    options?: { bloomEnabled?: boolean; scanlinesDefault?: boolean; now?: () => number },
  );
  /** Apply a shared-effects hotkey action; returns a status description. */
  applyAction(action: string): string;
  /** Start/Stop the hue cycle; stopping saves the current hue. Returns a status. */
  toggleHue(): string;
  /** Reset the hue cycle and any pinned color back to normal. Returns a status. */
  restartHue(): string;
  /** Where the start/stop machine is: 'off' | 'cycling' | 'saved'. */
  getHueMode(): 'off' | 'cycling' | 'saved';
  /** Fire a transient glitch burst. */
  triggerGlitch(): void;
  isEnabled(name: string): boolean;
  /** Composite the scene with the enabled passes. */
  render(deltaTime: number): void;
  resize(width: number, height: number): void;
}
