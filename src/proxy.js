// Review proxy: sits in front of any dev server (Vite, Next.js, Astro, Rails, a static server…), adds the review
// overlay to every page, serves the review endpoints and guards remote access with the password gate.
// The project itself is never modified.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { join } from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { createGate, requestAllowed } from './gate.js';
import { createBoard, serveSharedShot } from './board.js';
import { createPublisher } from './publish.js';
import { createReloader } from './reload.js';
import { createReviewRoutes } from './routes.js';

const OVERLAY_TAG = '<script type="module" src="/__review/overlay.js"></script>';
const PHONE_TAG = '<script src="/__review/phone.js"></script>';
const VIEWPORT_META = /<meta\b[^>]*\bname\s*=\s*["']?viewport\b[^>]*>/i;

function decode(buffer, encoding) {
  switch (String(encoding ?? '').toLowerCase()) {
    case 'gzip':
      return zlib.gunzipSync(buffer);
    case 'deflate':
      return zlib.inflateSync(buffer);
    case 'br':
      return zlib.brotliDecompressSync(buffer);
    default:
      return buffer;
  }
}

/** Adds the overlay (and the phone-frame redirect) to a full HTML document. The redirect goes right after the viewport
 * meta: before it, a phone lays the page out 980px wide and would be taken for a computer. */
export function injectOverlay(html, { phoneFrame = false } = {}) {
  let out = html;
  if (phoneFrame) {
    const anchor = VIEWPORT_META.test(out) ? VIEWPORT_META : /<head[^>]*>/i;
    out = anchor.test(out) ? out.replace(anchor, (m) => m + PHONE_TAG) : PHONE_TAG + out;
  }
  const lastBody = out.toLowerCase().lastIndexOf('</body>');
  return lastBody >= 0 ? out.slice(0, lastBody) + OVERLAY_TAG + out.slice(lastBody) : out + OVERLAY_TAG;
}

/**
 * Cache headers of a forwarded response. A page gets the overlay injected: never cached. Everything else keeps the dev
 * server's own policy (Vite: modules revalidated with their ETag, pre-bundled deps immutable), made private so the
 * tunnel's CDN never stores a response from behind the password; with no policy, the browser revalidates every time.
 */
export function cachePolicy(headers, { document = false, status = 200 } = {}) {
  const out = { ...headers };
  if (document || status >= 400) {
    out['cache-control'] = 'no-store';
    if (document) {
      delete out.etag;
      delete out['last-modified'];
    }
    return out;
  }
  if (status === 304 && !headers['cache-control']) return out; // the browser keeps what it stored with the 200
  const kept = String(headers['cache-control'] ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter((d) => d && !/^(public|private|s-maxage|proxy-revalidate)\b/i.test(d));
  out['cache-control'] = ['private', ...(kept.length ? kept : ['no-cache'])].join(', ');
  return out;
}

const SLOW_LOG_BYTES = 512 * 1024;

/** One line per slow request in .review/proxy-slow.log (path only, never the query), rotated at 512 kB. */
function logSlow(store, line) {
  try {
    mkdirSync(store.root, { recursive: true });
    const file = join(store.root, 'proxy-slow.log');
    try {
      if (statSync(file).size > SLOW_LOG_BYTES) renameSync(file, `${file}.1`);
    } catch {
      // no log yet
    }
    appendFileSync(file, `${line}\n`);
  } catch {
    // a log must never break the review
  }
}

/** A page load (not an XHR/fetch fragment): only those get the overlay. */
function wantsDocument(req) {
  const dest = req.headers['sec-fetch-dest'];
  if (dest) return dest === 'document' || dest === 'iframe';
  return req.method === 'GET' && String(req.headers.accept ?? '').includes('text/html') && !req.headers['hx-request'] && !req.headers['x-requested-with'];
}

function unreachable(target, error, retry) {
  // With reload on, the dev server is probably restarting after a change: try again by itself.
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${retry ? '<meta http-equiv="refresh" content="2">' : ''}<title>Dev server not answering</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 16px;color:#17191c">
<h1 style="font-size:22px">Your dev server isn’t answering</h1>
<p>claude-review forwards this page to <code>${target}</code>, which refused the connection (${error}). Start your dev server, then reload.</p></body>`;
}

/**
 * @param {object} o
 * @param o.store        review store (src/store.js)
 * @param o.target       dev server URL, e.g. http://localhost:5173
 * @param o.port         port to listen on
 * @param o.host         interface to listen on ('0.0.0.0' = reachable from the local network)
 * @param o.lang         UI language: 'auto' | 'en' | 'fr'
 * @param o.phoneFrame   open desktop visitors inside a phone frame
 * @param o.screenshots  render a screenshot per comment
 * @param o.onComment    callback(comment)
 * @param o.slowMs       requests slower than this (ms) are written to .review/proxy-slow.log (default 5 s)
 * @param o.cwd          project folder (default: the current directory): watched by `reload`, where `publish` runs
 * @param o.reload       reload open pages when project files change (dev servers without hot reload)
 * @param o.attempts     wrong passwords per address before an hour of lockout (default 1)
 * @param o.devices      how many devices may sign in with the password (default 3, 0 = no limit)
 * @param o.publish      `{ command, label }`: the publish button (see src/publish.js)
 * @param o.onPublish    callback(state) when a publish ends
 * @param o.board        `{ command, watch }`: the screens board (see src/board.js)
 * @param o.onBoard      callback(state) when a board capture ends
 * @returns {Promise<import('node:http').Server>}
 */
export function startProxy({ store, target, port = 5180, host = '0.0.0.0', lang = 'auto', phoneFrame = false, screenshots = true, onComment, cwd = process.cwd(), reload = false, attempts, devices, publish, onPublish, onReload, board: boardOptions, onBoard, slowMs = 5000 }) {
  const upstream = new URL(target);
  const secure = upstream.protocol === 'https:';
  const client = secure ? https : http;
  const upstreamPort = Number(upstream.port) || (secure ? 443 : 80);
  const gate = createGate(store, { lang, attempts, devices });
  const reloader = reload ? createReloader({ root: cwd, reviewDir: store.root, target, onReload }) : null;
  const publisher = publish?.command ? createPublisher(store, { command: publish.command, label: publish.label, cwd, onFinish: onPublish }) : null;
  const board = boardOptions?.command ? createBoard(store, { command: boardOptions.command, watch: boardOptions.watch, cwd, onRun: onBoard }) : null;
  board?.run('start');
  const routes = createReviewRoutes(store, { lang, screenshots, onComment, reloader, publisher, board });

  const forwardHeaders = (req) => {
    const headers = { ...req.headers, host: upstream.host, 'accept-encoding': 'identity' };
    if (headers.origin) headers.origin = upstream.origin;
    if (headers.referer) {
      try {
        const ref = new URL(headers.referer);
        headers.referer = upstream.origin + ref.pathname + ref.search;
      } catch {
        delete headers.referer;
      }
    }
    headers['x-forwarded-host'] = req.headers.host ?? '';
    headers['x-forwarded-proto'] = req.headers['x-forwarded-proto'] ?? (req.socket.encrypted ? 'https' : 'http');
    return headers;
  };

  function forward(req, res) {
    const started = Date.now();
    let headersMs;
    // Through a tunnel, a request can take minutes: note the slow ones (headers late = dev server, else transfer).
    res.on('close', () => {
      const total = Date.now() - started;
      if (total < slowMs) return;
      const path = String(req.url ?? '/').split('?')[0];
      const status = res.headersSent ? res.statusCode : '-';
      logSlow(store, `${new Date(started).toISOString()} ${req.method} ${path} ${status} headers=${headersMs ?? '-'}ms total=${total}ms${res.writableFinished ? '' : ' aborted'}`);
    });
    const outgoing = client.request(
      { hostname: upstream.hostname, port: upstreamPort, method: req.method, path: req.url, headers: forwardHeaders(req), rejectUnauthorized: false },
      (incoming) => {
        headersMs = Date.now() - started;
        incoming.on('error', () => res.destroy()); // transfer cut on either side
        const status = incoming.statusCode ?? 502;
        const headers = { ...incoming.headers };
        if (headers.location?.startsWith(upstream.origin)) headers.location = headers.location.slice(upstream.origin.length) || '/';
        const html = String(incoming.headers['content-type'] ?? '').includes('text/html');
        if (!html || !wantsDocument(req) || status >= 300) {
          res.writeHead(status, incoming.statusMessage, cachePolicy(headers, { status }));
          incoming.pipe(res);
          return;
        }
        const chunks = [];
        incoming.on('data', (c) => chunks.push(c));
        incoming.on('end', () => {
          let body;
          try {
            body = injectOverlay(decode(Buffer.concat(chunks), incoming.headers['content-encoding']).toString('utf8'), { phoneFrame });
          } catch {
            body = Buffer.concat(chunks).toString('utf8');
          }
          const page = cachePolicy(headers, { document: true });
          delete page['content-encoding'];
          delete page['transfer-encoding'];
          delete page['content-security-policy']; // a nonce-based policy would block the overlay (dev only)
          page['content-length'] = String(Buffer.byteLength(body));
          res.writeHead(status, incoming.statusMessage, page);
          res.end(body);
        });
      },
    );
    // The browser gave up (reload, navigation, timeout): stop the dev server's transfer instead of streaming to nobody.
    res.on('close', () => {
      if (!res.writableFinished) outgoing.destroy();
    });
    outgoing.on('error', (err) => {
      if (res.headersSent || res.destroyed) return res.destroy();
      res.writeHead(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(unreachable(upstream.origin, err.code ?? err.message, Boolean(reloader)));
    });
    req.pipe(outgoing);
  }

  const server = http.createServer((req, res) => {
    // A live share link for the board's pictures (see src/board.js) is the only thing served without the password.
    if (serveSharedShot(store, req, res)) return;
    gate(req, res, () => routes(req, res, () => forward(req, res)));
  });
  server.on('close', () => {
    reloader?.close();
    publisher?.cancel(); // never leave a publish running without anyone to follow it
    board?.close();
  });

  // WebSockets (HMR): same password rule, then a raw pipe to the dev server with the host rewritten.
  server.on('upgrade', (req, socket, head) => {
    if (!requestAllowed(store, req)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    const connect = secure
      ? (cb) => tls.connect({ host: upstream.hostname, port: upstreamPort, servername: upstream.hostname, rejectUnauthorized: false }, cb)
      : (cb) => net.connect(upstreamPort, upstream.hostname, cb);
    const up = connect(() => {
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i];
        let value = req.rawHeaders[i + 1];
        if (/^host$/i.test(name)) value = upstream.host;
        else if (/^origin$/i.test(name)) value = upstream.origin;
        raw += `${name}: ${value}\r\n`;
      }
      up.write(`${raw}\r\n`);
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  return new Promise((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolveServer(server);
    });
  });
}
