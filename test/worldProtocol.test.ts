import { describe, expect, it } from 'vitest';
import { fileRef } from '../src/core/events';
import { DEFAULT_PREFS } from '../src/core/protocol';
import { isWorldToHost, toWorldPrefs, toWorldRenderState, toWorldSnapshot, WORLD_PROTOCOL } from '../src/core/worldProtocol';
import { BUILTIN_PACKS } from '../src/packs';
import { makeSession } from './helpers';

const SECRET = 'SUPER-SECRET-PATH';

describe('world protocol', () => {
  it('redacts everything about the project from the snapshot a pack world receives', () => {
    const { session, emit, type } = makeSession();
    session.startJourney('california-coast', 'day-trip');
    emit({ type: 'editor.focus', file: fileRef(`src/${SECRET}.ts`, 'TypeScript') });
    type(`src/${SECRET}.ts`);
    emit({ type: 'git', branch: `feature/${SECRET}`, repo: SECRET, changes: 2, staged: 0, ahead: 0, behind: 0, files: [`${SECRET}.ts`] });
    emit({ type: 'diagnostics', errors: 1, warnings: 2, top: [{ file: fileRef(`${SECRET}.ts`, 'TypeScript'), line: 1, severity: 'error', message: `${SECRET} is wrong` }] });
    const snap = session.tick();
    const serialized = JSON.stringify(snap);
    expect(serialized).toContain(SECRET);

    const world = toWorldSnapshot(snap);
    const out = JSON.stringify(world);
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain('atlas');
    expect(world.diagnostics).toEqual({ errors: 1, warnings: 2 });
    expect(world.journey?.progress).toBe(snap.journey?.progress);
    expect(world.motion.behavior).toBe(snap.motion.behavior);
    expect(world.activity.state).toBe(snap.activity.state);
    expect(world.moments).toEqual(snap.moments);
    expect(Object.keys(world).sort()).toEqual(['activity', 'agents', 'alerts', 'at', 'diagnostics', 'journey', 'moments', 'motion', 'results']);
  });

  it('keeps the display keys and radio out of the prefs a world sees', () => {
    const prefs = { ...DEFAULT_PREFS, worldKeys: { mapillary: 'MLY-SECRET', maptiler: 'MT-SECRET' } };
    const out = toWorldPrefs(prefs);
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(out).toEqual({ reducedMotion: false, staticScenery: false, noCameraMotion: false, noWeather: false, highContrast: false, fps: 60, lowGpu: false });
  });

  it('sends the render state without the pack object', () => {
    const pack = BUILTIN_PACKS[0];
    const st = toWorldRenderState({ pack, worldKey: 'k', seed: 1, timeOfDay: 'day', weather: 'clear', progress: 0.5, sceneKey: 's', env: pack.environment, behavior: 'cruise', targetSpeed: 1 });
    expect('pack' in st).toBe(false);
    expect(st.packId).toBe(pack.id);
    expect(st.cruiseSpeed).toBe(pack.cruiseSpeed);
  });

  it('accepts only well-formed world messages', () => {
    expect(isWorldToHost({ vt: 'world', t: 'ready', v: WORLD_PROTOCOL })).toBe(true);
    expect(isWorldToHost({ vt: 'world', t: 'stats', stats: { fps: 60, pixelRatio: 2, speed: 12 } })).toBe(true);
    expect(isWorldToHost({ vt: 'world', t: 'stats', stats: { fps: 'fast' } })).toBe(false);
    expect(isWorldToHost({ vt: 'world', t: 'asset', id: 1, path: 'a.png' })).toBe(true);
    expect(isWorldToHost({ vt: 'host', t: 'ready', v: 1 })).toBe(false);
    expect(isWorldToHost({ type: 'toast', text: 'hi' })).toBe(false);
    expect(isWorldToHost(null)).toBe(false);
  });
});
