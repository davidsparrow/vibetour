import type { JourneyPack } from '../../../core/packs';
import type { ClientPrefs, DisplayMode, TourSnapshot } from '../../../core/protocol';
import type { RendererStats, RenderState } from '../../../core/renderState';
import { toWorldPrefs, toWorldRenderState, toWorldSnapshot, WORLD_ASSET_MAX_BYTES, WORLD_PROTOCOL } from '../../../core/worldProtocol';
import { h } from '../../ui/dom';
import type { World } from '../World';
import { FrameLink, type FaultReason } from './frameLink';

/**
 * A world a pack brings along: its page, run in a sandboxed iframe (scripts only, no origin) and
 * driven over postMessage. The display fetches the page itself and sets it as `srcdoc`, inlining
 * the page's own scripts, styles and images, so the world runs under the display's content
 * security policy (verified inside VS Code, 3 December 2026) and never gets a URL of its own.
 * Anything else it needs from its pack folder it asks for with `asset`, and the display fetches it.
 */

export interface FrameWorldOptions {
  pack: JourneyPack;
  /** Where the pack's files are served for this display: `<base>world/index.html`. */
  base: string | undefined;
  onFault(reason: FaultReason, detail?: string): void;
}

const SAFE_PATH = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[\w./@%-]+$/;

export class FrameWorld implements World {
  readonly id = 'html' as const;
  readonly packId: string;
  readonly el = h('div', { class: 'world world-html' });
  private readonly frame = h('iframe', { class: 'world-frame', sandbox: 'allow-scripts', name: 'vt-world', referrerpolicy: 'no-referrer', allow: '', title: '' }) as HTMLIFrameElement;
  private readonly link: FrameLink;
  private readonly base: string | undefined;
  private readonly pack: JourneyPack;
  private timer = 0;
  private disposed = false;
  private readonly onMessage = (e: MessageEvent) => {
    if (e.source !== this.frame.contentWindow) return;
    this.link.receive(e.data);
  };
  private readonly onVisibility = () => this.link.setVisible(!document.hidden);

  constructor(prefs: ClientPrefs, opts: FrameWorldOptions) {
    this.pack = opts.pack;
    this.packId = opts.pack.id;
    // The base may be relative (the companion's and the demo's `/packs/<id>/`): make it absolute once.
    this.base = opts.base ? new URL(opts.base, location.href).toString() : undefined;
    this.link = new FrameLink(
      { post: (msg, transfer) => (transfer ? this.frame.contentWindow?.postMessage(msg, '*', transfer) : this.frame.contentWindow?.postMessage(msg, '*')) },
      {
        onAsset: (id, path) => void this.serveAsset(id, path),
        onFault: (reason, detail) => {
          this.stopTimers();
          opts.onFault(reason, detail);
        },
      },
    );
    this.el.append(this.frame);
    window.addEventListener('message', this.onMessage);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.link.send({ vt: 'host', t: 'init', v: WORLD_PROTOCOL, manifest: opts.pack, prefs: toWorldPrefs(prefs), mode: prefs.mode });
    this.timer = window.setInterval(() => this.link.tick(), 1000);
    void this.load();
  }

  get stats(): RendererStats {
    return this.link.stats;
  }

  setState(state: RenderState): void {
    this.link.send({ vt: 'host', t: 'state', state: toWorldRenderState(state) });
  }

  setSnapshot(snapshot: TourSnapshot): void {
    this.link.send({ vt: 'host', t: 'snapshot', snapshot: toWorldSnapshot(snapshot) });
  }

  setPrefs(prefs: ClientPrefs): void {
    this.link.send({ vt: 'host', t: 'prefs', prefs: toWorldPrefs(prefs) });
  }

  setMode(mode: DisplayMode): void {
    this.link.send({ vt: 'host', t: 'mode', mode });
  }

  start(): void {
    this.link.send({ vt: 'host', t: 'start' });
  }

  stop(): void {
    this.link.send({ vt: 'host', t: 'stop' });
  }

