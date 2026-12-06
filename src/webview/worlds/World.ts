import type { ClientPrefs, DisplayMode, TourSnapshot, WorldId } from '../../core/protocol';
import type { RendererStats, RenderState } from '../renderer/TourRenderer';

/**
 * A World fills the stage above the dashboard and reacts to the coding session.
 * Every world reads the same two things the procedural drive always has: the
 * RenderState (pack, progress, scene, behaviour, speed, time of day, weather)
 * and the snapshot's moments. It never receives text to show. Worlds are
 * pluggable here so a destination can be a stylised drive, a map of the real
 * road, a street-level photo drive, or something that is not a road at all.
 */
export interface World {
  readonly id: WorldId;
  /** Mounted into the stage; the world owns everything inside it. */
  readonly el: HTMLElement;
  /** What the sound and the settings page read: speed in m/s, frame rate, pixel ratio. */
  readonly stats: RendererStats;
  setState(state: RenderState): void;
  /** The whole snapshot, for cues the render state doesn't carry (stops, moments). Optional. */
  setSnapshot?(snapshot: TourSnapshot): void;
  setPrefs(prefs: ClientPrefs): void;
  setMode(mode: DisplayMode): void;
  start(): void;
  stop(): void;
  /** A frame for "Capture my workplace", or undefined when this world can't draw one. A frame world answers later. */
  capture(): HTMLCanvasElement | undefined | Promise<HTMLCanvasElement | undefined>;
  dispose(): void;
}

export interface WorldInfo {
  id: WorldId;
  label: string;
  hint: string;
  /** Needs a pack with real road geometry (`geo.route`). */
  needsGeo: boolean;
  /** Fetches from the internet while it runs. */
  network: boolean;
  /** Only a pack brings this world; it isn't a stage you pick for road packs. */
  packOnly?: boolean;
  /** Listed in Settings only once its key is pasted (or it was chosen by `?world=`): not yet verified live. */
  experimental?: boolean;
}

export const WORLDS: WorldInfo[] = [
  { id: 'procedural', label: 'Scenic drive', hint: 'The stylised 3D road: offline, every pack', needsGeo: false, network: false },
  { id: 'map', label: 'Map drive', hint: 'The real road on a 3D map; free tiles, satellite with a key', needsGeo: true, network: true },
  { id: 'street', label: 'Street photos', hint: 'Experimental: street-level photos along the real road, with your Mapillary token', needsGeo: true, network: true, experimental: true },
  { id: 'html', label: 'Pack world', hint: 'A world a pack brings with it, in its own sandboxed frame', needsGeo: false, network: false, packOnly: true },
];

export function worldInfo(id: WorldId): WorldInfo {
  return WORLDS.find((w) => w.id === id) ?? WORLDS[0];
}
