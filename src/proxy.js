// Review proxy: sits in front of any dev server (Vite, Next.js, Astro, Rails, a static server…), adds the review
// overlay to every page, serves the review endpoints and guards remote access with the password gate.
// The project itself is never modified.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { createGate, requestAllowed } from './gate.js';
import { createPublisher } from './publish.js';
import { createReloader } from './reload.js';
import { createReviewRoutes } from './routes.js';

const OVERLAY_TAG = '<script type="module" src="/__review/overlay.js"></script>';
const PHONE_TAG = '<script src="/__review/phone.js"></script>';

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

/** Adds the overlay (and the phone-frame redirect) to a full HTML document. */
export function injectOverlay(html, { phoneFrame = false } = {}) {
  let out = html;
  if (phoneFrame) out = /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (m) => m + PHONE_TAG) : PHONE_TAG + out;
  const lastBody = out.toLowerCase().lastIndexOf('</body>');
  return lastBody >= 0 ? out.slice(0, lastBody) + OVERLAY_TAG + out.slice(lastBody) : out + OVERLAY_TAG;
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
 * @param o.cwd          project folder (default: the current directory): watched by `reload`, where `publish` runs
 * @param o.reload       reload open pages when project files change (dev servers without hot reload)
 * @param o.attempts     wrong passwords per address before an hour of lockout (default 1)
 * @param o.devices      how many devices may sign in with the password (default 3, 0 = no limit)
 * @param o.publish      `{ command, label }`: the publish button (see src/publish.js)
 * @param o.onPublish    callback(state) when a publish ends
 * @returns {Promise<import('node:http').Server>}
 */
export function startProxy({ store, target, port = 5180, host = '0.0.0.0', lang = 'auto', phoneFrame = false, screenshots = true, onComment, cwd = process.cwd(), reload = false, attempts, devices, publish, onPublish, onReload }) {
  const upstream = new URL(target);
  const secure = upstream.protocol === 'https:';
  const client = secure ? https : http;
  const upstreamPort = Number(upstream.port) || (secure ? 443 : 80);
  const gate = createGate(store, { lang, attempts, devices });
  const reloader = reload ? createReloader({ root: cwd, reviewDir: store.root, target, onReload }) : null;
  const publisher = publish?.command ? createPublisher(store, { command: publish.command, label: publish.label, cwd, onFinish: onPublish }) : null;
  const routes = createReviewRoutes(store, { lang, screenshots, onComment, reloader, publisher });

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
    const outgoing = client.request(
      { hostname: upstream.hostname, port: upstreamPort, method: req.method, path: req.url, headers: forwardHeaders(req), rejectUnauthorized: false },
      (incoming) => {
        const headers = { ...incoming.headers, 'cache-control': 'no-store' }; // reviewers always see the latest version
        delete headers.etag;
        delete headers['last-modified'];
        if (headers.location?.startsWith(upstream.origin)) headers.location = headers.location.slice(upstream.origin.length) || '/';
        const html = String(incoming.headers['content-type'] ?? '').includes('text/html');
        if (!html || !wantsDocument(req) || (incoming.statusCode ?? 200) >= 300) {
          res.writeHead(incoming.statusCode ?? 502, incoming.statusMessage, headers);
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
          delete headers['content-encoding'];
          delete headers['transfer-encoding'];
          delete headers['content-security-policy']; // a nonce-based policy would block the overlay (dev only)
          headers['content-length'] = String(Buffer.byteLength(body));
          res.writeHead(incoming.statusCode ?? 200, incoming.statusMessage, headers);
          res.end(body);
        });
      },
    );
    outgoing.on('error', (err) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(unreachable(upstream.origin, err.code ?? err.message, Boolean(reloader)));
    });
    req.pipe(outgoing);
  }

  const server = http.createServer((req, res) => {
    gate(req, res, () => routes(req, res, () => forward(req, res)));
  });
  server.on('close', () => {
    reloader?.close();
    publisher?.cancel(); // never leave a publish running without anyone to follow it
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
