// Drives the browser demo with a world and a pack, waits, and saves screenshots plus the
// world's state, for reviewing a world by eye without VS Code.
//
//   node scripts/worlds/demo-shot.mjs --url http://127.0.0.1:5177 --world map --pack "Tokyo After Dark" --out /tmp/shots
//
// Start the demo first (npm run demo). The scripted session is on, so the journey advances.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const url = arg('--url', 'http://127.0.0.1:5177');
const world = arg('--world', 'map');
const packTitle = arg('--pack', '');
const out = arg('--out', '/tmp/vibetour-shots');
const speed = arg('--speed', '40');
const imagery = arg('--imagery', '');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`.slice(0, 200)); });
page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
await page.goto(`${url}/?fresh&world=${world}&speed=${speed}`);
const card = packTitle ? page.locator('.picker.show .card', { has: page.locator('h3', { hasText: packTitle }) }) : page.locator('.picker.show .card').first();
await card.getByRole('button', { name: /Get Ticket/i }).click();
await page.getByLabel('Journey objective').fill('world review');
await page.getByRole('button', { name: 'Depart now' }).click();
if (imagery) await page.evaluate((v) => window.vibetour.updatePrefs((p) => (p.mapImagery = v)), imagery);
await page.keyboard.press('t');
const state = () => page.evaluate(() => { const w = window.vibetour.world; return { world: document.querySelector('#vibetour')?.dataset.world, d: w?.d, target: w?.target, v: w?.v, fps: w?.stats.fps }; });
await page.waitForTimeout(15000);
const a = await state();
await page.screenshot({ path: join(out, `${world}${imagery ? '-' + imagery : ''}-a.png`) });
await page.waitForTimeout(25000);
const b = await state();
await page.screenshot({ path: join(out, `${world}${imagery ? '-' + imagery : ''}-b.png`) });
const result = { pack: packTitle || '(first)', a, b, logs: logs.filter((l) => !/ReadPixels|could not be loaded|Expected value/.test(l)).slice(0, 10) };
console.log(JSON.stringify(result, null, 1));
writeFileSync(join(out, `${world}-state.json`), JSON.stringify(result, null, 2));
await browser.close();
