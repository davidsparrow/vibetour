import type { DisplayMode } from '../../../core/protocol';
import type { RendererStats } from '../../../core/renderState';
import { isWorldToHost, WORLD_PROTOCOL, type HostToWorld, type WorldToHost } from '../../../core/worldProtocol';

/**
 * The display's half of the world protocol, with no DOM in it: what to send a world and when,
 * what to make of what comes back, and when to give it up. FrameWorld owns the iframe and feeds
 * this; the tests feed it by hand.
 */

export interface LinkPort {
  post(msg: HostToWorld, transfer?: Transferable[]): void;
}

export interface LinkHooks {
  onStats?(stats: RendererStats): void;
  /** The world asked for a file from its pack; answer with `deliverAsset`. */
  onAsset?(id: number, path: string): void;
  /** The world is given up: it never said ready, speaks another protocol, or went silent. */
  onFault(reason: FaultReason, detail?: string): void;
  now?(): number;
}

export type FaultReason = 'no-ready' | 'protocol' | 'silent' | 'error';

/** How long a world has to say `ready` after its page is set. */
export const READY_TIMEOUT_MS = 8000;
/** A started, visible world that sends no stats for this long is taken as hung. */
export const SILENT_MS = 6000;
/** In Work Mode a world may draw this many frames a second before the display stops it. */
export const WORK_FPS_MAX = 8;
export const WORK_FPS_PATIENCE_MS = 5000;

const COALESCED = new Set<HostToWorld['t']>(['state', 'snapshot', 'prefs', 'mode']);

export class FrameLink {
  state: 'loading' | 'ready' | 'dead' = 'loading';
  private readonly queue: HostToWorld[] = [];
  private lastStats: RendererStats = { fps: 0, pixelRatio: 0, speed: 0 };
  private lastStatsAt = 0;
  private readonly openedAt: number;
  private started = false;
  private visible = true;
  private mode: DisplayMode = 'tour';
  private workBusySince = 0;
  private stoppedForWork = false;
  private nextCapture = 1;
  private readonly captures = new Map<number, { resolve: (b: ImageBitmap | null) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private readonly port: LinkPort,
    private readonly hooks: LinkHooks,
  ) {
    this.openedAt = this.now();
  }

  get stats(): RendererStats {
    return this.lastStats;
  }

  private now(): number {
    return this.hooks.now ? this.hooks.now() : performance.now();
  }

  /** Queues until the world is ready; the newest state, snapshot, prefs and mode replace older ones. */
  send(msg: HostToWorld): void {
    if (this.state === 'dead') return;
    if (msg.t === 'start') this.started = true;
    if (msg.t === 'stop') this.started = false;
    if (msg.t === 'mode') {
      this.mode = msg.mode;
      this.workBusySince = 0;
      if (this.stoppedForWork && msg.mode !== 'work') {
        this.stoppedForWork = false;
        if (this.started) this.post({ vt: 'host', t: 'start' });
      }
    }
    if (this.state === 'loading') {
      if (COALESCED.has(msg.t)) {
        const i = this.queue.findIndex((q) => q.t === msg.t);
        if (i >= 0) this.queue.splice(i, 1);
      }
      this.queue.push(msg);
      return;
    }
    if (msg.t === 'start' && this.stoppedForWork) return;
    this.post(msg);
  }

  private post(msg: HostToWorld, transfer?: Transferable[]): void {
    try {
      this.port.post(msg, transfer);
    } catch {
      /* a frame that is gone */
    }
  }

  /** Something arrived from the frame's window. */
  receive(raw: unknown): void {
    if (this.state === 'dead' || !isWorldToHost(raw)) return;
    const m: WorldToHost = raw;
    switch (m.t) {
      case 'ready':
        if (this.state !== 'loading') return;
        if (m.v > WORLD_PROTOCOL) return this.fault('protocol', `the world speaks protocol ${m.v}; this display speaks ${WORLD_PROTOCOL}`);
        this.state = 'ready';
        this.lastStatsAt = this.now();
        for (const q of this.queue.splice(0)) this.post(q);
        break;
      case 'stats':
        this.lastStats = m.stats;
        this.lastStatsAt = this.now();
        this.hooks.onStats?.(m.stats);
        break;
      case 'frame': {
        const waiting = this.captures.get(m.id);
        if (!waiting) return;
        this.captures.delete(m.id);
        clearTimeout(waiting.timer);
        waiting.resolve(m.bitmap ?? null);
        break;
      }
      case 'asset':
        this.hooks.onAsset?.(m.id, m.path);
        break;
      case 'error':
        this.fault('error', m.message);
        break;
    }
  }

  deliverAsset(id: number, data: ArrayBuffer | undefined, type?: string): void {
    if (this.state === 'dead') return;
    this.post({ vt: 'host', t: 'asset', id, data, type }, data ? [data] : undefined);
  }

  capture(timeoutMs = 1500): Promise<ImageBitmap | null> {
    if (this.state !== 'ready') return Promise.resolve(null);
    const id = this.nextCapture++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.captures.delete(id);
        resolve(null);
      }, timeoutMs);
      this.captures.set(id, { resolve, timer });
      this.post({ vt: 'host', t: 'capture', id });
    });
  }

  /** The page went out of or came back into view: the world should not draw while hidden. */
  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    if (this.state !== 'ready' || !this.started) return;
    this.post({ vt: 'host', t: visible ? 'start' : 'stop' });
    if (visible) this.lastStatsAt = this.now();
  }

  /** Called about once a second: the ready timeout, the silence watch and the Work Mode budget. */
  tick(): void {
    if (this.state === 'dead') return;
    const now = this.now();
    if (this.state === 'loading') {
      if (now - this.openedAt > READY_TIMEOUT_MS) this.fault('no-ready');
      return;
    }
    if (!this.started || !this.visible || this.stoppedForWork) return;
    if (now - this.lastStatsAt > SILENT_MS) return this.fault('silent');
    if (this.mode === 'work' && this.lastStats.fps > WORK_FPS_MAX) {
      if (!this.workBusySince) this.workBusySince = now;
      else if (now - this.workBusySince > WORK_FPS_PATIENCE_MS) {
        this.stoppedForWork = true;
        this.post({ vt: 'host', t: 'stop' });
      }
    } else this.workBusySince = 0;
  }

  dispose(): void {
    if (this.state !== 'dead') this.post({ vt: 'host', t: 'dispose' });
    this.state = 'dead';
    for (const c of this.captures.values()) {
      clearTimeout(c.timer);
      c.resolve(null);
    }
    this.captures.clear();
  }

  private fault(reason: FaultReason, detail?: string): void {
    if (this.state === 'dead') return;
    this.state = 'dead';
    this.hooks.onFault(reason, detail);
  }
}
