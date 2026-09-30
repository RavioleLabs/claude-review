import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Temporary project folders, removed when the test process exits.
const created = [];
process.on('exit', () => created.forEach((d) => rmSync(d, { recursive: true, force: true })));

export function tempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'claude-review-'));
  created.push(dir);
  return dir;
}

export const tempDir = () => join(tempProject(), '.review');

/** A tiny "dev server": an HTML page, a script, a JSON endpoint and a redirect. */
export function startUpstream() {
  const server = http.createServer((req, res) => {
    if (req.url === '/api') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ host: req.headers.host, origin: req.headers.origin ?? null }));
    }
    if (req.url === '/go') {
      res.writeHead(302, { location: `http://${req.headers.host}/landing` });
      return res.end();
    }
    if (req.url === '/app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=31536000' });
      return res.end('console.log("app")');
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag: '"abc"', 'content-security-policy': "script-src 'nonce-x'" });
    res.end('<!doctype html><html><head><title>t</title></head><body><h1>Hello</h1></body></html>');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

export async function request(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(url, { method, headers, body, redirect: 'manual' });
  return { status: res.status, headers: res.headers, text: await res.text() };
}
