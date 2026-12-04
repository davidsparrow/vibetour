import type { Behavior } from './motion';
import type { EnvParams, JourneyPack, TimeOfDay, Weather } from './packs';

/**
 * What a display tells its world to draw, four times a second: the journey, where it is, the
 * light and weather, and how the car moves. Every world, compiled in or loaded from a pack,
 * reads this; the sandboxed HTML worlds get it without the pack object (see worldProtocol.ts).
 */
export interface RenderState {
  pack: JourneyPack;
  /** Changes when the journey/variant changes, forcing a fresh world. */
  worldKey: string;
  /** The journey's variant: a theme for worlds that have them. */
  variantId?: string;
  seed: number;
  timeOfDay: TimeOfDay;
  arrivalTimeOfDay?: TimeOfDay;
  weather: Weather;
  skyTint?: string;
  progress: number;
  sceneKey: string;
  env: EnvParams;
  behavior: Behavior;
  targetSpeed: number;
}

/** What the sound and the settings page read from a world: speed in m/s, frame rate, pixel ratio. */
export interface RendererStats {
  fps: number;
  pixelRatio: number;
  speed: number;
}
