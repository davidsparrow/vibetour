import './styles.css';
import { validatePack, type JourneyPack } from '../core/packs';
import { App } from './app';
import { DemoHost } from './demo';
import { CompanionTransport, DemoTransport, VsCodeTransport, type Transport } from './transport';

declare global {
  interface Window {
    __VIBETOUR_BOOT__?: { host: 'vscode' } | { host: 'companion'; token: string } | { host: 'demo' };
    /** Where the page's extra assets live, when they are not beside it (the VS Code webview). */
    __VIBETOUR_ASSETS__?: Record<string, string>;
  }
}

const boot = window.__VIBETOUR_BOOT__ ?? { host: 'demo' as const };
const params = new URLSearchParams(location.search);
const world = params.get('world');

/** `?world=dev`: the demo server is serving a creator's pack folder at /dev-world/ (`npm run demo -- --world <dir>`). */
async function devPack(): Promise<JourneyPack | undefined> {
  if (boot.host !== 'demo' || world !== 'dev') return undefined;
  try {
    const raw: unknown = await (await fetch('/dev-world/manifest.json')).json();
    const check = validatePack(raw);
    if (!check.ok) {
      console.error('VibeTour: the world pack at /dev-world/ is not valid:\n' + check.errors.join('\n'));
      return undefined;
    }
    return raw as JourneyPack;
  } catch (err) {
    console.error('VibeTour: no world pack at /dev-world/ (start the demo with --world <dir>)', err);
    return undefined;
  }
}

void devPack().then((extra) => {
  let transport: Transport;
  if (boot.host === 'vscode') {
    transport = new VsCodeTransport();
  } else if (boot.host === 'companion') {
    transport = new CompanionTransport(boot.token);
  } else {
    // ?speed=N accelerates the simulated session; ?fresh starts with empty state;
    // ?turnStop=N pulls over N seconds after the agent finishes its turn.
    const speed = Math.min(200, Math.max(1, Number(params.get('speed')) || 1));
    const turnStop = Number(params.get('turnStop'));
    const demo = new DemoHost(speed, params.get('autopilot') !== '0', !params.has('fresh'), turnStop > 0 ? turnStop * 1000 : null, extra);
    transport = new DemoTransport(demo);
  }

  // ?world=map|street|procedural picks the stage for this visit (demo and companion).
  if (world === 'map' || world === 'street' || world === 'procedural') {
    const saved = transport.loadPrefs();
    transport.savePrefs({ ...saved, world } as never);
  }

  const app = new App(document.getElementById('app')!, transport);
  // Handy for debugging from the console and for end-to-end tests.
  (window as unknown as { vibetour: App }).vibetour = app;
  // A creator's pack: book it straight away so the world shows without a trip to the board.
  if (extra && params.has('fresh')) setTimeout(() => app.send({ type: 'startJourney', packId: extra.id, scope: 'day-trip' } as never), 300);
});
