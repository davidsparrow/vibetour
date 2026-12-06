import { Route } from '../../../core/geo';
import type { ClientPrefs, DisplayMode, TourSnapshot } from '../../../core/protocol';
import { mapillaryImagesUrl, parseMapillaryImage, planStreetFrames, splitBbox, type StreetFrame, type StreetImage } from '../../../core/street';
import type { RendererStats, RenderState } from '../../renderer/TourRenderer';
import { h, text } from '../../ui/dom';
import type { World } from '../World';

/**
 * The street photo drive: street-level photos along the real road, from
 * Mapillary, paced by the journey. Honest about being photographs: each frame
 * holds, pushes in a little, and dissolves to the next as the car passes where
 * it was taken. Stops hold the frame. Needs the viewer's own Mapillary client
 * token (Settings › World). A spike: it proves or disproves photoreal without
 * footage.
 */

/** How far ahead to have photos planned, and when to fetch the next stretch. */
const WINDOW_M = 2500;
const REFILL_AT_M = 900;
/** Don't swap frames faster than this, even on a dense sequence. */
const MIN_HOLD_S = 0.7;
const FADE_MS = 650;

type Status = 'no-token' | 'loading' | 'ok' | 'empty' | 'error';

export class StreetWorld implements World {
  readonly id = 'street' as const;
  readonly el = h('div', { class: 'world world-street' });
  private readonly layers = [h('div', { class: 'street-frame' }), h('div', { class: 'street-frame' })];
  private readonly tint = h('div', { class: 'world-tint', 'aria-hidden': 'true' });
  private readonly note = h('div', { class: 'world-note' });
  private readonly credit = h('a', { class: 'world-credit', target: '_blank', rel: 'noopener noreferrer', href: 'https://www.mapillary.com/' }, 'Photos © Mapillary contributors · CC BY-SA 4.0');
  private front = 0;

  private prefs: ClientPrefs;
  private mode: DisplayMode = 'tour';
  private state?: RenderState;
  private snapshot?: TourSnapshot;
  private route?: Route;
  private routeKey = '';

  private frames: StreetFrame[] = [];
  private plannedTo = 0;
  private fetching = false;
  private readonly seen = new Set<string>();
  private readonly images: StreetImage[] = [];
  private shown?: StreetFrame;
  private shownAt = 0;

  private d = 0;
  private target = 0;
  private v = 0;
  private running = false;
  private raf = 0;
  private last = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsAt = 0;
  private readonly onVisibility = () => (document.hidden ? this.pause() : this.resume());

  constructor(prefs: ClientPrefs) {
    this.prefs = prefs;
    this.el.append(...this.layers, this.tint, this.note, this.credit);
    this.layers[0].classList.add('show');
    document.addEventListener('visibilitychange', this.onVisibility);
    this.setStatus(this.token ? 'loading' : 'no-token');
  }

  private get token(): string | undefined {
    return this.prefs.worldKeys.mapillary?.trim() || undefined;
  }

  private setStatus(s: Status, detail?: string): void {
    const msg: Record<Status, string> = {
      'no-token': 'Street photos need a Mapillary client token. Settings › World.',
      loading: '',
      ok: '',
      empty: 'No street photos on this stretch of road yet.',
      error: detail ? `Mapillary: ${detail}` : 'Mapillary could not be reached.',
    };
    text(this.note, msg[s]);
    this.el.classList.toggle('has-note', !!msg[s]);
  }

  // ------------------------------------------------------------------ world

  get stats(): RendererStats {
    return { fps: this.fps, pixelRatio: window.devicePixelRatio || 1, speed: this.v };
  }

  setState(state: RenderState): void {
    const prev = this.state;
    this.state = state;
    const geo = state.pack.geo?.route;
    if (!geo) return;
    const key = `${state.pack.id}:${geo.length}`;
    if (key !== this.routeKey) {
      this.routeKey = key;
      this.route = new Route(geo);
      this.reset();
    }
    if (!this.route) return;
    this.target = this.route.distanceFor(state.progress);
    if (!prev || prev.worldKey !== state.worldKey || this.target < this.d - 400) {
      this.d = this.target;
      this.v = 0;
      this.frames = this.frames.filter((f) => f.along >= this.d - 50);
      if (!this.frames.length) this.plannedTo = this.d;
    }
    const tod = state.timeOfDay;
    this.el.dataset.tod = tod;
    this.el.dataset.weather = this.prefs.noWeather ? 'clear' : state.weather;
    void this.ensurePlanned();
  }

  private reset(): void {
    this.frames = [];
    this.images.length = 0;
    this.seen.clear();
    this.plannedTo = 0;
    this.shown = undefined;
  }

  setSnapshot(snapshot: TourSnapshot): void {
    this.snapshot = snapshot;
  }

  setPrefs(prefs: ClientPrefs): void {
    const hadToken = this.token;
    this.prefs = prefs;
    if (this.token !== hadToken) {
      this.reset();
      this.plannedTo = this.d;
      this.setStatus(this.token ? 'loading' : 'no-token');
      void this.ensurePlanned();
    }
  }

  setMode(mode: DisplayMode): void {
    this.mode = mode;
    if (mode === 'work') this.pause();
    else this.resume();
  }

  start(): void {
    this.running = true;
    this.resume();
  }

  stop(): void {
    this.running = false;
    this.pause();
  }

