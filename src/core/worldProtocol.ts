import type { ActivityState } from './activity';
import type { AlertKind } from './attention';
import type { AgentAsk } from './events';
import type { Moment } from './moments';
import type { Behavior, JourneyPhase, StopReason } from './motion';
import type { EnvParams, JourneyPack, SceneKind, TimeOfDay, Weather } from './packs';
import type { ClientPrefs, DisplayMode, Gear, TourSnapshot } from './protocol';
import type { RenderState, RendererStats } from './renderState';

/**
 * The contract between a display and a world loaded from a pack: an HTML page running in a
 * sandboxed iframe (`sandbox="allow-scripts"`, no same-origin), driven over postMessage.
 *
 * The world hears what the compiled-in worlds hear, and nothing a stranger's page should not:
 * no file names, no diagnostics text, no pull-request titles, no agent words, no keys. Both
 * sides tag their messages (`vt: 'host'` and `vt: 'world'`) so neither can be mistaken for the
 * display's own host messages. The world-side helper (sdk/world) speaks this for authors.
 */

/** Bumped only when a field is renamed or removed; adding optional fields never bumps it. */
export const WORLD_PROTOCOL = 1;

/** What a world may know about the journey: where it is and what the light is like. */
export interface WorldJourney {
  progress: number;
  phase: JourneyPhase;
  scene: { index: number; kind: SceneKind };
  variantId: string;
  timeOfDay: TimeOfDay;
  arrivalTimeOfDay?: TimeOfDay;
  weather: Weather;
  /** Milliseconds of productive work and of travel so far: what a world "builds towards something" from. */
  productiveMs: number;
  travelMs: number;
}

export interface WorldSnapshot {
  at: number;
  journey: WorldJourney | null;
  motion: {
    behavior: Behavior;
    targetSpeed: number;
    stopped: boolean;
    stopReason?: StopReason;
    hazard: boolean;
  };
  activity: {
    state: ActivityState;
    gear: Gear;
    devActivity: number;
    agentActivity: number;
    agentsWorking: number;
    toolCalls: number;
    errorIntensity: number;
    warning: boolean;
    reviewing: boolean;
    /** How full the agent's context window is, 0 to 1, or null when unknown. */
    context: number | null;
    waitingAsk?: AgentAsk;
    compacting: boolean;
  };
  moments: Moment[];
  /** The kinds of alert that hold right now, most urgent first; never their text. */
  alerts: AlertKind[];
  diagnostics: { errors: number; warnings: number };
  /** Agents the display knows about, by status only. */
  agents: { working: number; waiting: number; blocked: number; total: number };
  results: { test?: 'pass' | 'fail'; build?: 'pass' | 'fail'; lint?: 'pass' | 'fail' };
}

/** The display settings a world honours. Keys and the radio stay on the display. */
export type WorldPrefs = Pick<ClientPrefs, 'reducedMotion' | 'staticScenery' | 'noCameraMotion' | 'noWeather' | 'highContrast' | 'fps' | 'lowGpu'>;

/** The render state without the pack object: the world has its own manifest from `init`. */
export type WorldRenderState = Omit<RenderState, 'pack' | 'env'> & { packId: string; cruiseSpeed: number; env: EnvParams };

export type HostToWorld = { vt: 'host' } & (
  | { t: 'init'; v: number; manifest: JourneyPack; prefs: WorldPrefs; mode: DisplayMode }
  | { t: 'state'; state: WorldRenderState }
  | { t: 'snapshot'; snapshot: WorldSnapshot }
  | { t: 'prefs'; prefs: WorldPrefs }
  | { t: 'mode'; mode: DisplayMode }
  | { t: 'start' }
  | { t: 'stop' }
  | { t: 'capture'; id: number }
  /** The bytes of a file the world asked for from its own pack folder. `data` is undefined when it isn't there. */
  | { t: 'asset'; id: number; data?: ArrayBuffer; type?: string }
  | { t: 'dispose' }
);

