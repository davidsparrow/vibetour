import { findVariant, resolveEnv, type JourneyPack } from '../core/packs';
import { mergePrefs, type Catalog, type ClientPrefs, type DisplayMode, type HostInfo, type HostMessage, type TourSnapshot } from '../core/protocol';
import { Soundscape } from './audio/soundscape';
import { hashString, type RenderState } from './renderer/TourRenderer';
import { createWorld, worldInfo, type World } from './worlds';
import type { Transport } from './transport';
import { batteryStatus, type BatteryReading, type BatteryStatus } from './ui/battery';
import { captionFor, composeCapture, downloadCanvas } from './ui/capture';
import { Cockpit } from './ui/cockpit';
import type { AppContext } from './ui/context';
import { h, icon, text, toggle } from './ui/dom';
import { ArrivalCard, PassportView } from './ui/passport';
import { Picker } from './ui/picker';
import { RadioDeck } from './ui/radioDeck';
import { helpOverlay, SettingsPanel } from './ui/settings';
import type { DemoAction } from './demo';

type Overlay = 'picker' | 'passport' | 'settings' | 'help' | undefined;

const MODES: DisplayMode[] = ['tour', 'dashboard', 'work'];

/**
 * The VibeTour display: renderer + cockpit + overlays. One codebase serves the
 * VS Code webview (Tour/Dashboard/Work), the Companion display and the demo.
 */
export class App implements AppContext {
  host?: HostInfo;
  catalog?: Catalog;
  snapshot?: TourSnapshot;
  prefs: ClientPrefs;
  battery: BatteryStatus = { kind: 'none' };

  private readonly root: HTMLElement;
  private readonly sceneEl = h('div', { class: 'scene' });
  /** What fills the stage: the procedural drive, the map drive or the street photos (Settings › World). */
  private worldImpl?: World;
  /** Pack worlds that failed on this display; they show the scenic drive until the next journey. */
  private readonly faultedPacks = new Set<string>();
  /** Why pack worlds were given up, for the console and the end-to-end checks. */
  readonly worldFaults: Array<{ packId: string; reason: string; detail?: string; at: number }> = [];
  private readonly cockpit: Cockpit;
  private readonly deck: RadioDeck;
  private readonly picker: Picker;
  private readonly passport: PassportView;
  private readonly settings: SettingsPanel;
  private readonly arrival: ArrivalCard;
  private helpEl?: HTMLElement;
  private overlay: Overlay;
  private preview?: { packId: string; variantId?: string };
  private previewTimer = 0;
  private readonly sound = new Soundscape();
  private readonly announcer = h('div', { class: 'sr-only', 'aria-live': 'polite', role: 'status' });
  private readonly summary = h('div', { class: 'sr-only', 'aria-live': 'off' });
  private readonly toastEl = h('div', { class: 'toast', role: 'status' });
  private readonly offline = h('div', { class: 'offline' }, 'Reconnecting to VibeTour…');
  private toastTimer = 0;
  private openedPicker = false;
  private idleTimer = 0;
  private lastPackId?: string;