  private pause(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private resume(): void {
    if (!this.running || this.raf || document.hidden || this.mode === 'work') return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  capture(): HTMLCanvasElement | undefined {
    // Photos come from another origin without CORS headers for canvases: nothing to draw.
    return undefined;
  }

  dispose(): void {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.el.remove();
  }

  // --------------------------------------------------------------- fetching

  /** Keeps frames planned for the next stretch of road, fetching Mapillary as the car advances. */
  private async ensurePlanned(): Promise<void> {
    const route = this.route;
    const token = this.token;
    if (!route || !token || this.fetching) return;
    if (this.plannedTo >= route.length || this.plannedTo - this.d > REFILL_AT_M) return;
    const from = Math.max(0, Math.min(this.plannedTo, this.d));
    const to = Math.min(route.length, from + WINDOW_M);
    this.fetching = true;
    try {
      const boxes = splitBbox(route.bbox(from, to, 60));
      const fresh: StreetImage[] = [];
      for (const box of boxes) {
        const res = await fetch(mapillaryImagesUrl(box, token), { headers: { accept: 'application/json' } });
        if (!res.ok) {
          this.setStatus('error', res.status === 401 || res.status === 403 ? 'the token was refused' : res.status === 429 ? 'rate limit, trying again later' : `HTTP ${res.status}`);
          this.plannedTo = Math.max(this.plannedTo, this.d);
          return;
        }
        const body = (await res.json()) as { data?: unknown[] };
        for (const raw of body.data ?? []) {
          const img = parseMapillaryImage(raw);
          if (img && !this.seen.has(img.id)) {
            this.seen.add(img.id);
            fresh.push(img);
            this.images.push(img);
          }
        }
      }
      const planned = planStreetFrames(route, this.images, from, to, { large: !this.prefs.lowGpu && window.innerWidth > 1400 });
      const known = new Set(this.frames.map((f) => f.id));
      for (const f of planned) if (!known.has(f.id) && f.along >= this.d - 20) this.frames.push(f);
      this.frames.sort((a, b) => a.along - b.along);
      this.plannedTo = to;
      this.setStatus(this.frames.length ? 'ok' : 'empty');
      this.prefetch();
    } catch (err) {
      this.setStatus('error', err instanceof Error && err.message ? err.message : undefined);
      this.plannedTo = Math.max(this.plannedTo, this.d);
    } finally {
      this.fetching = false;
    }
  }

  /** Warms the browser cache for the next few frames. */
  private prefetch(): void {
    const next = this.frames.filter((f) => f.along >= this.d).slice(0, 4);
    for (const f of next) {
      const im = new Image();
      im.decoding = 'async';
      im.src = f.url;
    }
  }

  // ------------------------------------------------------------------ frame

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.running) return;
    const dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.tick(dt, now);
    this.fpsFrames++;
    if (now - this.fpsAt > 1000) {
      this.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsAt));
      this.fpsFrames = 0;
      this.fpsAt = now;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private tick(dt: number, now: number): void {
    const st = this.state;
    const route = this.route;
    if (!st || !route) return;
    const stopped = this.snapshot?.motion.stopped ?? ['scenic-stop', 'pull-over', 'arrived', 'parked'].includes(st.behavior);
    const cruise = st.pack.cruiseSpeed;
    const gap = this.target - this.d;
    let want = 0;
    // Close the gap to the journey's position: at road speed normally, faster after a long time
    // hidden (the journey kept going), never creeping when the journey itself is paused.
    if (!stopped && gap > 0.5) want = Math.min(gap > 1200 ? gap / 4 : cruise * Math.max(0.35, st.targetSpeed) * 1.6, Math.max(cruise * 0.25, gap / 6));
    this.v += Math.max(-10 * dt, Math.min(5 * dt, want - this.v));
    if (this.v < 0.05 && want === 0) this.v = 0;
    this.d = Math.min(this.target, this.d + this.v * dt);
    this.el.classList.toggle('car-moving', this.v > 0.2);

    if (this.plannedTo - this.d < REFILL_AT_M) void this.ensurePlanned();

    // The latest frame the car has passed; never more than one swap per MIN_HOLD_S.
    let next: StreetFrame | undefined;
    for (const f of this.frames) {
      if (f.along <= this.d + 2) next = f;
      else break;
    }
    if (!next && !this.shown && this.frames.length) next = this.frames[0];
    if (next && next !== this.shown && (now - this.shownAt) / 1000 >= MIN_HOLD_S) this.show(next, now);
    // Forget frames well behind us.
    if (this.frames.length > 300) this.frames = this.frames.filter((f) => f.along >= this.d - 100);
  }

  private show(frame: StreetFrame, now: number): void {
    const back = 1 - this.front;
    const el = this.layers[back];
    el.style.backgroundImage = `url("${frame.url}")`;
    el.style.transition = 'none';
    el.style.transform = 'scale(1)';
    // Ken Burns: a slow push over the time the frame is likely to hold.
    requestAnimationFrame(() => {
      el.style.transition = `opacity ${FADE_MS}ms ease, transform ${this.prefs.reducedMotion ? 0 : 6000}ms linear`;
      el.style.transform = this.prefs.reducedMotion || this.prefs.noCameraMotion ? 'scale(1)' : 'scale(1.06)';
      el.classList.add('show');
      this.layers[this.front].classList.remove('show');
      this.front = back;
    });
    this.shown = frame;
    this.shownAt = now;
    this.credit.setAttribute('href', `https://www.mapillary.com/app/?pKey=${encodeURIComponent(frame.id)}`);
    this.prefetch();
  }
}
