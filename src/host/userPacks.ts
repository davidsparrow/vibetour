import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { validatePack, type JourneyPack } from '../core/packs';
import { vibetourHome } from '../server/sessionFile';

/**
 * Packs the user installed by hand: `~/.vibetour/packs/<id>/manifest.json`, with the pack's
 * world page and assets beside it. Read once at start by the extension and the CLI; no hot
 * reload. A folder whose manifest fails validation, names another id, or shadows a built-in
 * pack is skipped and reported.
 */

export interface UserPacks {
  packs: JourneyPack[];
  /** Pack id to the folder its files are served from. */
  dirs: Map<string, string>;
  problems: string[];
}

export function userPacksDir(home = vibetourHome()): string {
  return join(home, 'packs');
}

export function loadUserPacks(builtinIds: Iterable<string>, home = vibetourHome()): UserPacks {
  const dir = userPacksDir(home);
  const out: UserPacks = { packs: [], dirs: new Map(), problems: [] };
  if (!existsSync(dir)) return out;
  const taken = new Set(builtinIds);
  let entries: string[];
  try {
    entries = readdirSync(dir).sort();
  } catch (err) {
    out.problems.push(`${dir}: ${String(err)}`);
    return out;
  }
  for (const id of entries) {
    const folder = join(dir, id);
    try {
      if (!statSync(folder).isDirectory()) continue;
    } catch {
      continue;
    }
    const manifestPath = join(folder, 'manifest.json');
    if (!existsSync(manifestPath)) {
      out.problems.push(`${id}: no manifest.json`);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      out.problems.push(`${id}: manifest.json is not JSON (${String(err)})`);
      continue;
    }
    const check = validatePack(raw);
    if (!check.ok) {
      out.problems.push(`${id}: ${check.errors.join('; ')}`);
      continue;
    }
    const pack = raw as JourneyPack;
    if (pack.id !== id) {
      out.problems.push(`${id}: the manifest's id is "${pack.id}"; the folder must be named the same`);
      continue;
    }
    if (taken.has(id)) {
      out.problems.push(`${id}: a built-in pack has this id`);
      continue;
    }
    if (pack.world && !existsSync(join(folder, ...pack.world.html.split('/')))) {
      out.problems.push(`${id}: world page ${pack.world.html} is missing`);
      continue;
    }
    taken.add(id);
    out.packs.push(pack);
    out.dirs.set(id, folder);
  }
  return out;
}
