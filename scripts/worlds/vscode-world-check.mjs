// Opens a clean VS Code (Extension Development Host) with this checkout as the extension, runs
// "VibeTour: Open Tour", books the Widget Factory, and reports whether its world page runs in the
// sandboxed frame inside the webview: frame present, stats arriving, a capture. Screenshot and
// JSON go to --out <dir>.
//
//   npm run build && node scripts/worlds/vscode-world-check.mjs --out /tmp/shots [--pack "Widget Factory"]
//
// Needs the Playwright dev dependency and VS Code at /Applications. The user-data-dir must be short.
import { _electron as electron } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const out = arg('--out', '/tmp/vibetour-shots');
const packTitle = arg('--pack', 'Widget Factory');
mkdirSync(out, { recursive: true });
mkdirSync('/tmp/vtproj', { recursive: true });
const app = await electron.launch({
  executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
  args: ['--user-data-dir=/tmp/vtud', '--extensions-dir=/tmp/vtext', `--extensionDevelopmentPath=${ext}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--new-window', '/tmp/vtproj'],
  env: { ...process.env, VIBETOUR_HOME: '/tmp/vthome' },
  timeout: 60000,
});
const win = await app.firstWindow({ timeout: 60000 });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const consoleLines = [];
win.on('console', (m) => { const t = m.text(); if (/vibetour|csp|content security|refused|blocked|srcdoc/i.test(t)) consoleLines.push(t.slice(0, 220)); });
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
if (!frame) { log('no app frame'); await win.screenshot({ path: join(out, 'vscode-world-noframe.png') }); await app.close(); process.exit(1); }
try {
  // End any journey left from a previous run, then book the pack.
  await frame.evaluate(() => window.vibetour.send({ type: 'park' })).catch(() => {});
  await frame.waitForTimeout(500);
  if (!(await frame.locator('.picker.show').count())) await win.keyboard.press('g');
  const card = frame.locator('.picker.show .card', { has: frame.locator('h3', { hasText: packTitle }) });
  const end = card.getByRole('button', { name: 'End tour here' });
  if (await end.count()) { await end.click(); await end.click().catch(() => {}); await frame.waitForTimeout(500); }
  await card.getByRole('button', { name: /Get Ticket/i }).click();
  await frame.getByRole('button', { name: 'Depart now' }).click();
} catch (e) { log('booking:', e.message.slice(0, 120)); }
await frame.evaluate(() => window.vibetour.setMode('tour'));
const toasts = new Set();
for (let i = 0; i < 24; i++) {
  await win.waitForTimeout(500);
  for (const t of await frame.evaluate(() => Array.from(document.querySelectorAll('.toast')).map((t) => t.textContent))) if (t) toasts.add(t);
}
const info = await frame.evaluate(async () => {
  const root = document.querySelector('#vibetour');
  const w = window.vibetour.world;
  const iframe = document.querySelector('iframe[name="vt-world"]');
  let captured = null;
  try { const c = await w?.capture?.(); captured = c ? [c.width, c.height] : null; } catch (e) { captured = String(e); }
  return {
    world: root?.dataset.world,
    pack: root?.dataset.worldPack,
    hasFrame: !!iframe,
    sandbox: iframe?.getAttribute('sandbox'),
    srcdocBytes: iframe?.srcdoc?.length ?? 0,
    frameSize: iframe ? [iframe.clientWidth, iframe.clientHeight] : null,
    stats: w?.stats,
    captured,
    faults: window.vibetour.worldFaults,
  };
});
info.toasts = [...toasts];
const result = { at: new Date().toISOString(), pack: packTitle, info, console: consoleLines.filter((c) => !/AgentHostCustomization/.test(c)).slice(0, 20) };
log(JSON.stringify(result, null, 1));
writeFileSync(join(out, 'vscode-world.json'), JSON.stringify(result, null, 2));
await win.screenshot({ path: join(out, 'vscode-world.png') });
await app.close();
