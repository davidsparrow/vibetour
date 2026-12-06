import type { TimeOfDay } from '../../../core/packs';
import type { ClientPrefs, DisplayMode, TourSnapshot } from '../../../core/protocol';
import type { RendererStats, RenderState } from '../../renderer/TourRenderer';
import { h } from '../../ui/dom';
import type { World } from '../World';

/**
 * The Widget Factory: a world that is not a tour. Raw stock comes off a truck
 * at the receiving dock, rides a belt through the press, the assembly arms,
 * the paint booth, inspection and packing, and ships out of the other end.
 * The line keeps time with the session: the belt runs at the journey's speed
 * and halts when the car would stop; the arms work when agents work; sparks
 * fly with tool calls; the scanner sweeps while tests run; a bad part drops
 * into the reject chute while problems are open; the truck fills with the
 * journey's progress and pulls out on arrival. A wall lamp is the only
 * attention cue: amber when someone is waiting for you, red when blocked.
 *
 * A first clip-art mock of the vibe-worlds direction, drawn on a 2D canvas so
 * it runs anywhere. Themes come from the pack's variants: the same line can
 * make nuts and bolts or skateboards.
 */

const W = 1600;
const H = 900;
const BELT_Y = 560;
const BELT_X0 = 270;
const BELT_X1 = 1330;
const FLOOR_Y = 640;
const SPAWN_EVERY = 150;
const BATCH = 24;

type Theme = 'nuts-bolts' | 'skateboards';

interface Item {
  x: number;
  /** 0 raw, 1 stamped, 2 assembled, 3 painted, 4 boxed. */
  stage: number;
  bad: boolean;
  /** Falling into the reject chute. */
  fallY: number;
  /** Lifted into the truck. */
  lift: number;
}

interface Station {
  x: number;
  stage: number;
}

const STATIONS: Station[] = [
  { x: 480, stage: 1 },
  { x: 700, stage: 2 },
  { x: 900, stage: 3 },
  { x: 1080, stage: 3 },
  { x: 1230, stage: 4 },
];

const WINDOW_SKY: Record<TimeOfDay, [string, string]> = {
  dawn: ['#8fa0cf', '#f4c39c'],
  morning: ['#9cc4ee', '#e8eef6'],
  day: ['#86b5ec', '#dbe7f3'],
  golden: ['#8e9ccc', '#ffc27a'],
  sunset: ['#6d6fa8', '#ff9a6a'],
  dusk: ['#39406e', '#a98fb5'],
  night: ['#0d1330', '#1d2750'],
};

export class FactoryWorld implements World {
  readonly id = 'factory' as const;
  readonly el = h('div', { class: 'world world-factory' });
  private readonly canvas = h('canvas', { class: 'scene-canvas', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private prefs: ClientPrefs;
  private mode: DisplayMode = 'tour';
  private state?: RenderState;
  private snapshot?: TourSnapshot;
  private theme: Theme = 'nuts-bolts';

  private items: Item[] = [];
  private travelled = 0;
  private sinceSpawn = 0;
  private v = 0;
  private time = 0;
  private press = 0;
  private pressHit = 0;
  private scan = 0;
  private sparks: Array<{ x: number; y: number; vx: number; vy: number; life: number }> = [];
  private loaded = 0;
  private truckOut = 0;
  private lamp = 0;

  private running = false;
  private raf = 0;
  private last = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsAt = 0;
  private readonly resizeObserver?: ResizeObserver;
  private readonly onVisibility = () => (document.hidden ? this.pause() : this.resume());

  constructor(prefs: ClientPrefs) {
    this.prefs = prefs;
    this.el.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => this.resize());
    this.resizeObserver?.observe(this.el);
    document.addEventListener('visibilitychange', this.onVisibility);
    // A few parts already on the line, so the first frame isn't an empty belt.
    for (let i = 0; i < 7; i++) this.items.push({ x: BELT_X0 + i * SPAWN_EVERY, stage: 0, bad: false, fallY: 0, lift: 0 });
    for (const it of this.items) it.stage = STATIONS.filter((s) => s.x < it.x).reduce((m, s) => Math.max(m, s.stage), 0);
  }

  get stats(): RendererStats {
    return { fps: this.fps, pixelRatio: window.devicePixelRatio || 1, speed: this.v * (this.state?.pack.cruiseSpeed ?? 12) };
  }

  setState(state: RenderState): void {
    const prev = this.state;
    this.state = state;
    this.theme = state.variantId === 'skateboards' ? 'skateboards' : 'nuts-bolts';
    if (!prev || prev.worldKey !== state.worldKey) {
      this.loaded = Math.round(state.progress * BATCH);
      this.truckOut = 0;
    }
  }

  setSnapshot(snapshot: TourSnapshot): void {
    this.snapshot = snapshot;
  }

  setPrefs(prefs: ClientPrefs): void {
    this.prefs = prefs;
  }

  setMode(mode: DisplayMode): void {
    this.mode = mode;
    if (mode === 'work') this.pause();
    else this.resume();
  }

  start(): void {
    this.running = true;
    this.resize();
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
    return this.canvas;
  }

  dispose(): void {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver?.disconnect();
    this.el.remove();
  }

  private resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1) * (this.prefs.lowGpu ? 0.75 : 1);
    this.canvas.width = Math.max(1, Math.round(this.el.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(this.el.clientHeight * dpr));
  }

