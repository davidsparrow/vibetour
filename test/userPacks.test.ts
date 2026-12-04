import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validatePack } from '../src/core/packs';
import { loadUserPacks } from '../src/host/userPacks';
import { BUILTIN_PACKS } from '../src/packs';

const factory = BUILTIN_PACKS.find((p) => p.id === 'widget-factory')!;
let home: string | undefined;
afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
  home = undefined;
});

function install(id: string, manifest: unknown, files: Record<string, string> = {}) {
  const dir = join(home!, 'packs', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true });
    writeFileSync(join(dir, ...rel.split('/')), body);
  }
  return dir;
}

describe('world packs', () => {
  it('validates the world block', () => {
    expect(validatePack(factory).ok).toBe(true);
    const bad = (world: unknown) => validatePack({ ...factory, world }).errors.join('; ');
    expect(bad('factory')).toMatch(/world must be an object/);
    expect(bad({ html: '../x.html', protocol: 1 })).toMatch(/world.html/);
    expect(bad({ html: '/abs/index.html', protocol: 1 })).toMatch(/world.html/);
    expect(bad({ html: 'world/index.js', protocol: 1 })).toMatch(/world.html/);
    expect(bad({ html: 'world/index.html', protocol: 0 })).toMatch(/world.protocol/);
    expect(bad({ html: 'world/index.html', protocol: 1, origins: ['http://tiles.example'] })).toMatch(/world.origins/);
    expect(validatePack({ ...factory, world: { html: 'world/index.html', protocol: 1, origins: ['https://tiles.example'] } }).ok).toBe(true);
  });

  it('loads user packs from ~/.vibetour/packs and skips the broken, the misnamed and the shadowing', () => {
    home = mkdtempSync(join(tmpdir(), 'vibetour-home-'));
    const good = install('my-garden', { ...factory, id: 'my-garden', title: 'My Garden' }, { 'world/index.html': '<!doctype html>' });
    install('no-page', { ...factory, id: 'no-page' });
    install('wrong-name', { ...factory, id: 'other-id' }, { 'world/index.html': '' });
    install('widget-factory', factory, { 'world/index.html': '' });
    install('broken', '{ not json');
    install('invalid', { id: 'invalid' });
    const out = loadUserPacks(BUILTIN_PACKS.map((p) => p.id), home);
    expect(out.packs.map((p) => p.id)).toEqual(['my-garden']);
    expect(out.dirs.get('my-garden')).toBe(good);
    expect(out.problems.map((p) => p.split(':')[0]).sort()).toEqual(['broken', 'invalid', 'no-page', 'widget-factory', 'wrong-name']);
  });

  it('is empty without a packs folder', () => {
    home = mkdtempSync(join(tmpdir(), 'vibetour-home-'));
    expect(loadUserPacks([], home)).toEqual({ packs: [], dirs: new Map(), problems: [] });
  });
});
