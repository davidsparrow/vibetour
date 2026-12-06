import { GeoJSONSource, Map as MlMap, Marker, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { lerpBearing, Route, type LonLat } from '../../../core/geo';
import type { ClientPrefs, DisplayMode, MapImagery, TourSnapshot } from '../../../core/protocol';
import type { TimeOfDay, Weather } from '../../../core/packs';
import type { RendererStats, RenderState } from '../../renderer/TourRenderer';
import { h, text } from '../../ui/dom';
import type { World } from '../World';

/**
 * The Map Drive: the real road on a 3D map. The car is a marker on the pack's
 * road geometry (`geo.route`), journey progress is distance along it, and the
 * camera chases from low behind. Free vector tiles from OpenFreeMap (OpenStreetMap
 * data), terrain from the AWS Terrain Tiles, satellite imagery from Esri World
 * Imagery or MapTiler with a key. Any route on Earth is a journey from a route
 * line and a few stop names: no footage.
 *
 * Reactions: the car's speed follows the journey; stopping holds the camera on
 * the car; verifying climbs to a bird's-eye view; time of day and weather tint
 * the sky and the frame. Nothing is written on the stage.
 */

const STYLE_STREETS = 'https://tiles.openfreemap.org/styles/liberty';
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ESRI_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const MAPTILER_IMAGERY = 'https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=';

/**
 * MapLibre parses tiles in a web worker it loads by URL. The app is one bundled script, and a
 * VS Code webview serves assets from another origin, so the worker is fetched once as text and
 * started from a blob URL (allowed by the webview's CSP).
 */
let workerReady: Promise<void> | undefined;
function ensureWorker(): Promise<void> {
  if (workerReady) return workerReady;
  const assets = (window as Window & { __VIBETOUR_ASSETS__?: Record<string, string> }).__VIBETOUR_ASSETS__;
  const url = assets?.['maplibre-worker.js'] ?? new URL('maplibre-worker.js', document.baseURI).href;
  workerReady = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`worker ${r.status}`);
      return r.text();
    })
    .then((code) => setWorkerUrl(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))))
    .catch((err) => console.warn('VibeTour map: worker not bundled, using MapLibre\'s own URL', err));
  return workerReady;
}

interface Camera {
  zoom: number;
  pitch: number;
  /** How far ahead of the car the camera looks, metres. */
  lead: number;
}

const CAM_CRUISE: Camera = { zoom: 16, pitch: 66, lead: 150 };
const CAM_SLOW: Camera = { zoom: 16.3, pitch: 62, lead: 90 };
const CAM_STOP: Camera = { zoom: 16.6, pitch: 56, lead: 25 };
const CAM_CHECKPOINT: Camera = { zoom: 13.8, pitch: 50, lead: 600 };
const CAM_ARRIVED: Camera = { zoom: 15.6, pitch: 52, lead: 20 };

const CREDIT_STREETS = '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors · Terrain: Mapzen, AWS';
const CREDIT_ESRI = 'Imagery © Esri, Maxar, Earthstar Geographics · Terrain: Mapzen, AWS';
const CREDIT_MAPTILER = '© MapTiler · © OpenStreetMap contributors · Terrain: Mapzen, AWS';

/** Sky and horizon per time of day. */
const SKIES: Record<TimeOfDay, { sky: string; horizon: string; fog: string; tint: string; brightness: number }> = {
  dawn: { sky: '#6f7fb3', horizon: '#f2b48a', fog: '#e9c8b6', tint: 'rgba(255,170,120,0.14)', brightness: 0.95 },
  morning: { sky: '#86b4e8', horizon: '#dfe8f2', fog: '#dfe8f2', tint: 'rgba(255,255,255,0)', brightness: 1 },
  day: { sky: '#6fa8e6', horizon: '#d6e3f0', fog: '#d6e3f0', tint: 'rgba(255,255,255,0)', brightness: 1 },
  golden: { sky: '#7e8fc4', horizon: '#ffb46a', fog: '#f0c79a', tint: 'rgba(255,160,70,0.18)', brightness: 0.96 },
  sunset: { sky: '#5a5f9c', horizon: '#ff8a5c', fog: '#e9a68c', tint: 'rgba(255,120,80,0.22)', brightness: 0.88 },
  dusk: { sky: '#2c335e', horizon: '#9c7fa8', fog: '#8f8aa6', tint: 'rgba(60,50,120,0.28)', brightness: 0.7 },
  night: { sky: '#0a0f24', horizon: '#1e2748', fog: '#141a33', tint: 'rgba(10,15,40,0.45)', brightness: 0.55 },
};

