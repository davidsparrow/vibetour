/**
 * Polyline geometry for worlds that drive real roads: a route is a list of
 * [longitude, latitude] points, and the journey's progress (0..1) is a
 * distance along it. Pure functions, no DOM, so hosts and tests share them.
 */

export type LonLat = [number, number];

const EARTH_R = 6371008.8;
const DEG = Math.PI / 180;

/** Great-circle distance in metres (haversine). */
export function distanceM(a: LonLat, b: LonLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLon = (b[0] - a[0]) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing from a to b, degrees clockwise from north, 0..360. */
export function bearingDeg(a: LonLat, b: LonLat): number {
  const φ1 = a[1] * DEG;
  const φ2 = b[1] * DEG;
  const Δλ = (b[0] - a[0]) * DEG;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) / DEG) + 360) % 360;
}

/** Smallest absolute difference between two bearings, 0..180. */
export function bearingDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Shortest-arc interpolation between two bearings. */
export function lerpBearing(a: number, b: number, t: number): number {
  let d = ((b - a + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}

/** A route with its cumulative distances, for O(log n) lookups along it. */
export class Route {
  readonly points: LonLat[];
  /** Cumulative distance to each point, metres; cum[0] = 0. */
  readonly cum: number[];
  readonly length: number;

  constructor(points: LonLat[]) {
    if (points.length < 2) throw new Error('a route needs at least two points');
    this.points = points;
    this.cum = [0];
    for (let i = 1; i < points.length; i++) this.cum.push(this.cum[i - 1] + distanceM(points[i - 1], points[i]));
    this.length = this.cum[this.cum.length - 1];
  }

  /** Index of the segment that contains distance d (its start point). */
  segmentAt(d: number): number {
    const c = this.cum;
    let lo = 0;
    let hi = c.length - 2;
    const x = Math.max(0, Math.min(this.length, d));
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (c[mid] <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The point at distance d along the route (clamped). */
  pointAt(d: number): LonLat {
    const x = Math.max(0, Math.min(this.length, d));
    const i = this.segmentAt(x);
    const a = this.points[i];
    const b = this.points[i + 1];
    const seg = this.cum[i + 1] - this.cum[i];
    const t = seg > 0 ? (x - this.cum[i]) / seg : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  /** The direction of travel at distance d, averaged over `window` metres so hairpins don't flick the camera. */
  bearingAt(d: number, window = 40): number {
    const a = this.pointAt(Math.max(0, d - window / 2));
    const b = this.pointAt(Math.min(this.length, d + window / 2));
    if (a[0] === b[0] && a[1] === b[1]) {
      const i = Math.min(this.points.length - 2, this.segmentAt(d));
      return bearingDeg(this.points[i], this.points[i + 1]);
    }
    return bearingDeg(a, b);
  }

  /** Distance along the route for a progress 0..1. */
  distanceFor(progress: number): number {
    return Math.max(0, Math.min(1, progress)) * this.length;
  }

  /**
   * Projects a point onto the route: the distance along the route of the nearest point, and how
   * far off the route it lies (metres). Searches only segments whose bounding box is within
   * `maxOff` metres, so it is cheap on long routes.
   */
  project(p: LonLat, maxOff = 200): { along: number; off: number } | undefined {
    const cosLat = Math.cos(p[1] * DEG);
    const mPerDegLon = 111320 * cosLat;
    const mPerDegLat = 110540;
    const pad = maxOff / 110540;
    let best: { along: number; off: number } | undefined;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      if (p[0] < Math.min(a[0], b[0]) - pad || p[0] > Math.max(a[0], b[0]) + pad) continue;
      if (p[1] < Math.min(a[1], b[1]) - pad || p[1] > Math.max(a[1], b[1]) + pad) continue;
      // Local flat projection in metres.
      const ax = 0;
      const ay = 0;
      const bx = (b[0] - a[0]) * mPerDegLon;
      const by = (b[1] - a[1]) * mPerDegLat;
      const px = (p[0] - a[0]) * mPerDegLon;
      const py = (p[1] - a[1]) * mPerDegLat;
      const len2 = bx * bx + by * by;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / len2)) : 0;
      const off = Math.hypot(px - t * bx, py - t * by);
      if (off > maxOff) continue;
      const along = this.cum[i] + t * (this.cum[i + 1] - this.cum[i]);
      if (!best || off < best.off) best = { along, off };
    }
    return best;
  }

  /** Bounding box [minLon, minLat, maxLon, maxLat] of the route between two distances, padded by `padM` metres. */
  bbox(from: number, to: number, padM = 0): [number, number, number, number] {
    const i0 = this.segmentAt(Math.min(from, to));
    const i1 = this.segmentAt(Math.max(from, to)) + 1;
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (let i = i0; i <= i1 && i < this.points.length; i++) {
      const [lon, lat] = this.points[i];
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const padLat = padM / 110540;
    const padLon = padM / (111320 * Math.cos(((minLat + maxLat) / 2) * DEG));
    return [minLon - padLon, minLat - padLat, maxLon + padLon, maxLat + padLat];
  }
}
