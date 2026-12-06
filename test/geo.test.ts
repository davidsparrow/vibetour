import { describe, expect, it } from 'vitest';
import { bearingDeg, bearingDiff, distanceM, lerpBearing, Route } from '../src/core/geo';

const monterey: [number, number] = [-121.8947, 36.6002];
const bigSur: [number, number] = [-121.8138, 36.2381];

describe('geo', () => {
  it('measures distance and bearing', () => {
    const d = distanceM(monterey, bigSur);
    expect(d).toBeGreaterThan(40_000);
    expect(d).toBeLessThan(42_000);
    const b = bearingDeg(monterey, bigSur);
    expect(b).toBeGreaterThan(160);
    expect(b).toBeLessThan(175);
    expect(bearingDeg([0, 0], [0, 1])).toBeCloseTo(0);
    expect(bearingDeg([0, 0], [1, 0])).toBeCloseTo(90);
  });

  it('compares bearings on the short arc', () => {
    expect(bearingDiff(350, 10)).toBeCloseTo(20);
    expect(bearingDiff(90, 270)).toBeCloseTo(180);
    expect(lerpBearing(350, 10, 0.5)).toBeCloseTo(0);
    expect(lerpBearing(10, 350, 0.5)).toBeCloseTo(0);
  });

  it('walks a route by distance', () => {
    const r = new Route([
      [0, 0],
      [0, 0.01],
      [0.01, 0.01],
    ]);
    expect(r.length).toBeGreaterThan(2000);
    expect(r.pointAt(0)).toEqual([0, 0]);
    expect(r.pointAt(r.length)).toEqual([0.01, 0.01]);
    const mid = r.pointAt(r.cum[1] / 2);
    expect(mid[0]).toBeCloseTo(0);
    expect(mid[1]).toBeCloseTo(0.005, 4);
    expect(r.bearingAt(r.cum[1] / 2)).toBeCloseTo(0, 0);
    expect(r.bearingAt(r.cum[1] + (r.length - r.cum[1]) / 2)).toBeCloseTo(90, 0);
    expect(r.distanceFor(0.5)).toBeCloseTo(r.length / 2);
    expect(r.distanceFor(2)).toBe(r.length);
  });

  it('projects nearby points onto the route and ignores far ones', () => {
    const r = new Route([
      [0, 0],
      [0, 0.01],
    ]);
    const p = r.project([0.0001, 0.005]);
    expect(p).toBeDefined();
    expect(p!.off).toBeLessThan(15);
    expect(p!.along).toBeCloseTo(r.length / 2, -1);
    expect(r.project([0.01, 0.005])).toBeUndefined();
  });

  it('boxes a stretch of route with padding', () => {
    const r = new Route([
      [0, 0],
      [0, 0.01],
      [0.01, 0.01],
    ]);
    const [minLon, minLat, maxLon, maxLat] = r.bbox(0, r.cum[1], 100);
    expect(minLon).toBeLessThan(0);
    expect(maxLon).toBeGreaterThan(0);
    expect(minLat).toBeLessThan(0);
    expect(maxLat).toBeGreaterThan(0.01);
  });
});
