import { randomBytes } from 'node:crypto';

/**
 * The page that loads the browser app (dist/webview/app.js + app.css), shared
 * by the VS Code webview and the Companion Display server. The app reads its
 * host from `window.__VIBETOUR_BOOT__`, set by an inline nonce'd script.
 */

export type BootConfig = { host: 'vscode' } | { host: 'companion'; token: string };

export interface AppPageOptions {
  boot: BootConfig;
  nonce: string;
  /** Maps an asset name (`app.js`) to the URL the page loads it from. Defaults to the relative name. */
  asset?: (name: string) => string;
  /** CSP for a `<meta>` tag (webviews). The companion server sends its CSP as a header instead. */
  csp?: string;
}

export function makeNonce(): string {
  return randomBytes(18).toString('base64url');
}

function attr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** JSON that is safe to inline inside a `<script>` element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function renderAppHtml(opts: AppPageOptions): string {
  const asset = opts.asset ?? ((name: string) => name);
  const nonce = attr(opts.nonce);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    ...(opts.csp ? [`<meta http-equiv="Content-Security-Policy" content="${attr(opts.csp)}">`] : []),
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    '<title>VibeTour</title>',
    `<link rel="icon" href="${attr(asset('favicon.svg'))}">`,
    `<link rel="stylesheet" href="${attr(asset('app.css'))}">`,
    '</head>',
    '<body>',
    '<div id="app"></div>',
    `<script nonce="${nonce}">window.__VIBETOUR_BOOT__ = ${scriptJson(opts.boot)};window.__VIBETOUR_ASSETS__ = ${scriptJson({ 'maplibre-worker.js': asset('maplibre-worker.js') })};</script>`,
    `<script nonce="${nonce}" src="${attr(asset('app.js'))}"></script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * Where the worlds that show the real world fetch from: map tiles and styles, terrain, and
 * street-level photos. Everything else the display does stays on the machine.
 */
export const WORLD_ORIGINS = [
  'https://tiles.openfreemap.org',
  'https://s3.amazonaws.com',
  'https://server.arcgisonline.com',
  'https://api.maptiler.com',
  'https://graph.mapillary.com',
  'https://*.mapillary.com',
  'https://*.fbcdn.net',
];

/** `mediaOrigins`: where the radio streams from (the local companion server). */
export function webviewCsp(cspSource: string, nonce: string, mediaOrigins: string[] = [], worldOrigins: string[] = WORLD_ORIGINS): string {
  const media = mediaOrigins.filter((o) => /^https?:\/\/[\w.:[\]-]+$/.test(o));
  const worlds = worldOrigins.filter((o) => /^https:\/\/[\w.*-]+$/.test(o));
  return [
    "default-src 'none'",
    [`img-src ${cspSource} data: blob:`, ...worlds].join(' '),
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${cspSource}`,
    ['media-src blob: data:', ...media].join(' '),
    // The display fetches its own worker script, and the worlds fetch tiles and photos.
    ['connect-src', cspSource, ...worlds].join(' '),
    "worker-src blob:",
    "child-src blob:",
  ].join('; ');
}

export function companionCsp(nonce: string, worldOrigins: string[] = WORLD_ORIGINS): string {
  const worlds = worldOrigins.filter((o) => /^https:\/\/[\w.*-]+$/.test(o));
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    ["img-src 'self' data: blob:", ...worlds].join(' '),
    ["connect-src 'self'", ...worlds].join(' '),
    "worker-src 'self' blob:",
    "media-src 'self' blob: data:",
    "frame-ancestors 'none'",
  ].join('; ');
}
