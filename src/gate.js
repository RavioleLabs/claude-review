// Password gate. With a password in .review/gate.env, every request needs a signed cookie, except requests made
// directly from this machine (your own browser, the screenshot renderer). One wrong password per address (by default)
// locks it out for an hour; only the first few devices that enter the password are let in (three by default), each
// with its own cookie, listed in .review/devices.json. Changing the password signs everyone out and empties the list.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeEnvFile } from './store.js';
import { loginPage } from './pages.js';
import { langFrom } from './i18n.js';

const COOKIE = 'claude_review';
const COOKIE_DAYS = 30;
export const DEFAULT_ATTEMPTS = 1;
export const DEFAULT_DEVICES = 3;
export const LOCKOUT_MS = 60 * 60 * 1000;
const SEEN_EVERY_MS = 10 * 60 * 1000;

const WORDS = ['amber', 'birch', 'cedar', 'delta', 'ember', 'fjord', 'grove', 'harbor', 'indigo', 'juniper', 'kelp', 'lumen', 'maple', 'nectar', 'onyx', 'pepper', 'quartz', 'river', 'sable', 'tundra', 'umber', 'velvet', 'willow', 'zephyr'];

/** Easy to type on a phone, hard to guess: three words and two digits. */
export function generatePassword() {
  const pick = () => WORDS[randomInt(WORDS.length)];
  return `${pick()}-${pick()}-${pick()}-${randomInt(10, 100)}`;
}

export function setPassword(store, password, host) {
  mkdirSync(store.root, { recursive: true });
  const current = store.gate();
  writeEnvFile(store.paths.gateEnv, { REVIEW_PASSWORD: password, REVIEW_HOST: host ?? current.host });
  store.saveDevices([]); // their cookies are signed with the old password: every spot is free again
}

function secret(store) {
  if (!existsSync(store.paths.gateSecret)) {
    mkdirSync(store.root, { recursive: true });
    writeFileSync(store.paths.gateSecret, randomBytes(32).toString('hex'), { mode: 0o600 });
    chmodSync(store.paths.gateSecret, 0o600);
  }
  return readFileSync(store.paths.gateSecret, 'utf8').trim();
}

/** Signature of a device id, tied to the current password: a new password invalidates every cookie. */
function signature(store, password, id) {
  return createHmac('sha256', secret(store)).update(`claude-review:${password}:${id}`).digest('hex');
}

/** Cookie value of a registered device: `<id>.<signature>` (empty when there is no password). */
export function deviceCookie(store, id) {
  const { password } = store.gate();
  return password ? `${id}.${signature(store, password, id)}` : '';
}

