// Serves dist/webview so the browser demo (simulated coding session) can be tried
// without VS Code:  npm run demo  →  http://127.0.0.1:5177/
//
// World creators: `npm run demo -- --world ./my-pack` also serves that pack folder at /dev-world/,
// and http://127.0.0.1:5177/?world=dev&fresh books it on the demo's simulated session.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'webview');
const port = Number(process.env.PORT || 5177);
const worldArg = process.argv.indexOf('--world');
const devWorld = worldArg >= 0 ? resolve(process.argv[worldArg + 1] ?? '') : process.env.VIBETOUR_WORLD ? resolve(process.env.VIBETOUR_WORLD) : undefined;
if (devWorld && !existsSync(join(devWorld, 'manifest.json'))) {
  console.error(`--world: no manifest.json in ${devWorld}`);
  process.exit(1);
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.map': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.woff2': 'font/woff2' };

function serve(res, base, rel) {
  const file = join(base, rel);
  if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (devWorld && rel.startsWith('dev-world/')) return serve(res, devWorld, rel.slice('dev-world/'.length));
  serve(res, root, rel || 'index.html');
}).listen(port, '127.0.0.1', () => console.log(`VibeTour demo: http://127.0.0.1:${port}/${devWorld ? `?world=dev&fresh  (world pack: ${devWorld})` : ''}`));
