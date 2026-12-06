// The day-one spike for sandboxed HTML worlds: can a `<iframe sandbox="allow-scripts">` inside the
// VibeTour webview load a world, talk to the page both ways, hand back an ImageBitmap, and how does a
// long task inside it show up in the page? Opens a clean VS Code (Extension Development Host) with
// this checkout as the extension, runs "VibeTour: Open Tour", then runs the experiments inside the
// webview page. Screenshot and JSON go to --out <dir>.
//
//   npm run build && node scripts/worlds/vscode-frame-check.mjs --out /tmp/shots
//
// Strategies tried, each with its own frame:
//   B  iframe.src = asWebviewUri(dist/webview/spike/index.html)        (a vscode-resource navigation)
//   A  iframe.srcdoc = the same file fetched by the page, scripts nonce'd  (inherits the page CSP)
//   A0 the same srcdoc without the nonce                                  (must fail if the CSP is inherited)
//   P  iframe.src = a file under a second localResourceRoots entry ($VIBETOUR_HOME/packs)
//
// Needs the Playwright dev dependency and VS Code at /Applications. The user-data-dir must be short.
import { _electron as electron } from '@playwright/test';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = process.argv[process.argv.indexOf('--out') + 1] || '/tmp/vibetour-shots';
const home = '/tmp/vthome';
mkdirSync(out, { recursive: true });
mkdirSync('/tmp/vtproj', { recursive: true });
const spike = join(ext, 'scripts', 'worlds', 'spike-world', 'index.html');
cpSync(spike, join(ext, 'dist', 'webview', 'spike', 'index.html'));
cpSync(spike, join(home, 'packs', 'spike', 'index.html'));

const app = await electron.launch({
  executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
  args: ['--user-data-dir=/tmp/vtud', '--extensions-dir=/tmp/vtext', `--extensionDevelopmentPath=${ext}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--new-window', '/tmp/vtproj'],
  env: { ...process.env, VIBETOUR_HOME: home },
  timeout: 60000,
});
const win = await app.firstWindow({ timeout: 60000 });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
await win.waitForTimeout(8000);
await win.keyboard.press('F1');
await win.waitForTimeout(800);
await win.keyboard.type('VibeTour: Open Tour');
await win.waitForTimeout(800);
await win.keyboard.press('Enter');
let frame;
for (let i = 0; i < 60 && !frame; i++) {
  await win.waitForTimeout(1000);
  for (const f of win.frames()) {
    try { if (await f.locator('#vibetour').count()) { frame = f; break; } } catch {}
  }
}
if (!frame) { log('no app frame'); await win.screenshot({ path: join(out, 'vscode-frame-noframe.png') }); await app.close(); process.exit(1); }
const consoleLines = [];
win.on('console', (m) => { const t = m.text(); if (/csp|content security|refused|blocked|frame|srcdoc/i.test(t)) consoleLines.push(t.slice(0, 200)); });

const info = await frame.evaluate(async (homeDir) => {
  const out = {};
  const workerUrl = window.__VIBETOUR_ASSETS__['maplibre-worker.js'];
  const base = workerUrl.replace(/maplibre-worker\.js$/, '');
  const origin = new URL(workerUrl).origin;
  out.base = base;
  const nonce = document.querySelector('script[nonce]')?.nonce ?? '';
  out.nonceReadable = nonce.length > 0;
  // Do host messages arrive from window.parent? (what the transport fix will check)
  out.hostMessage = await new Promise((res) => {
    const h = (e) => { if (e.data && typeof e.data === 'object' && 'type' in e.data) { window.removeEventListener('message', h); res({ type: e.data.type, sourceIsNull: e.source === null, sourceIsParent: e.source === window.parent, sourceIsSelf: e.source === window, origin: e.origin }); } };
    window.addEventListener('message', h);
    setTimeout(() => res('no host message in 5 s'), 5000);
  });
  const stage = document.querySelector('#vibetour') ?? document.body;
  function runFrame(label, setup, keep = false) {
    return new Promise((res) => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.name = 'vt-world';
      f.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;z-index:5;background:#000';
      const r = { label, ready: false };
      const timer = setTimeout(done, 8000);
      function done() { window.removeEventListener('message', onMsg); clearTimeout(timer); if (!keep) f.remove(); res(r); }
      let po; const seen = [];
      function onMsg(e) {
        if (e.source !== f.contentWindow) return;
        const m = e.data;
        if (!m || m.vt !== 'world') return;
        if (m.t === 'ready') {
          Object.assign(r, { ready: true, v: m.v, childSeesParent: m.parentOk, childOrigin: m.origin, childHref: m.href, childHasFetch: m.hasFetch });
          f.contentWindow.postMessage({ vt: 'host', t: 'ping', id: 1 }, '*');
        } else if (m.t === 'pong') {
          r.pong = true; r.childHostOk = m.hostOk; r.bitmapErr = m.err;
          r.bitmap = m.bitmap && typeof ImageBitmap !== 'undefined' && m.bitmap instanceof ImageBitmap ? [m.bitmap.width, m.bitmap.height] : String(m.bitmap);
          try {
            po = new PerformanceObserver((l) => seen.push(...l.getEntries().map((en) => ({ d: Math.round(en.duration), name: en.name, container: en.attribution?.[0]?.containerName, type: en.attribution?.[0]?.containerType }))));
            po.observe({ type: 'longtask', buffered: false });
          } catch (err) { r.longtaskErr = String(err); }
          r.rafGaps = []; let last = performance.now(); let rafOn = true;
          const tick = (now) => { r.rafGaps.push(Math.round(now - last)); last = now; if (rafOn) requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
          f.contentWindow.postMessage({ vt: 'host', t: 'spin', ms: 300 }, '*');
          r.spinSentAt = performance.now();
        } else if (m.t === 'spun') {
          r.spinRoundTripMs = Math.round(performance.now() - r.spinSentAt);
          setTimeout(() => { rafOn = false; po?.disconnect(); r.longtasks = seen; r.maxRafGap = Math.max(...r.rafGaps); delete r.rafGaps; done(); }, 800);
        }
      }
      window.addEventListener('message', onMsg);
      setup(f);
      stage.append(f);
    });
  }
  const urlB = base + 'spike/index.html';
  // B (iframe.src = a vscode-resource URL) is blocked by the page CSP (`child-src blob:`, no frame-src): first run, 3 Dec 2026.
  // That is the wanted outcome: a world framed by URL would not inherit the page CSP. Only srcdoc worlds are allowed.
  let html = '';
  try { const resp = await fetch(urlB); out.fetchStatus = resp.status; html = await resp.text(); } catch (e) { out.fetchErr = String(e); }
  out.fetchHasScript = html.includes('<script>');
  const withNonce = html.replace('<script>', `<script nonce="${nonce}">`);
  out.A0 = await runFrame('A0 srcdoc, no nonce', (f) => { f.srcdoc = html; });
  try { const r2 = await fetch(`${origin}${homeDir}/packs/spike/index.html`); out.P_fetchStatus = r2.status; } catch (e) { out.P_fetchErr = String(e); }
  out.A = await runFrame('A srcdoc, nonce', (f) => { f.srcdoc = withNonce; }, true);
  return out;
}, home);
await win.waitForTimeout(1500);
const result = { at: new Date().toISOString(), info, console: consoleLines };
log(JSON.stringify(result, null, 1));
writeFileSync(join(out, 'vscode-frame.json'), JSON.stringify(result, null, 2));
await win.screenshot({ path: join(out, 'vscode-frame.png') });
await app.close();