  // ------------------------------------------------------------------ frame

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.running) return;
    const dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.tick(dt);
    this.draw();
    this.fpsFrames++;
    if (now - this.fpsAt > 1000) {
      this.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsAt));
      this.fpsFrames = 0;
      this.fpsAt = now;
    }
    if (this.prefs.fps === 30) setTimeout(() => (this.raf = requestAnimationFrame(this.frame)), 16);
    else this.raf = requestAnimationFrame(this.frame);
  };

  private tick(dt: number): void {
    const st = this.state;
    const snap = this.snapshot;
    this.time += dt;
    const stopped = snap?.motion.stopped ?? (st ? ['scenic-stop', 'pull-over', 'arrived', 'parked'].includes(st.behavior) : true);
    const want = stopped || !st ? 0 : Math.max(0.2, st.targetSpeed);
    this.v += Math.max(-2 * dt, Math.min(0.8 * dt, want - this.v));
    if (this.v < 0.01 && want === 0) this.v = 0;
    const px = this.v * 110 * dt;
    this.travelled += px;
    this.sinceSpawn += px;

    const a = snap?.activity;
    const problems = !!a && (a.warning || a.errorIntensity > 0.3);
    const verifying = a?.state === 'VERIFYING';
    const arms = a ? Math.min(3, (a.agentsWorking > 0 ? a.agentsWorking : 0) + (a.agentActivity > 0.15 ? 1 : 0)) : 0;

    // Parts ride the belt and change at each station.
    if (this.sinceSpawn >= SPAWN_EVERY && this.v > 0) {
      this.sinceSpawn = 0;
      this.items.push({ x: BELT_X0 - 20, stage: 0, bad: false, fallY: 0, lift: 0 });
    }
    for (const it of this.items) {
      if (it.fallY > 0) {
        it.fallY += 260 * dt;
        continue;
      }
      if (it.lift > 0) {
        it.lift = Math.min(1, it.lift + 1.4 * dt);
        continue;
      }
      const before = it.x;
      it.x += px;
      for (const s of STATIONS) {
        if (before < s.x && it.x >= s.x) {
          if (s.x === 480) this.pressHit = 1;
          if (s.x === 1080) {
            if (problems && !it.bad) it.bad = true;
            if (it.bad) it.fallY = 1;
          } else if (!it.bad) it.stage = Math.max(it.stage, s.stage);
        }
      }
      if (it.x >= BELT_X1) {
        it.lift = 0.01;
        this.loaded = Math.min(BATCH, this.loaded + 1);
      }
    }
    this.items = this.items.filter((it) => it.fallY < 400 && it.lift < 1);

    // Machines.
    this.pressHit = Math.max(0, this.pressHit - 2.2 * dt);
    this.press = this.v > 0 ? (this.press + dt * 2.4) % 1 : this.press;
    this.scan = verifying ? (this.scan + dt * 0.9) % 1 : 0;
    if (a && a.toolCalls > 0 && arms > 0 && Math.random() < Math.min(0.5, a.toolCalls / 40 + 0.08)) {
      this.sparks.push({ x: 700 + (Math.random() - 0.5) * 60, y: BELT_Y - 30, vx: (Math.random() - 0.5) * 160, vy: -120 - Math.random() * 120, life: 0.5 + Math.random() * 0.3 });
    }
    for (const sp of this.sparks) {
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 500 * dt;
      sp.life -= dt;
    }
    this.sparks = this.sparks.filter((sp) => sp.life > 0);

    // The truck fills with the journey and leaves on arrival.
    if (st) this.loaded = Math.max(this.loaded, Math.round(st.progress * BATCH));
    if (st?.behavior === 'arrived') this.truckOut = Math.min(1, this.truckOut + 0.25 * dt);
    else if (st && st.progress < 0.05) this.truckOut = Math.max(0, this.truckOut - 0.5 * dt);

    const lampWant = a?.state === 'BLOCKED' ? 2 : a?.state === 'WAITING_FOR_USER' ? 1 : 0;
    this.lamp = lampWant;
  }

  // ------------------------------------------------------------------- draw

  private draw(): void {
    const ctx = this.ctx;
    const st = this.state;
    if (!ctx || !st) return;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const scale = Math.max(cw / W, ch / H);
    ctx.setTransform(scale, 0, 0, scale, (cw - W * scale) / 2, (ch - H * scale) / 2);
    const tod = st.timeOfDay;
    const night = tod === 'night' || tod === 'dusk';
    const a = this.snapshot?.activity;
    const arms = a ? Math.min(3, (a.agentsWorking > 0 ? a.agentsWorking : 0) + (a.agentActivity > 0.15 ? 1 : 0)) : 0;
    const accent = st.pack.palette.accents?.[0] ?? '#ff8a4c';

    // Walls, windows, floor.
    ctx.fillStyle = night ? '#1b1f2a' : '#2f3542';
    ctx.fillRect(-W, -H, W * 3, H * 3);
    const [skyTop, skyBottom] = WINDOW_SKY[tod];
    for (let i = 0; i < 6; i++) {
      const x = 120 + i * 230;
      const g = ctx.createLinearGradient(0, 90, 0, 330);
      g.addColorStop(0, skyTop);
      g.addColorStop(1, skyBottom);
      ctx.fillStyle = g;
      ctx.fillRect(x, 90, 150, 240);
      ctx.strokeStyle = night ? '#0e1119' : '#1d222c';
      ctx.lineWidth = 6;
      ctx.strokeRect(x, 90, 150, 240);
      ctx.beginPath();
      ctx.moveTo(x + 75, 90);
      ctx.lineTo(x + 75, 330);
      ctx.moveTo(x, 210);
      ctx.lineTo(x + 150, 210);
      ctx.stroke();
    }
    // Ceiling lamps at night.
    if (night) {
      for (let i = 0; i < 5; i++) {
        const x = 260 + i * 270;
        const g = ctx.createRadialGradient(x, 40, 10, x, 40, 420);
        g.addColorStop(0, 'rgba(255,236,190,0.35)');
        g.addColorStop(1, 'rgba(255,236,190,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - 420, 0, 840, 700);
      }
    }
    ctx.fillStyle = night ? '#242833' : '#3b414d';
    ctx.fillRect(-W, FLOOR_Y, W * 3, H);
    ctx.fillStyle = 'rgba(255,220,0,0.35)';
    for (let x = -W; x < W * 2; x += 90) ctx.fillRect(x, FLOOR_Y + 40, 50, 6);

    // Attention lamp on the wall.
    const lampOn = this.lamp && Math.sin(this.time * 6) > 0;
    ctx.fillStyle = '#20242d';
    ctx.fillRect(1500, 120, 40, 60);
    ctx.fillStyle = this.lamp === 2 ? (lampOn ? '#ff4d4d' : '#5a1d1d') : this.lamp === 1 ? (lampOn ? '#ffbf47' : '#5f4a1c') : a?.state === 'COMPLETE' ? '#6fe0a2' : '#2b3340';
    ctx.beginPath();
    ctx.arc(1520, 150, 16, 0, Math.PI * 2);
    ctx.fill();
    if (lampOn) {
      const g = ctx.createRadialGradient(1520, 150, 10, 1520, 150, 160);
      g.addColorStop(0, this.lamp === 2 ? 'rgba(255,77,77,0.35)' : 'rgba(255,191,71,0.35)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(1360, 0, 320, 320);
    }

    // Trucks.
    this.truck(ctx, 40, true, 1);
    this.truck(ctx, 1350 + this.truckOut * 520, false, this.loaded / BATCH);

    // Belt and rollers.
    ctx.fillStyle = '#171a21';
    ctx.fillRect(BELT_X0, BELT_Y, BELT_X1 - BELT_X0, 26);
    ctx.fillStyle = '#4a5160';
    const roll = (this.travelled * 0.9) % 60;
    for (let x = BELT_X0 + 10 - roll; x < BELT_X1; x += 60) {
      ctx.beginPath();
      ctx.arc(x, BELT_Y + 13, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#2a2f3a';
    for (let x = BELT_X0; x < BELT_X1; x += 180) ctx.fillRect(x + 20, BELT_Y + 26, 14, FLOOR_Y - BELT_Y - 26);

    // Stations.
    this.pressMachine(ctx, 480, accent);
    this.arms(ctx, 700, arms, accent);
    this.paintBooth(ctx, 900, accent, this.v > 0);
    this.scanner(ctx, 1080, this.scan > 0 ? this.scan : -1);
    this.packer(ctx, 1230);
    // Reject chute.
    ctx.fillStyle = '#1b1e26';
    ctx.fillRect(1100, BELT_Y + 30, 60, FLOOR_Y - BELT_Y - 30);
    ctx.fillStyle = '#7a2a2a';
    ctx.fillRect(1104, BELT_Y + 34, 52, 8);

    // Parts.
    for (const it of this.items) {
      const y = it.fallY > 0 ? BELT_Y - 14 + it.fallY : BELT_Y - 14 - it.lift * 90;
      const x = it.lift > 0 ? it.x + it.lift * 60 : it.fallY > 0 ? 1130 : it.x;
      this.part(ctx, x, y, it, accent);
    }

    // Sparks.
    for (const sp of this.sparks) {
      ctx.fillStyle = `rgba(255, ${180 + Math.round(60 * sp.life)}, 90, ${Math.min(1, sp.life * 2)})`;
      ctx.fillRect(sp.x, sp.y, 3, 3);
    }

    // Shade for the time of day over everything but the windows.
    if (night) {
      ctx.fillStyle = 'rgba(8, 10, 22, 0.28)';
      ctx.fillRect(-W, -H, W * 3, H * 3);
    } else if (tod === 'golden' || tod === 'sunset') {
      ctx.fillStyle = 'rgba(255, 150, 70, 0.08)';
      ctx.fillRect(-W, -H, W * 3, H * 3);
    }
  }

  private truck(ctx: CanvasRenderingContext2D, x: number, receiving: boolean, fill: number): void {
    const y = FLOOR_Y - 150;
    ctx.fillStyle = '#d9d4c7';
    ctx.fillRect(x, y, 180, 110);
    ctx.fillStyle = receiving ? '#2f6ea5' : '#7c4a1c';
    if (receiving) ctx.fillRect(x + 180, y + 30, 50, 80);
    else ctx.fillRect(x - 50, y + 30, 50, 80);
    // Cargo level.
    ctx.fillStyle = '#4b4f58';
    ctx.fillRect(x + 8, y + 8, 164, 94);
    ctx.fillStyle = receiving ? '#9c7a4b' : '#c99a5b';
    const level = Math.max(0, Math.min(1, fill));
    ctx.fillRect(x + 8, y + 8 + 94 * (1 - level), 164, 94 * level);
    ctx.fillStyle = '#111';
    for (const wx of receiving ? [x + 30, x + 140, x + 205] : [x - 25, x + 40, x + 150]) {
      ctx.beginPath();
      ctx.arc(wx, y + 112, 14, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private pressMachine(ctx: CanvasRenderingContext2D, x: number, accent: string): void {
    const drop = this.pressHit > 0 ? 1 - Math.abs(this.pressHit * 2 - 1) : Math.max(0, Math.sin(this.press * Math.PI * 2)) * 0.25;
    ctx.fillStyle = '#505868';
    ctx.fillRect(x - 60, BELT_Y - 240, 120, 40);
    ctx.fillRect(x - 70, BELT_Y - 200, 16, 200);
    ctx.fillRect(x + 54, BELT_Y - 200, 16, 200);
    ctx.fillStyle = '#6b7384';
    ctx.fillRect(x - 14, BELT_Y - 200, 28, 60 + drop * 90);
    ctx.fillStyle = accent;
    ctx.fillRect(x - 40, BELT_Y - 140 + drop * 90, 80, 18);
  }

  private arms(ctx: CanvasRenderingContext2D, x: number, active: number, accent: string): void {
    for (let i = 0; i < 3; i++) {
      const ax = x - 70 + i * 70;
      const on = i < active;
      const swing = on ? Math.sin(this.time * 3 + i * 1.3) * 0.5 : -0.2;
      ctx.strokeStyle = on ? '#9aa5b8' : '#4b5261';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ax, BELT_Y - 190);
      const mx = ax + Math.cos(swing + 1.2) * 70;
      const my = BELT_Y - 190 + Math.sin(swing + 1.2) * 70;
      ctx.lineTo(mx, my);
      ctx.lineTo(mx + Math.cos(swing - 0.6) * 60, my + Math.sin(swing - 0.6) * 60 + 20);
      ctx.stroke();
      ctx.fillStyle = on ? accent : '#3a4150';
      ctx.beginPath();
      ctx.arc(ax, BELT_Y - 190, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#3a4150';
    ctx.fillRect(x - 110, BELT_Y - 230, 220, 30);
  }

  private paintBooth(ctx: CanvasRenderingContext2D, x: number, accent: string, on: boolean): void {
    ctx.fillStyle = 'rgba(70, 80, 100, 0.55)';
    ctx.fillRect(x - 70, BELT_Y - 200, 140, 200);
    ctx.strokeStyle = '#8a93a6';
    ctx.lineWidth = 4;
    ctx.strokeRect(x - 70, BELT_Y - 200, 140, 200);
    if (on) {
      ctx.fillStyle = accent;
      for (let i = 0; i < 8; i++) {
        const t = (this.time * 2 + i * 0.37) % 1;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(x - 30 + i * 8, BELT_Y - 160 + t * 120, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  private scanner(ctx: CanvasRenderingContext2D, x: number, phase: number): void {
    ctx.fillStyle = '#505868';
    ctx.fillRect(x - 50, BELT_Y - 210, 100, 24);
    ctx.fillRect(x - 6, BELT_Y - 186, 12, 40);
    ctx.fillStyle = phase >= 0 ? '#7ed5a9' : '#2d3542';
    ctx.fillRect(x - 24, BELT_Y - 146, 48, 10);
    if (phase >= 0) {
      const sx = x - 60 + phase * 120;
      ctx.strokeStyle = 'rgba(126, 213, 169, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, BELT_Y - 140);
      ctx.lineTo(sx, BELT_Y);
      ctx.stroke();
    }
  }

  private packer(ctx: CanvasRenderingContext2D, x: number): void {
    ctx.fillStyle = '#505868';
    ctx.fillRect(x - 60, BELT_Y - 220, 120, 30);
    ctx.fillRect(x - 70, BELT_Y - 190, 14, 190);
    ctx.fillRect(x + 56, BELT_Y - 190, 14, 190);
    const t = (this.time * 1.5) % 1;
    ctx.fillStyle = '#c99a5b';
    ctx.fillRect(x - 30, BELT_Y - 190 + (this.v > 0 ? Math.abs(Math.sin(t * Math.PI)) * 40 : 0), 60, 24);
  }

  private part(ctx: CanvasRenderingContext2D, x: number, y: number, it: Item, accent: string): void {
    if (it.stage >= 4) {
      ctx.fillStyle = '#c99a5b';
      ctx.fillRect(x - 22, y - 22, 44, 36);
      ctx.fillStyle = '#9c7a4b';
      ctx.fillRect(x - 22, y - 8, 44, 4);
      return;
    }
    const color = it.bad ? '#8a3b3b' : it.stage >= 3 ? accent : it.stage >= 1 ? '#aeb6c6' : '#7d8596';
    if (this.theme === 'skateboards') {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y - 6, 34, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      if (it.stage >= 2) {
        ctx.fillStyle = '#222';
        for (const wx of [x - 20, x + 20]) {
          ctx.beginPath();
          ctx.arc(wx, y + 6, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return;
    }
    // Nuts and bolts: a hex nut, then a bolt through it.
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const px = x + Math.cos(ang) * 18;
      const py = y - 4 + Math.sin(ang) * 18;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    if (it.stage >= 1) {
      ctx.fillStyle = '#2a2f3a';
      ctx.beginPath();
      ctx.arc(x, y - 4, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    if (it.stage >= 2) {
      ctx.fillStyle = color;
      ctx.fillRect(x - 4, y - 34, 8, 30);
      ctx.fillRect(x - 10, y - 38, 20, 8);
    }
  }
}
