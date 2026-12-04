import { bearingDiff, type LonLat, type Route } from './geo';

/**
 * Picks street-level photos along a road for the street photo drive. Pure, so
 * the choice can be tested without the network: give it the images Mapillary
 * returned for a stretch of road and the route, and it returns the frames to
 * show in driving order.
 */

/** The metadata VibeTour keeps from a Mapillary image. */
export interface StreetImage {
  id: string;
  /** [lon, lat], the processed position when there is one. */
  position: LonLat;
  /** Compass angle 0..360, the processed one when there is one. */
  heading?: number;
  capturedAt?: number;
  sequence?: string;
  pano?: boolean;
  /** Thumbnail URLs by width. */
  thumb1024?: string;
  thumb2048?: string;
}

export interface StreetFrame {
  id: string;
  /** Distance along the route where this photo was taken, metres. */
  along: number;
  url: string;
  sequence?: string;
  capturedAt?: number;
}

export interface PlanOptions {
  /** Keep photos within this many metres of the road. */
  maxOff?: number;
  /** Keep photos facing within this many degrees of the direction of travel. */
  maxHeadingDiff?: number;
  /** Drop a photo closer than this to the previous one kept, metres. */
  minSpacing?: number;
  /** Prefer the sequence with the most photos in the stretch; others fill gaps longer than this. */
  gapFill?: number;
  /** Prefer the larger thumbnail. */
  large?: boolean;
}

/** Reads one entry of Mapillary's `images` response into a StreetImage; undefined when unusable. */
export function parseMapillaryImage(raw: unknown): StreetImage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : typeof r.id === 'number' ? String(r.id) : undefined;
  const geom = (r.computed_geometry ?? r.geometry) as { type?: string; coordinates?: unknown } | undefined;
  const c = geom?.coordinates;
  if (!id || !Array.isArray(c) || c.length < 2 || typeof c[0] !== 'number' || typeof c[1] !== 'number') return undefined;
  const heading = typeof r.computed_compass_angle === 'number' ? r.computed_compass_angle : typeof r.compass_angle === 'number' ? r.compass_angle : undefined;
  const url = (k: string) => (typeof r[k] === 'string' && /^https:\/\//.test(r[k] as string) ? (r[k] as string) : undefined);
  return {
    id,
    position: [c[0], c[1]],
    heading,
    capturedAt: typeof r.captured_at === 'number' ? r.captured_at : undefined,
    sequence: typeof r.sequence === 'string' ? r.sequence : undefined,
    pano: r.is_pano === true,
    thumb1024: url('thumb_1024_url'),
    thumb2048: url('thumb_2048_url'),
  };
}

/**
 * Chooses the frames for a stretch of road: on the road, facing the way we drive, from one
 * capture sequence where possible so light and lens stay consistent, in driving order.
 */
export function planStreetFrames(route: Route, images: StreetImage[], from: number, to: number, opts: PlanOptions = {}): StreetFrame[] {
  const maxOff = opts.maxOff ?? 35;
  const maxHeading = opts.maxHeadingDiff ?? 55;
  const minSpacing = opts.minSpacing ?? 6;
  const gapFill = opts.gapFill ?? 120;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);

  type Placed = StreetImage & { along: number; url: string };
  const placed: Placed[] = [];
  for (const img of images) {
    if (img.pano) continue;
    const url = (opts.large ? img.thumb2048 : undefined) ?? img.thumb1024 ?? img.thumb2048;
    if (!url) continue;
    const p = route.project(img.position, maxOff);
    if (!p || p.along < lo || p.along > hi) continue;
    if (img.heading !== undefined && bearingDiff(img.heading, route.bearingAt(p.along, 30)) > maxHeading) continue;
    placed.push({ ...img, along: p.along, url });
  }
  if (!placed.length) return [];

  // The dominant sequence: most photos in the stretch; ties go to the newest capture.
  const bySeq = new Map<string, Placed[]>();
  for (const p of placed) {
    const k = p.sequence ?? `single:${p.id}`;
    bySeq.set(k, [...(bySeq.get(k) ?? []), p]);
  }
  const ranked = [...bySeq.values()].sort((a, b) => b.length - a.length || (b[0].capturedAt ?? 0) - (a[0].capturedAt ?? 0));
  const main = ranked[0];
  const others = ranked.slice(1).flat();

  const chosen = [...main].sort((a, b) => a.along - b.along);
  // Fill long gaps in the main sequence (and before its first / after its last photo) from the rest.
  const fill = (a: number, b: number) => {
    if (b - a <= gapFill) return;
    for (const o of others) if (o.along > a + minSpacing && o.along < b - minSpacing) chosen.push(o);
  };
  fill(lo, chosen[0]?.along ?? hi);
  for (let i = 0; i < main.length - 1; i++) fill(chosen[i].along, chosen[i + 1].along);
  fill(chosen[chosen.length - 1]?.along ?? lo, hi);

  chosen.sort((a, b) => a.along - b.along);
  const out: StreetFrame[] = [];
  for (const c of chosen) {
    const last = out[out.length - 1];
    if (last && c.along - last.along < minSpacing) continue;
    out.push({ id: c.id, along: c.along, url: c.url, sequence: c.sequence, capturedAt: c.capturedAt });
  }
  return out;
}

/** The Mapillary `images` search for a stretch of road, as a URL. Boxes over 0.009 deg² are split by the caller. */
export function mapillaryImagesUrl(bbox: [number, number, number, number], token: string, limit = 2000): string {
  const fields = ['id', 'computed_geometry', 'geometry', 'computed_compass_angle', 'compass_angle', 'captured_at', 'sequence', 'is_pano', 'thumb_1024_url', 'thumb_2048_url'];
  const q = new URLSearchParams({ access_token: token, fields: fields.join(','), bbox: bbox.map((n) => n.toFixed(6)).join(','), limit: String(limit) });
  return `https://graph.mapillary.com/images?${q}`;
}

/** Splits a bounding box into pieces no larger than Mapillary's 0.01 deg² limit. */
export function splitBbox(bbox: [number, number, number, number], maxArea = 0.009): Array<[number, number, number, number]> {
  const [a, b, c, d] = bbox;
  const w = c - a;
  const hgt = d - b;
  if (w * hgt <= maxArea || w <= 0 || hgt <= 0) return [bbox];
  if (w >= hgt) {
    const m = a + w / 2;
    return [...splitBbox([a, b, m, d], maxArea), ...splitBbox([m, b, c, d], maxArea)];
  }
  const m = b + hgt / 2;
  return [...splitBbox([a, b, c, m], maxArea), ...splitBbox([a, m, c, d], maxArea)];
}