/** “iPhone · Safari”: enough to tell your devices apart in `claude-review devices`. */
export function deviceLabel(userAgent = '') {
  const ua = String(userAgent);
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux|CrOS/.test(ua) ? 'Linux' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${system} · ${browser}`;
}

function sameSecret(a, b) {
  // Hash both sides so the comparison is constant-time whatever the lengths.
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

function cookieOf(req) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return '';
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * The address bar says localhost. A web page can point its own domain at 127.0.0.1 (DNS rebinding) and reach this port
 * from your browser: its requests arrive from loopback too, but with its own name in Host, so they still need the password.
 */
export function loopbackHost(host) {
  const name = String(host ?? '').toLowerCase().replace(/:\d+$/, '');
  return name === 'localhost' || name.endsWith('.localhost') || name === '127.0.0.1' || name === '[::1]';
}

/** A request typed on this machine, not relayed by a tunnel or coming from the network. */
export function isLocal(req) {
  return LOOPBACK.has(req.socket.remoteAddress ?? '') && loopbackHost(req.headers.host) && !req.headers['cf-connecting-ip'] && !req.headers['x-forwarded-for'];
}

function clientAddress(req) {
  // Tunnel headers are only trusted when the tunnel itself connects from this machine.
  if (LOOPBACK.has(req.socket.remoteAddress ?? '')) {
    const cf = req.headers['cf-connecting-ip'];
    const xff = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (cf) return String(cf);
    if (xff) return xff;
  }
  return req.socket.remoteAddress ?? '?';
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4096) {
        reject(new Error('form too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(new URLSearchParams(body)));
    req.on('error', reject);
  });
}

function safeNext(value) {
  const v = String(value ?? '');
  return v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/__gate') ? v : '/';
}

/** The registered device whose valid cookie the request carries, or null. */
export function deviceOf(store, req) {
  const { password } = store.gate();
  const [id, mac] = cookieOf(req).split('.');
  if (!password || !/^[a-f0-9]{24}$/.test(id ?? '') || !mac || !sameSecret(mac, signature(store, password, id))) return null;
  return store.devices().find((d) => d.id === id) ?? null;
}

/** Whether a request may reach the app (used for WebSocket upgrades, which bypass the middleware chain). */
export function requestAllowed(store, req) {
  const { password } = store.gate();
  return !password || isLocal(req) || Boolean(deviceOf(store, req));
}

/**
 * Connect-style middleware. `lang` is 'auto' (Accept-Language) or a UI language code; `attempts` wrong passwords per
 * address before the lockout; `devices` how many devices may sign in (0: no limit). Sets `req.reviewer` to the device
 * label, or 'this computer', for the routes behind it.
 * Authenticated responses are never cached (`no-store`), so reviewers never see stale styles.
 */
export function createGate(store, { lang = 'auto', attempts = DEFAULT_ATTEMPTS, devices = DEFAULT_DEVICES } = {}) {
  const maxAttempts = Math.max(1, Number(attempts) || DEFAULT_ATTEMPTS);
  const maxDevices = Math.max(0, Number(devices ?? DEFAULT_DEVICES));
  const recentFailures = (ip) => (store.lockouts()[ip] ?? []).filter((t) => Date.now() - t < LOCKOUT_MS);
  const recordFailure = (ip) => {
    const now = Date.now();
    const all = Object.fromEntries(Object.entries(store.lockouts()).map(([k, list]) => [k, list.filter((t) => now - t < LOCKOUT_MS)]).filter(([, list]) => list.length));
    all[ip] = [...(all[ip] ?? []), now];
    store.saveLockouts(all);
    return all[ip].length;
  };
  const clearFailures = (ip) => {
    const all = store.lockouts();
    if (!(ip in all)) return;
    delete all[ip];
    store.saveLockouts(all);
  };
  /** Keeps `lastSeen` roughly current without writing the file on every request. */
  const touch = (device) => {
    if (Date.now() - Date.parse(device.lastSeen ?? 0) < SEEN_EVERY_MS) return;
    const now = new Date().toISOString();
    store.saveDevices(store.devices().map((d) => (d.id === device.id ? { ...d, lastSeen: now } : d)));
  };

  return async function gate(req, res, next) {
    const { password } = store.gate();
    if (!password) {
      req.reviewer = isLocal(req) ? 'this computer' : 'reviewer';
      return next();
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const L = langFrom(lang, req.headers['accept-language']);
    const html = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(body);
    };
    try {
      if (url.pathname === '/__gate' && req.method === 'POST') {
        const ip = clientAddress(req);
        if (recentFailures(ip).length >= maxAttempts) return html(429, loginPage({ L, next: '/', error: L.loginLocked }));
        const form = await readForm(req);
        const nextUrl = safeNext(form.get('next'));
        if (!sameSecret(form.get('password') ?? '', password)) {
          const locked = recordFailure(ip) >= maxAttempts;
          return html(locked ? 429 : 401, loginPage({ L, next: nextUrl, error: locked ? L.loginLocked : L.loginWrong }));
        }
        clearFailures(ip);
        let device = deviceOf(store, req);
        if (!device) {
          const list = store.devices();
          if (maxDevices && list.length >= maxDevices) return html(403, loginPage({ L, next: nextUrl, error: L.loginFull(maxDevices) }));
          const now = new Date().toISOString();
          device = { n: list.reduce((max, d) => Math.max(max, d.n), 0) + 1, id: randomBytes(12).toString('hex'), label: deviceLabel(req.headers['user-agent']), firstSeen: now, lastSeen: now };
          store.saveDevices([...list, device]);
        }
        const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
        res.statusCode = 303;
        res.setHeader('Set-Cookie', `${COOKIE}=${deviceCookie(store, device.id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86400}${secure ? '; Secure' : ''}`);
        res.setHeader('Location', nextUrl);
        return res.end();
      }
      if (url.pathname === '/__gate/logout') {
        res.statusCode = 303;
        res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
        res.setHeader('Location', '/');
        return res.end();
      }
      if (isLocal(req)) {
        req.reviewer = 'this computer';
        return next();
      }
      const device = deviceOf(store, req);
      if (device) {
        touch(device);
        req.reviewer = device.label;
        return next();
      }
      const navigation = req.headers['sec-fetch-dest'] === 'document' || String(req.headers.accept ?? '').includes('text/html');
      if (navigation && req.method === 'GET') return html(401, loginPage({ L, next: url.pathname + url.search, error: '' }));
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end('{"error":"password required"}');
    } catch (err) {
      html(500, `<!doctype html><p>${String(err instanceof Error ? err.message : err).replace(/</g, '&lt;')}</p>`);
    }
  };
}
