import { describe, expect, it } from 'vitest';
import { Route } from '../src/core/geo';
import { mapillaryImagesUrl, parseMapillaryImage, planStreetFrames, splitBbox, type StreetImage } from '../src/core/street';

// A straight road north, about 1.1 km.
const route = new Route([
  [0, 0],
  [0, 0.01],
]);

function img(id: string, lat: number, extra: Partial<StreetImage> = {}): StreetImage {
  return { id, position: [0, lat], heading: 0, sequence: 'A', thumb1024: `https://x/${id}.jpg`, ...extra };
}

describe('street photo planning', () => {
  it('reads a Mapillary image, preferring processed position and angle', () => {
    const parsed = parseMapillaryImage({
      id: '123',
      geometry: { type: 'Point', coordinates: [1, 1] },
      computed_geometry: { type: 'Point', coordinates: [2, 2] },
      compass_angle: 10,
      computed_compass_angle: 20,
      captured_at: 5,
      sequence: 's',
      is_pano: false,
      thumb_1024_url: 'https://cdn/x.jpg',
      thumb_2048_url: 'http://insecure/x.jpg',
    });
    expect(parsed).toMatchObject({ id: '123', position: [2, 2], heading: 20, capturedAt: 5, sequence: 's', pano: false, thumb1024: 'https://cdn/x.jpg' });
    expect(parsed?.thumb2048).toBeUndefined();
    expect(parseMapillaryImage({ id: 'x' })).toBeUndefined();
    expect(parseMapillaryImage(null)).toBeUndefined();
  });

  it('keeps photos on the road, facing forward, in driving order', () => {
    const frames = planStreetFrames(
      route,
      [
        img('c', 0.006),
        img('a', 0.001),
        img('b', 0.003),
        img('off', 0.004, { position: [0.002, 0.004] }), // 200 m off the road
        img('back', 0.005, { heading: 180 }), // facing the other way
        img('pano', 0.007, { pano: true }),
        img('nourl', 0.008, { thumb1024: undefined }),
      ],
      0,
      route.length,
    );
    expect(frames.map((f) => f.id)).toEqual(['a', 'b', 'c']);
    expect(frames[0].along).toBeLessThan(frames[1].along);
  });

  it('prefers one sequence and fills long gaps from others', () => {
    const frames = planStreetFrames(
      route,
      [img('a1', 0.001), img('a2', 0.0015), img('a3', 0.008, { sequence: 'A' }), img('b1', 0.004, { sequence: 'B' }), img('b2', 0.0012, { sequence: 'B' })],
      0,
      route.length,
      { gapFill: 100 },
    );
    const ids = frames.map((f) => f.id);
    expect(ids).toContain('b1'); // fills the 700 m gap between a2 and a3
    expect(ids).not.toContain('b2'); // too close to a1/a2, and A is the dominant sequence
    expect(ids).toEqual([...ids].sort((x, y) => frames.find((f) => f.id === x)!.along - frames.find((f) => f.id === y)!.along));
  });

  it('drops photos closer than the spacing and ignores those outside the stretch', () => {
    const frames = planStreetFrames(route, [img('a', 0.001), img('a-dup', 0.001001), img('far', 0.0095)], 0, 500, { minSpacing: 6 });
    expect(frames.map((f) => f.id)).toEqual(['a']);
  });

  it('builds the search URL and splits big boxes', () => {
    const url = mapillaryImagesUrl([-121.95, 36.4, -121.9, 36.45], 'MLY|token');
    expect(url.startsWith('https://graph.mapillary.com/images?')).toBe(true);
    expect(url).toContain('access_token=MLY%7Ctoken');
    expect(url).toContain('bbox=-121.950000%2C36.400000%2C-121.900000%2C36.450000');
    expect(url).toContain('thumb_1024_url');
    expect(splitBbox([0, 0, 0.05, 0.05])).toHaveLength(1);
    const parts = splitBbox([0, 0, 0.2, 0.1]);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const [a, b, c, d] of parts) expect((c - a) * (d - b)).toBeLessThanOrEqual(0.009 + 1e-9);
  });
});