  constructor(
    mount: HTMLElement,
    private readonly transport: Transport,
  ) {
    this.prefs = mergePrefs(transport.loadPrefs());
    this.deck = new RadioDeck(this, this.sound);
    this.cockpit = new Cockpit(this, this.deck);
    this.picker = new Picker(this);
    this.passport = new PassportView(this);
    this.settings = new SettingsPanel(this, (on) => this.setSound(on), () => this.worldImpl?.stats ?? { fps: 0, pixelRatio: 0 });
    this.arrival = new ArrivalCard(this);
    this.sceneEl.append(h('div', { class: 'scene-fallback' }));

    const modeButtons = MODES.map((m) =>
      h('button', { class: 'mode-btn', 'data-mode': m, 'aria-pressed': 'false', onclick: () => this.setMode(m), title: `${m[0].toUpperCase()}${m.slice(1)} mode (${m[0].toUpperCase()})` }, m === 'dashboard' ? 'Dash' : m[0].toUpperCase() + m.slice(1)),
    );
    const topbar = h(
      'nav',
      { class: 'topbar', 'aria-label': 'VibeTour controls' },
      h('div', { class: 'seg modes', role: 'group', 'aria-label': 'Display mode' }, ...modeButtons),
      h('button', { class: 'top-btn', onclick: () => this.open('picker'), title: 'Destinations (G)', 'aria-label': 'Destinations' }, icon('pin')),
      h('button', { class: 'top-btn', onclick: () => this.open('passport'), title: 'Passport (P)', 'aria-label': 'Passport' }, icon('passport')),
      h('button', { class: 'top-btn', onclick: () => this.capture(), title: 'Capture my workplace (C)', 'aria-label': 'Capture my workplace' }, icon('camera')),
      h('button', { class: 'top-btn sound-btn', onclick: () => this.setSound(!this.prefs.audio.enabled), title: 'Sound (M)', 'aria-label': 'Sound', 'aria-pressed': 'false' }, icon('sound')),
      h('button', { class: 'top-btn', onclick: () => this.open('settings'), title: 'Settings (S)', 'aria-label': 'Settings' }, icon('settings')),
    );

    this.root = h(
      'div',
      { class: 'vt', id: 'vibetour' },
      this.sceneEl,
      this.cockpit.root,
      topbar,
      this.arrival.el,
      this.picker.el,
      this.passport.el,
      this.settings.el,
      this.toastEl,
      this.offline,
      this.announcer,
      this.summary,
    );
    if (transport.demo) this.addDemoControls();
    mount.append(this.root);

    this.mountWorld(this.prefs.world);

    this.applyPrefs();
    transport.onMessage((m) => this.onMessage(m));
    transport.onStatus((ok) => toggle(this.offline, 'show', !ok));
    transport.send({ type: 'ready' });
    this.bindKeys();
    this.bindIdle();
    this.watchBattery();
    window.setInterval(() => this.tickSound(), 400);
  }

  /** The procedural renderer, when that world is up: kept for the end-to-end tests and the console. */
  get renderer(): unknown {
    return (this.worldImpl as { renderer?: unknown } | undefined)?.renderer;
  }

  /** The stage, for the end-to-end tests and the console. */
  get world(): World | undefined {
    return this.worldImpl;
  }

  /** The world this pack can show: a world that drives the real road needs the pack's road geometry. */
  private worldFor(pack: JourneyPack | undefined): ClientPrefs['world'] {
    // A pack that is its own world (a factory, a garden) brings its stage along, unless it failed this journey.
    if (pack?.world) return this.faultedPacks.has(pack.id) ? 'procedural' : 'html';
    const id = this.prefs.world;
    if (worldInfo(id).needsGeo && pack && !pack.geo?.route) return 'procedural';
    return id;
  }

  /** What tells one mounted world from another: pack worlds are one per pack. */
  private worldKeyFor(id: ClientPrefs['world'], pack: JourneyPack | undefined): string {
    return id === 'html' && pack ? `html:${pack.id}` : id;
  }

  private mountedWorldKey(): string | undefined {
    const w = this.worldImpl;
    if (!w) return undefined;
    return w.id === 'html' ? `html:${(w as { packId?: string }).packId ?? ''}` : w.id;
  }

  /** The world the stage should show differs from the one on it. */
  private worldStale(pack: JourneyPack | undefined): boolean {
    return !!this.worldImpl && this.worldKeyFor(this.worldFor(pack), pack) !== this.mountedWorldKey();
  }