export type WorldToHost = { vt: 'world' } & (
  | { t: 'ready'; v: number }
  | { t: 'stats'; stats: RendererStats }
  | { t: 'frame'; id: number; bitmap: ImageBitmap | null }
  | { t: 'asset'; id: number; path: string }
  | { t: 'error'; message: string }
);

export function isWorldToHost(raw: unknown): raw is WorldToHost {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  if (m.vt !== 'world') return false;
  switch (m.t) {
    case 'ready':
      return typeof m.v === 'number';
    case 'stats': {
      const s = m.stats as Record<string, unknown> | undefined;
      return !!s && typeof s.fps === 'number' && typeof s.pixelRatio === 'number' && typeof s.speed === 'number';
    }
    case 'frame':
      return typeof m.id === 'number';
    case 'asset':
      return typeof m.id === 'number' && typeof m.path === 'string';
    case 'error':
      return typeof m.message === 'string';
    default:
      return false;
  }
}

export function isHostToWorld(raw: unknown): raw is HostToWorld {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  return m.vt === 'host' && typeof m.t === 'string';
}

/** A world may load a page's worth of asset bytes per request, no more. */
export const WORLD_ASSET_MAX_BYTES = 16 * 1024 * 1024;

/** What crosses into the frame: the snapshot with every word about the project removed. */
export function toWorldSnapshot(s: TourSnapshot): WorldSnapshot {
  const j = s.journey;
  const agents = s.ide.agents;
  const count = (status: string) => agents.filter((a) => a.status === status).length;
  const verdict = (k: 'test' | 'build' | 'lint'): 'pass' | 'fail' | undefined => {
    const r = s.ide.results[k];
    if (!r) return undefined;
    return r.ok ? 'pass' : 'fail';
  };
  return {
    at: s.at,
    journey: j
      ? {
          progress: j.progress,
          phase: j.phase,
          scene: { index: j.scene.index, kind: j.scene.kind },
          variantId: j.variantId,
          timeOfDay: j.timeOfDay,
          arrivalTimeOfDay: j.arrivalTimeOfDay,
          weather: j.weather,
          productiveMs: j.productiveMs,
          travelMs: j.travelMs,
        }
      : null,
    motion: {
      behavior: s.motion.behavior,
      targetSpeed: s.motion.targetSpeed,
      stopped: s.motion.stopped,
      stopReason: s.motion.stopReason,
      hazard: s.motion.hazard,
    },
    activity: {
      state: s.activity.state,
      gear: s.activity.gear,
      devActivity: s.activity.devActivity,
      agentActivity: s.activity.agentActivity,
      agentsWorking: s.activity.agentsWorking,
      toolCalls: s.activity.toolCalls,
      errorIntensity: s.activity.errorIntensity,
      warning: s.activity.warning,
      reviewing: s.activity.reviewing,
      context: s.activity.context,
      waitingAsk: s.activity.waitingAsk,
      compacting: agents.some((a) => a.compacting === true),
    },
    moments: [...s.moments],
    alerts: s.attention.map((a) => a.kind),
    diagnostics: { errors: s.ide.diagnostics.errors, warnings: s.ide.diagnostics.warnings },
    agents: { working: count('working') + count('tool'), waiting: count('waiting'), blocked: count('error'), total: agents.length },
    results: { test: verdict('test'), build: verdict('build'), lint: verdict('lint') },
  };
}

export function toWorldPrefs(p: ClientPrefs): WorldPrefs {
  return {
    reducedMotion: p.reducedMotion,
    staticScenery: p.staticScenery,
    noCameraMotion: p.noCameraMotion,
    noWeather: p.noWeather,
    highContrast: p.highContrast,
    fps: p.fps,
    lowGpu: p.lowGpu,
  };
}

export function toWorldRenderState(st: RenderState): WorldRenderState {
  const { pack, ...rest } = st;
  return { ...rest, packId: pack.id, cruiseSpeed: pack.cruiseSpeed };
}
