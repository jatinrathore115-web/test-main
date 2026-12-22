// Local server for Last Light Rescue: the Node twin of serve.py, for machines without Python (most Windows PCs).
//
//     node tools/serve.mjs [port]            (default 8140; the next free port is used if it is taken)
//     node tools/serve.mjs 8140 --cache      (let the browser cache, to measure repeat loads)
//
// In the source tree it serves the production build in dist/ (run `npm run build` first). Inside the built game
// folder (dist/tools/serve.mjs) it serves that folder. Only 127.0.0.1 is served; nothing is fetched from outside.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

let ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(join(ROOT, 'js', 'main.ts'))) {
  ROOT = join(ROOT, 'dist');
  if (!existsSync(join(ROOT, 'index.html'))) {
    console.error('No build yet: run `npm run build` first (or `npm run dev` to work on the source).');
    process.exit(1);
  }
}
const CACHE = process.argv.includes('--cache');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const OPEN = process.argv.includes('--open');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.webm': 'audio/webm', '.wav': 'audio/wav',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
};

const server = createServer((req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  let file = normalize(join(ROOT, path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; } // no escaping the game folder
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': statSync(file).size,
    'Cache-Control': CACHE ? 'public, max-age=3600' : 'no-store',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
});

let port = args[0] ? Number(args[0]) : 8140;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && port < 8200) { port += 1; server.listen(port, '127.0.0.1'); return; }
  console.error(e.message);
  process.exit(1);
});
server.on('listening', async () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`Last Light Rescue is running at ${url}  (close this window to stop it)`);
  if (OPEN) {
    const { spawn } = await import('node:child_process');
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
  }
});
server.listen(port, '127.0.0.1');