  /** Builds the world and puts it on the stage; a world that can't start falls back to the CSS scenery. */
  private mountWorld(id: ClientPrefs['world']): void {
    const pack = this.renderState()?.pack;
    const effective = this.worldFor(pack);
    if (effective === 'procedural' && worldInfo(id).needsGeo && pack && this.worldImpl?.id !== effective) this.toast(`${pack.title} has no road geometry yet; showing the scenic drive there.`);
    id = effective;
    if (this.mountedWorldKey() === this.worldKeyFor(id, pack)) return;
    this.worldImpl?.dispose();
    this.worldImpl = undefined;
    this.root.classList.remove('no-webgl');
    try {
      const packWorld =
        id === 'html' && pack
          ? {
              pack,
              base: this.host?.packBase?.[pack.id],
              onFault: (reason: string, detail?: string) => {
                console.warn(`VibeTour: the ${pack.title} world was given up (${reason})`, detail ?? '');
                this.worldFaults.push({ packId: pack.id, reason, detail, at: Date.now() });
                this.faultedPacks.add(pack.id);
                this.toast(reason === 'silent' ? `${pack.title} stopped answering; showing the scenic drive instead.` : `${pack.title} could not start${detail ? `: ${detail}` : ''}; showing the scenic drive instead.`);
                this.mountWorld(this.prefs.world);
              },
            }
          : undefined;
      const world = createWorld(id, this.prefs, () => this.root.classList.add('no-webgl'), packWorld);
      this.sceneEl.prepend(world.el);
      world.setPrefs(this.prefs);
      world.setMode(this.prefs.mode);
      world.start();
      this.worldImpl = world;
      this.root.dataset.world = id;
      if (id === 'html' && pack) this.root.dataset.worldPack = pack.id;
      else delete this.root.dataset.worldPack;
      // A world that is not a road gets the whole stage: the dash folds to its bell and badges until asked for.
      this.cockpit.setCollapsed(id === 'html');
      this.pushRenderState();
    } catch (err) {
      // Graceful fallback for machines without WebGL (PRD §25).
      console.warn('VibeTour: the world could not start', err);
      this.root.classList.add('no-webgl');
    }
  }

  // ------------------------------------------------------------ AppContext

  send(cmd: Parameters<Transport['send']>[0]): void {
    this.transport.send(cmd);
  }

  pack(id: string): JourneyPack | undefined {
    return this.catalog?.packs.find((p) => p.id === id);
  }

  setMode(mode: DisplayMode): void {
    if (mode === 'work' && this.host?.capabilities.focusIde && this.host.kind === 'vscode') {
      // In VS Code, Work Mode *is* the IDE (PRD §32).
      this.send({ type: 'focusIde' });
    }
    this.updatePrefs((p) => (p.mode = mode));
  }

  open(view: 'picker' | 'passport' | 'settings' | 'help'): void {
    this.close();
    this.overlay = view;
    if (view === 'picker') this.picker.open();
    if (view === 'passport') this.passport.render();
    if (view === 'settings') this.settings.render();
    if (view === 'help') {
      this.helpEl = helpOverlay(() => this.close());
      this.root.append(this.helpEl);
    }
    this.syncOverlays();
    queueMicrotask(() => (this.root.querySelector('.overlay.show button, .overlay.show [tabindex="0"]') as HTMLElement | null)?.focus());
  }

  close(): void {
    this.overlay = undefined;
    this.helpEl?.remove();
    this.helpEl = undefined;
    this.preview = undefined;
    this.syncOverlays();
    this.pushRenderState();
  }

