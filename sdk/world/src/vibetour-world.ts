import type { HostToWorld, WorldPrefs, WorldRenderState, WorldSnapshot, WorldToHost } from '../../../src/core/worldProtocol';
import type { DisplayMode } from '../../../src/core/protocol';
import type { JourneyPack } from '../../../src/core/packs';
import type { RendererStats } from '../../../src/core/renderState';

/**
 * The world-side half of the VibeTour world protocol, for a world page running inside a
 * VibeTour display. No dependencies; built as the global `VibeTourWorld` (sdk/world/dist) and
 * vendored into each world pack. A world calls `connect` once; the display drives it from there.
 *
 *   const vt = VibeTourWorld.connect({ onState, onSnapshot, onStart, onStop, onCapture: () => canvas });
 *   vt.sendStats({ fps, pixelRatio, speed });
 */

export interface WorldHandlers {
  /** The pack manifest, the display's prefs and mode, before anything else. */
  onInit?(init: { manifest: JourneyPack; prefs: WorldPrefs; mode: DisplayMode; protocol: number }): void;
  onState?(state: WorldRenderState): void;
  onSnapshot?(snapshot: WorldSnapshot): void;
  onPrefs?(prefs: WorldPrefs): void;
  /** `work` means: draw almost nothing (the renderer runs at 4 fps there). */
  onMode?(mode: DisplayMode): void;
  onStart?(): void;
  onStop?(): void;
  /** The canvas to hand back for "Capture my workplace", or nothing. */
  onCapture?(): HTMLCanvasElement | OffscreenCanvas | undefined;
  onDispose?(): void;
}

export interface WorldLink {
  /** At most one a second reaches the display; it reads speed (m/s) for the sound and fps for Settings. */
  sendStats(stats: RendererStats): void;
  /** A file from the pack folder, e.g. `assets/sprites.webp`, fetched by the display. */
  asset(path: string): Promise<Blob>;
  /** Tell the display something went wrong; it may fall back to the scenic drive. */
  error(message: string): void;
  readonly protocol: number;
  readonly manifest: JourneyPack | undefined;
}

const PROTOCOL = 1;

export function connect(handlers: WorldHandlers): WorldLink {
  const parent = window.parent;
  let manifest: JourneyPack | undefined;
  let lastStatsAt = 0;
  let nextAsset = 1;
  const assets = new Map<number, { resolve: (b: Blob) => void; reject: (e: Error) => void }>();
  const post = (msg: WorldToHost, transfer?: Transferable[]) => {
    if (transfer) parent.postMessage(msg, '*', transfer);
    else parent.postMessage(msg, '*');
  };

  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== parent) return;
    const m = e.data as HostToWorld | undefined;
    if (!m || typeof m !== 'object' || m.vt !== 'host') return;
    switch (m.t) {
      case 'init':
        if (m.v < PROTOCOL) {
          post({ vt: 'world', t: 'error', message: `this world needs world protocol ${PROTOCOL}; the display speaks ${m.v}` });
          return;
        }
        manifest = m.manifest;
        handlers.onInit?.({ manifest: m.manifest, prefs: m.prefs, mode: m.mode, protocol: m.v });
        break;
      case 'state':
        handlers.onState?.(m.state);
        break;
      case 'snapshot':
        handlers.onSnapshot?.(m.snapshot);
        break;
      case 'prefs':
        handlers.onPrefs?.(m.prefs);
        break;
      case 'mode':
        handlers.onMode?.(m.mode);
        break;
      case 'start':
        handlers.onStart?.();
        break;
      case 'stop':
        handlers.onStop?.();
        break;
      case 'capture': {
        const source = handlers.onCapture?.();
        if (!source) {
          post({ vt: 'world', t: 'frame', id: m.id, bitmap: null });
          break;
        }
        createImageBitmap(source).then(
          (bitmap) => post({ vt: 'world', t: 'frame', id: m.id, bitmap }, [bitmap]),
          () => post({ vt: 'world', t: 'frame', id: m.id, bitmap: null }),
        );
        break;
      }
      case 'asset': {
        const waiting = assets.get(m.id);
        assets.delete(m.id);
        if (!waiting) break;
        if (m.data) waiting.resolve(new Blob([m.data], { type: m.type ?? 'application/octet-stream' }));
        else waiting.reject(new Error('asset not found'));
        break;
      }
      case 'dispose':
        handlers.onDispose?.();
        break;
    }
  });

  post({ vt: 'world', t: 'ready', v: PROTOCOL });

  return {
    protocol: PROTOCOL,
    get manifest() {
      return manifest;
    },
    sendStats(stats) {
      const now = performance.now();
      if (now - lastStatsAt < 1000) return;
      lastStatsAt = now;
      post({ vt: 'world', t: 'stats', stats: { fps: Math.round(stats.fps), pixelRatio: stats.pixelRatio, speed: stats.speed } });
    },
    asset(path) {
      return new Promise<Blob>((resolve, reject) => {
        const id = nextAsset++;
        assets.set(id, { resolve, reject });
        post({ vt: 'world', t: 'asset', id, path });
        setTimeout(() => {
          if (assets.delete(id)) reject(new Error('asset timed out'));
        }, 15000);
      });
    },
    error(message) {
      post({ vt: 'world', t: 'error', message: String(message).slice(0, 500) });
    },
  };
}