  async capture(): Promise<HTMLCanvasElement | undefined> {
    const bitmap = await this.link.capture();
    if (!bitmap) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas;
  }

  dispose(): void {
    this.disposed = true;
    this.stopTimers();
    this.link.dispose();
    window.removeEventListener('message', this.onMessage);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.frame.removeAttribute('srcdoc');
    this.el.remove();
  }

  private stopTimers(): void {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
  }

  // ------------------------------------------------------------- loading

  private url(path: string): string | undefined {
    if (!this.base || !SAFE_PATH.test(path)) return undefined;
    return this.base + path;
  }

  private async load(): Promise<void> {
    const entry = this.pack.world?.html;
    const url = entry && this.url(entry);
    if (!url) return this.link.receive({ vt: 'world', t: 'error', message: this.base ? 'the pack names no world page' : 'this display has no files for this pack' });
    let html: string;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      html = await res.text();
    } catch (err) {
      return this.link.receive({ vt: 'world', t: 'error', message: `could not load the world page: ${String(err)}` });
    }
    if (this.disposed) return;
    this.frame.srcdoc = await this.inline(html, url);
  }

  /** Scripts, stylesheets and images from the pack folder are inlined so the page needs no URL of its own. */
  private async inline(html: string, pageUrl: string): Promise<string> {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const nonce = (document.querySelector('script[nonce]') as HTMLScriptElement | null)?.nonce ?? '';
    const local = (ref: string | null): string | undefined => {
      if (!ref || /^(data:|blob:|[a-z]+:)/i.test(ref)) return undefined;
      const abs = new URL(ref, pageUrl).toString();
      return this.base && abs.startsWith(this.base) ? abs : undefined;
    };
    const text = async (u: string) => {
      const res = await fetch(u);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${u}`);
      return res.text();
    };
    const dataUrl = async (u: string) => {
      const res = await fetch(u);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${u}`);
      const blob = await res.blob();
      return new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
    };
    const jobs: Promise<void>[] = [];
    for (const s of Array.from(doc.querySelectorAll('script'))) {
      const u = local(s.getAttribute('src'));
      if (!u) continue;
      jobs.push(
        text(u).then((code) => {
          s.removeAttribute('src');
          s.textContent = code.replace(/<\/script/gi, '<\\/script');
        }),
      );
    }
    for (const l of Array.from(doc.querySelectorAll('link[rel~="stylesheet"]'))) {
      const u = local(l.getAttribute('href'));
      if (!u) continue;
      jobs.push(
        text(u).then((css) => {
          const style = doc.createElement('style');
          style.textContent = css;
          l.replaceWith(style);
        }),
      );
    }
    for (const img of Array.from(doc.querySelectorAll('img[src]'))) {
      const u = local(img.getAttribute('src'));
      if (!u) continue;
      jobs.push(dataUrl(u).then((d) => img.setAttribute('src', d)));
    }
    await Promise.all(jobs.map((j) => j.catch((err) => console.warn('VibeTour: a world asset did not load', err))));
    let out = '<!doctype html>\n' + doc.documentElement.outerHTML;
    // The page's nonce goes on every script as text: browsers hide a nonce attribute when they
    // serialize a document, so setting it on the parsed elements would not survive `outerHTML`.
    if (nonce) out = out.replace(/<script\b([^>]*)>/gi, (_m, attrs: string) => `<script nonce="${nonce}"${attrs.replace(/\s+nonce=("[^"]*"|'[^']*'|[^\s>]+)/gi, '')}>`);
    return out;
  }

  private async serveAsset(id: number, path: string): Promise<void> {
    const u = this.url(path);
    if (!u) return this.link.deliverAsset(id, undefined);
    try {
      const res = await fetch(u);
      if (!res.ok) throw new Error(String(res.status));
      const buf = await res.arrayBuffer();
      if (buf.byteLength > WORLD_ASSET_MAX_BYTES) throw new Error('too large');
      this.link.deliverAsset(id, buf, res.headers.get('content-type') ?? undefined);
    } catch {
      this.link.deliverAsset(id, undefined);
    }
  }
}