  toast(message: string): void {
    text(this.toastEl, message);
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 3200);
  }

  updatePrefs(change: (p: ClientPrefs) => void): void {
    const next = structuredClone(this.prefs);
    change(next);
    this.prefs = next;
    this.transport.savePrefs(next);
    this.applyPrefs();
  }

  previewPack(packId: string | undefined, variantId?: string): void {
    window.clearTimeout(this.previewTimer);
    this.previewTimer = window.setTimeout(() => {
      this.preview = packId ? { packId, variantId } : undefined;
      this.pushRenderState();
    }, 180);
  }

  capture(caption?: string): void {
    void this.captureAsync(caption);
  }

  private async captureAsync(caption?: string): Promise<void> {
    const source = await this.worldImpl?.capture();
    if (!source || !this.catalog) {
      this.toast(this.worldImpl?.id === 'street' ? 'Street photos belong to their photographers; capture draws the other worlds.' : 'Capture needs WebGL.');
      return;
    }
    const j = this.snapshot?.journey;
    const pack = (j && this.pack(j.packId)) ?? this.catalog.packs[0];
    const project = this.prefs.captureIncludeProject && !this.snapshot?.privacy.streaming ? this.snapshot?.ide.project ?? this.host?.projectName : undefined;
    const canvas = composeCapture(source, pack, { caption: caption ?? captionFor(pack, this.snapshot), project, snapshot: this.snapshot });
    const fileName = `vibetour-${pack.id}-${new Date().toISOString().slice(0, 10)}.png`;
    if (this.host?.capabilities.saveFiles) {
      this.send({ type: 'saveCapture', dataUrl: canvas.toDataURL('image/png'), fileName });
    } else {
      downloadCanvas(canvas, fileName);
      this.toast('Workplace captured.');
    }
  }

  // ------------------------------------------------------------- messages

  private onMessage(m: HostMessage): void {
    switch (m.type) {
      case 'hello':
        this.host = m.host;
        this.catalog = m.catalog;
        if (m.prefs) {
          this.prefs = mergePrefs({ ...this.prefs, ...m.prefs, audio: { ...this.prefs.audio, ...(m.prefs.audio ?? {}) } });
          this.applyPrefs();
        }
        this.root.dataset.host = m.host.kind;
        this.deck.onHost();
        this.onCatalog();
        break;
      case 'catalog':
        this.catalog = m.catalog;
        this.onCatalog();
        break;
      case 'snapshot':
        this.onSnapshot(m.snapshot);
        break;
      case 'setMode':
        this.updatePrefs((p) => (p.mode = m.mode));
        break;
      case 'show':
        if (m.view === 'capture') this.capture();
        else if (m.view === 'radio') this.showRadio();
        else this.open(m.view);
        break;
      case 'toast':
        this.toast(m.text);
        break;
      case 'music':
        this.deck.onMusic(m.music);
        break;
      case 'radioStations':
        this.deck.onStations(m.requestId, m.stations, m.error);
        break;
      case 'radioLocal':
        this.deck.onLocal(m.packId, m.stations, m.error);
        break;
    }
  }

  /** The radio lives on the dashboard's center screen. */
  private showRadio(): void {
    this.close();
    if (this.prefs.mode !== 'dashboard') this.setMode('dashboard');
    this.cockpit.showTab('radio');
  }

  private onCatalog(): void {
    if (this.overlay === 'picker') this.picker.render();
    if (this.overlay === 'passport') this.passport.render();
    // The opening experience is the destination board (PRD §83).
    if (!this.openedPicker && this.catalog) {
      this.openedPicker = true;
      const active = this.catalog.activeJourney;
      if (!active || active.phase === 'arrived' || active.phase === 'staying') this.open('picker');
    }
    this.pushRenderState();
  }

  private onSnapshot(snap: TourSnapshot): void {
    const prev = this.snapshot;
    this.snapshot = snap;
    // A new journey gives a pack world that failed another chance.
    if (snap.journey && snap.journey.id !== prev?.journey?.id) this.faultedPacks.clear();
    if (snap.journey) this.lastPackId = snap.journey.packId;
    if (snap.announce) text(this.announcer, snap.announce);
    text(this.summary, this.describe(snap));
    this.cockpit.update(snap);
    this.arrival.update(snap);
    this.worldImpl?.setSnapshot?.(snap);
    toggle(this.root, 'has-journey', !!snap.journey);
    toggle(this.root, 'stopped', snap.motion.stopped);
    if (!prev || prev.journey?.id !== snap.journey?.id || prev.journey?.scene.id !== snap.journey?.scene.id || prev.motion.behavior !== snap.motion.behavior || Math.abs((prev.journey?.progress ?? 0) - (snap.journey?.progress ?? 0)) > 0.002 || prev.motion.targetSpeed !== snap.motion.targetSpeed) {
      this.pushRenderState();
    }
  }

  private describe(snap: TourSnapshot): string {
    const j = snap.journey;
    const parts = [snap.motion.caption];
    if (j) parts.push(`${j.location.label}. Journey ${Math.round(j.progress * 100)} percent.`);
    parts.push(`Activity state ${snap.activity.state.toLowerCase().replace(/_/g, ' ')}.`);
    if (snap.ide.diagnostics.errors) parts.push(`${snap.ide.diagnostics.errors} errors.`);
    return parts.join(' ');
  }

  private renderState(): RenderState | undefined {
    const cat = this.catalog;
    if (!cat?.packs.length) return undefined;
    const j = this.snapshot?.journey;
    const previewing = this.preview && (this.overlay === 'picker' || !j);
    if (!j || previewing) {
      const pack =
        (this.preview ? this.pack(this.preview.packId) : undefined) ?? (this.lastPackId ? this.pack(this.lastPackId) : undefined) ?? cat.packs[0];
      const variant = findVariant(pack, this.preview?.variantId === 'local' ? undefined : this.preview?.variantId);
      const nodes = pack.sceneGraph.nodes;
      const nodeId = Object.keys(nodes).find((id) => nodes[id].kind === 'cruise') ?? pack.sceneGraph.start;
      return {
        pack,
        worldKey: `show:${pack.id}:${variant.id}`,
        variantId: variant.id,
        seed: hashString(pack.id),
        timeOfDay: variant.timeOfDay,
        weather: variant.weather,
        skyTint: variant.skyTint,
        progress: 0.2,
        sceneKey: `show:${nodeId}`,
        env: resolveEnv(pack, nodes[nodeId]),
        behavior: 'cruise',
        targetSpeed: 0.55,
      };
    }
    const pack = this.pack(j.packId);
    if (!pack) return undefined;
    const variant = findVariant(pack, j.variantId);
    return {
      pack,
      worldKey: `${j.id}:${j.variantId}`,
      variantId: j.variantId,
      seed: hashString(j.id),
      timeOfDay: j.timeOfDay,
      arrivalTimeOfDay: j.arrivalTimeOfDay,
      weather: j.weather,
      skyTint: variant.skyTint,
      progress: j.progress,
      sceneKey: `${j.scene.id}:${j.scene.index}`,
      env: j.env,
      behavior: this.snapshot!.motion.behavior,
      targetSpeed: this.snapshot!.motion.targetSpeed,
    };
  }

  private pushRenderState(): void {
    const st = this.renderState();
    // The journey's pack may have changed to one the chosen world can't drive, or back.
    if (st && this.worldStale(st.pack)) this.mountWorld(this.prefs.world);
    if (st && this.worldImpl) {
      this.worldImpl.setState(st);
      this.sound.setScene(st.pack, this.prefs.noWeather ? 'clear' : st.weather, st.timeOfDay === 'night' || st.timeOfDay === 'dusk' ? 1 : 0);
    }
  }

  // ----------------------------------------------------------------- prefs

  private applyPrefs(): void {
    const p = this.prefs;
    for (const m of MODES) toggle(this.root, `mode-${m}`, p.mode === m);
    toggle(this.root, 'high-contrast', p.highContrast);
    toggle(this.root, 'reduced-motion', p.reducedMotion);
    this.root.style.setProperty('--ui-scale', String(p.uiScale));
    for (const b of this.root.querySelectorAll<HTMLElement>('.mode-btn')) {
      const on = b.dataset.mode === p.mode;
      toggle(b, 'on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const soundBtn = this.root.querySelector('.sound-btn');
    if (soundBtn) {
      toggle(soundBtn, 'on', p.audio.enabled);
      soundBtn.setAttribute('aria-pressed', p.audio.enabled ? 'true' : 'false');
    }
    if (this.worldStale(this.renderState()?.pack)) this.mountWorld(p.world);
    this.worldImpl?.setPrefs(p);
    this.worldImpl?.setMode(p.mode);
    this.sound.setPrefs(p.audio);
    this.deck.applyPrefs();
    this.cockpit.syncRadio();
    if (this.snapshot) this.cockpit.update(this.snapshot);
  }

  private setSound(on: boolean): void {
    this.updatePrefs((p) => (p.audio.enabled = on));
    if (on) {
      this.sound.start(this.prefs.audio).catch(() => this.toast('Sound could not start in this browser.'));
      this.pushRenderState();
    } else this.sound.stop();
  }

  private tickSound(): void {
    const st = this.renderState();
    if (!this.worldImpl || !st) return;
    this.sound.update(this.snapshot, this.worldImpl.stats.speed, st.pack.cruiseSpeed, 0);
  }

  private syncOverlays(): void {
    toggle(this.picker.el, 'show', this.overlay === 'picker');
    toggle(this.passport.el, 'show', this.overlay === 'passport');
    toggle(this.settings.el, 'show', this.overlay === 'settings');
    toggle(this.root, 'overlay-open', !!this.overlay);
  }

  // ------------------------------------------------------------ keyboard

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        if (e.key === 'Escape') target.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const actions: Record<string, () => void> = {
        t: () => this.setMode('tour'),
        d: () => this.setMode('dashboard'),
        w: () => this.setMode('work'),
        g: () => (this.overlay === 'picker' ? this.close() : this.open('picker')),
        p: () => (this.overlay === 'passport' ? this.close() : this.open('passport')),
        s: () => (this.overlay === 'settings' ? this.close() : this.open('settings')),
        c: () => this.capture(),
        m: () => this.setSound(!this.prefs.audio.enabled),
        r: () => this.showRadio(),
        a: () => this.snapshot?.journey && this.send({ type: 'completeObjective' }),
        '?': () => this.open('help'),
        escape: () => this.close(),
      };
      const run = actions[key];
      if (run) {
        e.preventDefault();
        run();
      }
    });
  }

  private bindIdle(): void {
    const wake = () => {
      this.root.classList.remove('idle');
      window.clearTimeout(this.idleTimer);
      this.idleTimer = window.setTimeout(() => this.root.classList.add('idle'), 4000);
    };
    for (const ev of ['pointermove', 'pointerdown', 'keydown', 'focusin']) window.addEventListener(ev, wake, { passive: true });
    wake();
  }

  private watchBattery(): void {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryReading & { addEventListener(t: string, cb: () => void): void }> };
    if (!nav.getBattery) return this.setBattery({ kind: 'unsupported' });
    nav
      .getBattery()
      .then((b) => {
        let seen = false;
        const read = () => {
          const status = batteryStatus(b, seen);
          seen ||= status.kind === 'battery';
          this.setBattery(status);
        };
        for (const ev of ['levelchange', 'chargingchange', 'dischargingtimechange']) b.addEventListener(ev, read);
        read();
      })
      .catch(() => this.setBattery({ kind: 'unsupported' }));
  }

  private setBattery(status: BatteryStatus): void {
    this.battery = status;
    if (this.snapshot) this.cockpit.update(this.snapshot);
    if (this.overlay === 'settings') this.settings.render();
  }

  // ------------------------------------------------------------------ demo

  /**
   * The browser demo's controls: a Demo pill on the glovebox opens a panel in the
   * lower-right corner, which closes with its × or the pill. Not in VS Code or the CLI.
   */
  private addDemoControls(): void {
    const demo = this.transport.demo!;
    const button = (label: string, action: DemoAction) => h('button', { class: 'btn btn-sm', onclick: () => demo.trigger(action) }, label);
    const auto = h('input', { type: 'checkbox', checked: demo.isAutopilot, id: 'demo-auto' }) as HTMLInputElement;
    auto.addEventListener('change', () => demo.setAutopilot(auto.checked));
    const pill = h('button', { class: 'demo-pill', 'aria-expanded': 'false', 'aria-controls': 'demo-panel', title: 'Demo controls: drive a simulated coding session' }, 'Demo');
    const panel = h(
      'section',
      { class: 'demo-panel', id: 'demo-panel', 'aria-label': 'Demo controls', hidden: true },
      h(
        'header',
        { class: 'demo-head' },
        h('strong', {}, 'Demo controls'),
        h('button', { class: 'demo-close', 'aria-label': 'Close demo controls', title: 'Close', onclick: () => show(false) }, '×'),
      ),
      h('p', { class: 'small muted' }, 'This is a simulated coding session. Install the VS Code extension to drive VibeTour with your real work.'),
      h('label', { class: 'demo-auto', for: 'demo-auto' }, auto, ' Autopilot story'),
      h(
        'div',
        { class: 'demo-buttons' },
        button('Type code', 'type'),
        button('Agent edits', 'agent'),
        button('Tests pass', 'tests-pass'),
        button('Tests fail', 'tests-fail'),
        button('Agent asks', 'ask'),
        button('Answer', 'answer'),
        button('Errors', 'errors'),
        button('Review', 'review'),
        button('Commit', 'commit'),
        button('Go idle', 'idle'),
      ),
    );
    const show = (open: boolean) => {
      panel.hidden = !open;
      pill.setAttribute('aria-expanded', String(open));
      toggle(pill, 'on', open);
    };
    pill.addEventListener('click', () => show(panel.hidden));
    this.cockpit.addDemoButton(pill);
    this.root.append(panel);
  }
}
