import { describe, expect, it } from 'vitest';
import type { HostToWorld } from '../src/core/worldProtocol';
import { FrameLink, READY_TIMEOUT_MS, SILENT_MS, WORK_FPS_PATIENCE_MS, type FaultReason } from '../src/webview/worlds/html/frameLink';

function link() {
  let now = 10_000;
  const sent: HostToWorld[] = [];
  const faults: Array<[FaultReason, string | undefined]> = [];
  const assets: Array<[number, string]> = [];
  const l = new FrameLink({ post: (m) => sent.push(m) }, { onFault: (r, d) => faults.push([r, d]), onAsset: (id, p) => assets.push([id, p]), now: () => now });
  return { l, sent, faults, assets, advance: (ms: number) => (now += ms), types: () => sent.map((m) => m.t) };
}

const ready = { vt: 'world', t: 'ready', v: 1 };
const stats = (fps: number) => ({ vt: 'world', t: 'stats', stats: { fps, pixelRatio: 1, speed: 3 } });

describe('FrameLink', () => {
  it('queues until the world says ready, keeping only the newest state and snapshot', () => {
    const { l, sent, types } = link();
    l.send({ vt: 'host', t: 'init', v: 1, manifest: {} as never, prefs: {} as never, mode: 'tour' });
    l.send({ vt: 'host', t: 'state', state: { progress: 0.1 } as never });
    l.send({ vt: 'host', t: 'state', state: { progress: 0.2 } as never });
    l.send({ vt: 'host', t: 'start' });
    expect(sent).toEqual([]);
    l.receive(ready);
    expect(types()).toEqual(['init', 'state', 'start']);
    expect((sent[1] as { state: { progress: number } }).state.progress).toBe(0.2);
    l.send({ vt: 'host', t: 'mode', mode: 'work' });
    expect(types()).toEqual(['init', 'state', 'start', 'mode']);
  });

  it('gives up a world that never says ready, or speaks a newer protocol', () => {
    const a = link();
    a.advance(READY_TIMEOUT_MS - 1);
    a.l.tick();
    expect(a.faults).toEqual([]);
    a.advance(2);
    a.l.tick();
    expect(a.faults.map((f) => f[0])).toEqual(['no-ready']);
    const b = link();
    b.l.receive({ ...ready, v: 99 });
    expect(b.faults[0][0]).toBe('protocol');
    expect(b.l.state).toBe('dead');
  });

  it('ignores junk and host-shaped messages', () => {
    const { l, faults } = link();
    l.receive({ type: 'toast', text: 'x' });
    l.receive({ vt: 'host', t: 'start' });
    l.receive('ready');
    expect(l.state).toBe('loading');
    expect(faults).toEqual([]);
  });

  it('keeps the latest stats and relays asset requests', () => {
    const { l, assets } = link();
    l.receive(ready);
    l.receive(stats(42));
    expect(l.stats.fps).toBe(42);
    l.receive({ vt: 'world', t: 'asset', id: 7, path: 'sprites.webp' });
    expect(assets).toEqual([[7, 'sprites.webp']]);
  });

  it('declares a started, visible world silent when its stats stop', () => {
    const { l, faults, advance } = link();
    l.receive(ready);
    l.send({ vt: 'host', t: 'start' });
    advance(SILENT_MS - 1);
    l.tick();
    expect(faults).toEqual([]);
    l.receive(stats(30));
    advance(SILENT_MS - 1);
    l.tick();
    expect(faults).toEqual([]);
    advance(2);
    l.tick();
    expect(faults.map((f) => f[0])).toEqual(['silent']);
  });

  it('does not count silence while hidden or stopped, and stops a hidden world', () => {
    const { l, faults, advance, types } = link();
    l.receive(ready);
    l.send({ vt: 'host', t: 'start' });
    l.setVisible(false);
    expect(types().at(-1)).toBe('stop');
    advance(SILENT_MS * 3);
    l.tick();
    expect(faults).toEqual([]);
    l.setVisible(true);
    expect(types().at(-1)).toBe('start');
    l.send({ vt: 'host', t: 'stop' });
    advance(SILENT_MS * 3);
    l.tick();
    expect(faults).toEqual([]);
  });

  it('stops a world that keeps drawing fast in Work Mode and lets it run again in another mode', () => {
    const { l, advance, types } = link();
    l.receive(ready);
    l.send({ vt: 'host', t: 'start' });
    l.send({ vt: 'host', t: 'mode', mode: 'work' });
    l.receive(stats(60));
    l.tick();
    advance(WORK_FPS_PATIENCE_MS + 1000);
    l.receive(stats(60));
    l.tick();
    expect(types().at(-1)).toBe('stop');
    l.send({ vt: 'host', t: 'mode', mode: 'tour' });
    expect(types().slice(-2)).toEqual(['start', 'mode']);
  });

  it('resolves a capture with the frame, or null on timeout, and once disposed sends nothing', async () => {
    const { l, sent } = link();
    l.receive(ready);
    const p = l.capture(50);
    const id = (sent.at(-1) as { id: number }).id;
    const bitmap = { width: 2, height: 2 } as unknown as ImageBitmap;
    l.receive({ vt: 'world', t: 'frame', id, bitmap });
    expect(await p).toBe(bitmap);
    const late = l.capture(10);
    expect(await late).toBeNull();
    l.dispose();
    expect(sent.at(-1)?.t).toBe('dispose');
    l.send({ vt: 'host', t: 'start' });
    expect(sent.at(-1)?.t).toBe('dispose');
    expect(await l.capture()).toBeNull();
  });
});
