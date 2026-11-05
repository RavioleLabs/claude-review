import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startProxy } from '../src/proxy.js';
import { createStore } from '../src/store.js';
import { request, tempDir } from './helpers.js';

// Through a tunnel, every reload used to download the whole app again (no-store, ETags removed): about 17 MB and 277
// requests for the reviewed app, against 46 kB straight from Vite. The dev server's own caching now goes through, kept
// private so the tunnel's CDN never stores what sits behind the password; pages with the overlay are never cached.

let upstream;
let proxy;
let base;
let store;
let upstreamClosed;

before(async () => {
  upstream = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/src/mod.js') {
      // Like Vite for a source module: revalidate every time, weak ETag, 304 when unchanged.
      if (req.headers['if-none-match'] === 'W/"mod-1"') {
        res.writeHead(304, { etag: 'W/"mod-1"' });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache', etag: 'W/"mod-1"' });
      return res.end('export const a = 1;');
    }
    if (url.pathname === '/node_modules/.vite/deps/react.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=31536000,immutable', etag: 'W/"dep-1"' });
      return res.end('export default {};');
    }
    if (url.pathname === '/static.css') {
      res.writeHead(200, { 'content-type': 'text/css', 'last-modified': 'Sat, 17 Oct 2026 10:00:00 GMT' });
      return res.end('body{}');
    }
    if (url.pathname === '/shared.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=60, s-maxage=600' });
      return res.end('1');
    }
    if (url.pathname === '/broken.js') {
      res.writeHead(500, { 'content-type': 'text/plain', 'cache-control': 'max-age=60' });
      return res.end('Internal server error');
    }
    if (url.pathname === '/slow.js') {
      upstreamClosed = new Promise((resolve) => res.on('close', resolve));
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.write('// début\n');
      return; // never ends by itself
    }
    if (url.pathname === '/late.js') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/javascript' });
        res.end('1');
      }, 120);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag: '"page-1"', 'cache-control': 'max-age=60' });
    res.end('<!doctype html><html><head><title>t</title></head><body>app</body></html>');
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  store = createStore(tempDir());
  proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false, slowMs: 80 });
  base = `http://127.0.0.1:${proxy.address().port}`;
});

after(() => {
  proxy.close();
  upstream.close();
});

const page = { accept: 'text/html', 'sec-fetch-dest': 'document' };

test('a page with the overlay is never cached, whatever the dev server says', async () => {
  const res = await request(`${base}/`, { headers: page });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('etag'), null);
});

test('a source module keeps its ETag and revalidates: an unchanged module comes back as 304', async () => {
  const first = await request(`${base}/src/mod.js`);
  assert.equal(first.headers.get('cache-control'), 'private, no-cache');
  assert.equal(first.headers.get('etag'), 'W/"mod-1"');
  const again = await request(`${base}/src/mod.js`, { headers: { 'if-none-match': 'W/"mod-1"' } });
  assert.equal(again.status, 304);
  assert.equal(again.text, '');
});

test('pre-bundled dependencies stay immutable in the browser, never in a shared cache', async () => {
  const res = await request(`${base}/node_modules/.vite/deps/react.js?v=1f1f4047`);
  assert.equal(res.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.equal(res.headers.get('etag'), 'W/"dep-1"');
});

test('without a policy the browser revalidates every time; public or shared-cache directives become private', async () => {
  const css = await request(`${base}/static.css`);
  assert.equal(css.headers.get('cache-control'), 'private, no-cache');
  assert.equal(css.headers.get('last-modified'), 'Sat, 17 Oct 2026 10:00:00 GMT');
  assert.equal((await request(`${base}/shared.js`)).headers.get('cache-control'), 'private, max-age=60');
});

test('errors are never cached', async () => {
  const res = await request(`${base}/broken.js`);
  assert.equal(res.status, 500);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('a request dropped by the browser is dropped upstream too', async () => {
  const controller = new AbortController();
  const res = await fetch(`${base}/slow.js`, { signal: controller.signal });
  assert.equal(res.status, 200);
  controller.abort();
  const closed = await Promise.race([upstreamClosed.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 2000))]);
  assert.equal(closed, true, 'the dev server still streams to nobody');
});

test('slow requests are written to .review/proxy-slow.log, without the query string', async () => {
  await request(`${base}/late.js?token=secret`);
  const file = join(store.root, 'proxy-slow.log');
  // Written when the response closes, just after the client got its body.
  for (let i = 0; i < 50 && !(existsSync(file) && readFileSync(file, 'utf8').includes('/late.js')); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const line = readFileSync(file, 'utf8').trim().split('\n').find((l) => l.includes('/late.js'));
  assert.match(line, /^\S+Z GET \/late\.js 200 headers=\d+ms total=\d+ms$/);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret/);
});
