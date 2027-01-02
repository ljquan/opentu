// Local acceptance only. Certificates and rollback artifacts are supplied by the caller.
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createHttpServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';

const current = resolve(process.env.DIRECTOR_DIST || 'dist/apps/web');
const port = Number(process.env.DIRECTOR_PORT || '7203');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('DIRECTOR_PORT must be a valid TCP port');
}
const https = process.env.DIRECTOR_HTTPS === '1';
const previous =
  process.env.DIRECTOR_ROLLBACK_DIST &&
  resolve(process.env.DIRECTOR_ROLLBACK_DIST);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
const handler = (req, res) => {
  const url = new URL(req.url, 'https://localhost');
  // WebKit Service Worker requests can bypass Playwright context routing.
  // Keep this public, read-only fixture at the actual HTTP boundary as well.
  if (url.pathname === '/__opentu_tuzi_session__/api/pricing') {
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ success: true, data: [] }));
    return;
  }
  if (
    previous &&
    ['/_acceptance/current', '/_acceptance/baseline'].includes(url.pathname)
  ) {
    res.writeHead(302, {
      'Set-Cookie': `acceptance-baseline=${
        url.pathname.endsWith('baseline') ? '1' : '0'
      }; Path=/; ${https ? 'Secure; ' : ''}SameSite=Strict`,
      Location: '/',
    });
    res.end();
    return;
  }
  const root =
    previous &&
    /(?:^|;\s*)acceptance-baseline=1(?:;|$)/.test(req.headers.cookie || '')
      ? previous
      : current;
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = resolve(root, '.' + pathname);
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if (statSync(file).isDirectory()) file = resolve(file, 'index.html');
    res.setHeader(
      'Content-Type',
      types[extname(file)] || 'application/octet-stream'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.end(readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
};
const server = https
  ? createHttpsServer(
      {
        key: readFileSync(process.env.ACCEPTANCE_TLS_KEY),
        cert: readFileSync(process.env.ACCEPTANCE_TLS_CERT),
      },
      handler
    )
  : createHttpServer(handler);
server.listen(port, '127.0.0.1');
const stop = () => server.close(() => process.exit(0));
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
