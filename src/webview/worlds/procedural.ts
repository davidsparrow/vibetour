import type { ClientPrefs, DisplayMode } from '../../core/protocol';
import { TourRenderer, type RendererStats, type RenderState } from '../renderer/TourRenderer';
import { h } from '../ui/dom';
import type { World } from './World';

/** The original VibeTour stage: the procedural three.js drive, wrapped as a World. */
export class ProceduralWorld implements World {
  readonly id = 'procedural' as const;
  readonly el = h('div', { class: 'world world-procedural' });
  private readonly canvas = h('canvas', { class: 'scene-canvas', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  private renderer?: TourRenderer;

  constructor(prefs: ClientPrefs, onContextLost: () => void) {
    this.el.append(this.canvas);
    this.renderer = new TourRenderer(this.canvas, prefs);
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      onContextLost();
    });
  }

  get stats(): RendererStats {
    return this.renderer?.stats ?? { fps: 0, pixelRatio: 0, speed: 0 };
  }

  setState(state: RenderState): void {
    this.renderer?.setState(state);
  }

  setPrefs(prefs: ClientPrefs): void {
    this.renderer?.setPrefs(prefs);
  }

  setMode(mode: DisplayMode): void {
    this.renderer?.setMode(mode);
  }

  start(): void {
    this.renderer?.start();
  }

  stop(): void {
    this.renderer?.stop();
  }

  capture(): HTMLCanvasElement | undefined {
    return this.renderer?.capture();
  }

  dispose(): void {
    this.renderer?.dispose();
    this.renderer = undefined;
    this.el.remove();
  }
}