export class MapWorld implements World {
  readonly id = 'map' as const;
  readonly el = h('div', { class: 'world world-map' });
  private readonly mapEl = h('div', { class: 'map-canvas' });
  private readonly tint = h('div', { class: 'world-tint', 'aria-hidden': 'true' });
  private readonly weatherEl = h('div', { class: 'world-weather', 'aria-hidden': 'true' });
  private readonly credit = h('a', { class: 'world-credit', target: '_blank', rel: 'noopener noreferrer', href: 'https://www.openstreetmap.org/copyright' }, CREDIT_STREETS);
  private map?: MlMap;
  private marker?: Marker;
  private readonly markerEl = h('div', { class: 'map-car' });
  private route?: Route;
  private routeKey = '';
  private imagery: MapImagery;
  private maptilerKey?: string;
  private styleLoaded = false;

  private state?: RenderState;
  private snapshot?: TourSnapshot;
  private prefs: ClientPrefs;
  private mode: DisplayMode = 'tour';

  /** Distance along the route, m; the target comes from journey progress. */
  private d = 0;
  private target = 0;
  private v = 0;
  private bearing = 0;
  private cam: Camera = { ...CAM_CRUISE };
  private center: LonLat | undefined;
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
    this.imagery = prefs.mapImagery;
    this.maptilerKey = prefs.worldKeys.maptiler?.trim() || undefined;
    this.el.append(this.mapEl, this.weatherEl, this.tint, this.credit);
    void ensureWorker().then(() => this.createMap());
    this.resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => this.map?.resize());
    this.resizeObserver?.observe(this.el);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private disposed = false;

  private createMap(): void {
    if (this.disposed) return;
    this.map = new MlMap({
      container: this.mapEl,
      style: this.styleFor(this.imagery),
      center: [0, 0],
      zoom: 2,
      pitch: 0,
      maxPitch: 75,
      interactive: false,
      // Credits are the small line at the bottom left, like every world's; the control would open a box on the stage.
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: false },
      fadeDuration: 150,
    });
    this.map.on('style.load', () => this.onStyleLoad());
    this.map.on('error', (e) => console.warn('VibeTour map:', e.error?.message ?? e));
    this.marker = new Marker({ element: this.markerEl, rotationAlignment: 'map', pitchAlignment: 'map' });
  }

  // ------------------------------------------------------------------ style

  private styleFor(imagery: MapImagery): string | StyleSpecification {
    if (imagery === 'streets') return STYLE_STREETS;
    const tiles = this.maptilerKey ? [MAPTILER_IMAGERY + encodeURIComponent(this.maptilerKey)] : [ESRI_IMAGERY];
    const attribution = this.maptilerKey
      ? '© <a href="https://www.maptiler.com/copyright/">MapTiler</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      : 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community';
    return {
      version: 8,
      sources: { imagery: { type: 'raster', tiles, tileSize: 256, maxzoom: 18, attribution } },
      layers: [{ id: 'imagery', type: 'raster', source: 'imagery' }],
    };
  }

  private onStyleLoad(): void {
    const map = this.map;
    if (!map) return;
    this.styleLoaded = true;
    // Nothing is written on the stage while the car drives: no street names, no icons.
    for (const layer of map.getStyle().layers) if (layer.type === 'symbol') map.setLayoutProperty(layer.id, 'visibility', 'none');
    text(this.credit, this.imagery === 'streets' ? CREDIT_STREETS : this.maptilerKey ? CREDIT_MAPTILER : CREDIT_ESRI);
    this.credit.setAttribute('href', this.imagery === 'streets' ? 'https://www.openstreetmap.org/copyright' : this.maptilerKey ? 'https://www.maptiler.com/copyright/' : 'https://www.esri.com/');
    if (!this.prefs.lowGpu) {
      if (!map.getSource('dem')) {
        map.addSource('dem', { type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'Terrain: Mapzen, AWS Terrain Tiles' });
      }
      map.setTerrain({ source: 'dem', exaggeration: 1.15 });
      if (this.imagery === 'streets' && !map.getLayer('vt-hillshade')) {
        const firstSymbol = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
        map.addLayer({ id: 'vt-hillshade', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#2b2f3a' } }, firstSymbol);
      }
    }
    this.routeKey = '';
    this.syncRoute();
    this.applySky();
  }

  /** Draws the road: the whole route faintly, the part driven in the accent colour. */
  private syncRoute(): void {
    const map = this.map;
    const pack = this.state?.pack;
    if (!map || !this.styleLoaded || !pack?.geo?.route) return;
    const key = `${pack.id}:${pack.geo.route.length}`;
    if (key !== this.routeKey) {
      this.routeKey = key;
      this.route = new Route(pack.geo.route);
      const line = { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: pack.geo.route } };
      const accent = pack.palette.accents?.[0] ?? '#ff8a4c';
      if (map.getSource('route')) (map.getSource('route') as GeoJSONSource).setData(line);
      else {
        map.addSource('route', { type: 'geojson', data: line });
        map.addSource('route-done', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [pack.geo.route[0], pack.geo.route[0]] } } });
        map.addLayer({ id: 'vt-route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.35, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 16, 5] } });
        map.addLayer({ id: 'vt-route-done', type: 'line', source: 'route-done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': accent, 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 6] } });
      }
      this.d = this.target;
      this.v = 0;
      this.center = undefined;
      this.marker?.setLngLat(this.route.pointAt(this.d)).addTo(map);
      this.markerEl.style.setProperty('--accent', accent);
    }
  }

  private applySky(): void {
    const map = this.map;
    if (!map || !this.styleLoaded) return;
    const tod = this.state?.timeOfDay ?? 'day';
    const s = SKIES[tod];
    try {
      map.setSky({ 'sky-color': s.sky, 'horizon-color': s.horizon, 'fog-color': s.fog, 'fog-ground-blend': 0.6, 'horizon-fog-blend': 0.75, 'sky-horizon-blend': 0.85, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0] } as never);
    } catch {
      // Older styles without sky support: the tint overlay still carries the time of day.
    }
    this.tint.style.background = `linear-gradient(180deg, ${s.tint} 0%, rgba(0,0,0,0) 55%)`;
    this.mapEl.style.filter = `brightness(${s.brightness})${tod === 'night' ? ' saturate(0.6)' : ''}`;
    const weather: Weather = this.prefs.noWeather ? 'clear' : (this.state?.weather ?? 'clear');
    this.el.dataset.weather = weather;
  }

  // ------------------------------------------------------------------ world

  get stats(): RendererStats {
    return { fps: this.fps, pixelRatio: window.devicePixelRatio || 1, speed: this.v };
  }

  setState(state: RenderState): void {
    const prev = this.state;
    this.state = state;
    if (!state.pack.geo?.route) return;
    this.syncRoute();
    if (this.route) {
      this.target = this.route.distanceFor(state.progress);
      // A new journey, a refuel or a preview: don't drive backwards across the map.
      if (!prev || prev.worldKey !== state.worldKey || this.target < this.d - 400) {
        this.d = this.target;
        this.v = 0;
        this.center = undefined;
      }
    }
    if (!prev || prev.timeOfDay !== state.timeOfDay || prev.weather !== state.weather) this.applySky();
  }

  setSnapshot(snapshot: TourSnapshot): void {
    this.snapshot = snapshot;
  }

  setPrefs(prefs: ClientPrefs): void {
    const restyle = prefs.mapImagery !== this.imagery || (prefs.worldKeys.maptiler?.trim() || undefined) !== this.maptilerKey || prefs.lowGpu !== this.prefs.lowGpu;
    this.prefs = prefs;
    this.imagery = prefs.mapImagery;
    this.maptilerKey = prefs.worldKeys.maptiler?.trim() || undefined;
    if (restyle && this.map) {
      this.styleLoaded = false;
      this.map.setStyle(this.styleFor(this.imagery));
    }
    this.applySky();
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
    const src = this.map?.getCanvas();
    if (!src) return undefined;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    if (!ctx) return undefined;
    ctx.filter = this.mapEl.style.filter || 'none';
    ctx.drawImage(src, 0, 0);
    return out;
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver?.disconnect();
    this.marker?.remove();
    this.map?.remove();
    this.map = undefined;
    this.el.remove();
  }

  // ------------------------------------------------------------------ frame

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.running) return;
    const dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.tick(dt);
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
    const map = this.map;
    const route = this.route;
    const st = this.state;
    if (!map || !route || !st || !this.styleLoaded) return;
    const stopped = this.snapshot?.motion.stopped ?? ['scenic-stop', 'pull-over', 'arrived', 'parked'].includes(st.behavior);
    const cruise = st.pack.cruiseSpeed;

    const gap = this.target - this.d;
    let want = 0;
    // Close the gap to the journey's position: at road speed normally, faster after a long time
    // hidden (the journey kept going), never creeping when the journey itself is paused.
    if (!stopped && gap > 0.5) want = Math.min(gap > 1200 ? gap / 4 : cruise * Math.max(0.35, st.targetSpeed) * 1.6, Math.max(cruise * 0.25, gap / 6));
    const accel = this.prefs.reducedMotion ? 2.5 : 5;
    this.v += Math.max(-accel * 2 * dt, Math.min(accel * dt, want - this.v));
    if (this.v < 0.05 && want === 0) this.v = 0;
    this.d = Math.min(this.target, this.d + this.v * dt);
    if (this.d >= route.length - 0.1) this.v = 0;

    // Camera target by behaviour.
    const target: Camera = stopped ? (st.behavior === 'arrived' ? CAM_ARRIVED : CAM_STOP) : st.behavior === 'checkpoint' ? CAM_CHECKPOINT : st.targetSpeed < 0.5 ? CAM_SLOW : CAM_CRUISE;
    const ease = 1 - Math.exp(-dt / (this.prefs.reducedMotion ? 4 : 1.8));
    this.cam.zoom += (target.zoom - this.cam.zoom) * ease;
    this.cam.pitch += (target.pitch - this.cam.pitch) * ease;
    this.cam.lead += (target.lead - this.cam.lead) * ease;

    const car = route.pointAt(this.d);
    const roadBearing = route.bearingAt(this.d, 60);
    const bearEase = 1 - Math.exp(-dt / (this.prefs.noCameraMotion ? 6 : 2.2));
    this.bearing = this.center ? lerpBearing(this.bearing, roadBearing, bearEase) : roadBearing;
    const look = route.pointAt(Math.min(route.length, this.d + this.cam.lead));
    const centerEase = 1 - Math.exp(-dt / 0.9);
    this.center = this.center ? [this.center[0] + (look[0] - this.center[0]) * centerEase, this.center[1] + (look[1] - this.center[1]) * centerEase] : look;

    map.jumpTo({ center: this.center, bearing: this.bearing, pitch: this.cam.pitch, zoom: this.cam.zoom });
    this.marker?.setLngLat(car).setRotation(roadBearing);
    this.el.classList.toggle('car-moving', this.v > 0.2);

    // The driven part of the road, refreshed a few times a second.
    if (this.fpsFrames % 8 === 0) {
      const done = map.getSource('route-done') as GeoJSONSource | undefined;
      if (done) {
        const i = route.segmentAt(this.d);
        done.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [...route.points.slice(0, i + 1), car] } });
      }
    }
  }
}
