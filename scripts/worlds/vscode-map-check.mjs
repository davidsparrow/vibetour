// Opens a clean VS Code (Extension Development Host) with this checkout as the extension,
// runs "VibeTour: Open Tour", books the first journey, switches the stage to the Map Drive and
// reports whether the map loaded inside the webview. Screenshot and JSON go to --out <dir>.
//
//   node scripts/worlds/vscode-map-check.mjs --out /tmp/shots
//
// Needs the Playwright dev dependency and VS Code at /Applications. The user-data-dir must be short.
import { _electron as electron } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = process.argv[process.argv.indexOf('--out') + 1] || '/tmp/vibetour-shots';
mkdirSync(out, { recursive: true });
mkdirSync('/tmp/vtproj', { recursive: true });
const app = await electron.launch({
  executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
  args: ['--user-data-dir=/tmp/vtud', '--extensions-dir=/tmp/vtext', `--extensionDevelopmentPath=${ext}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--new-window', '/tmp/vtproj'],
  timeout: 60000,
});
const win = await app.firstWindow({ timeout: 60000 });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const hosts = new Map();
win.on('response', (r) => { try { const h = new URL(r.url()).host; if (h) hosts.set(h, (hosts.get(h) ?? 0) + 1); } catch {} });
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
if (!frame) { log('no app frame'); await win.screenshot({ path: join(out, 'vscode-noframe.png') }); await app.close(); process.exit(1); }
try {
  const ticket = frame.locator('.picker.show .card').first().getByRole('button', { name: /Get Ticket/i });
  if (await ticket.count()) { await ticket.click(); await frame.getByRole('button', { name: 'Depart now' }).click(); }
} catch (e) { log('booking:', e.message.slice(0, 80)); }
await frame.evaluate(() => window.vibetour.updatePrefs((p) => (p.world = 'map')));
await frame.evaluate(() => window.vibetour.setMode('tour'));
await win.waitForTimeout(15000);
const info = await frame.evaluate(() => {
  const w = window.vibetour.world; const m = w?.map;
  return { world: document.querySelector('#vibetour')?.dataset.world, hasMap: !!m, tilesLoaded: m?.areTilesLoaded?.(), zoom: m?.getZoom?.(), fps: w?.stats.fps, layers: m?.getStyle?.().layers.length, noWebgl: document.querySelector('#vibetour')?.classList.contains('no-webgl') };
});
const result = { at: new Date().toISOString(), info, hosts: Object.fromEntries([...hosts].filter(([h]) => /openfreemap|amazonaws|mapillary|arcgis|maptiler/.test(h))) };
log(JSON.stringify(result));
writeFileSync(join(out, 'vscode-map.json'), JSON.stringify(result, null, 2));
await win.screenshot({ path: join(out, 'vscode-map.png') });
await app.close();
