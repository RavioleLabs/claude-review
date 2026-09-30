// Password gate. With a password in .review/gate.env, every request needs a signed cookie — except requests made
// directly from this machine (your own browser, the screenshot renderer). Three wrong passwords per address, then
// one hour of lockout. Changing the password signs everyone out.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeEnvFile } from './store.js';
import { loginPage } from './pages.js';
import { langFrom } from './i18n.js';

const COOKIE = 'claude_review';
const COOKIE_DAYS = 30;
export const MAX_FAILURES = 3;
export const LOCKOUT_MS = 60 * 60 * 1000;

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
}

function secret(store) {
  if (!existsSync(store.paths.gateSecret)) {
    mkdirSync(store.root, { recursive: true });
    writeFileSync(store.paths.gateSecret, randomBytes(32).toString('hex'), { mode: 0o600 });
    chmodSync(store.paths.gateSecret, 0o600);
  }
  return readFileSync(store.paths.gateSecret, 'utf8').trim();
}

/** Cookie value proving knowledge of the current password (empty when there is no password). */
export function cookieValue(store) {
  const { password } = store.gate();
  return password ? createHmac('sha256', secret(store)).update(`claude-review:${password}`).digest('hex') : '';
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

/** A request typed on this machine, not relayed by a tunnel or coming from the network. */
export function isLocal(req) {
  return LOOPBACK.has(req.socket.remoteAddress ?? '') && !req.headers['cf-connecting-ip'] && !req.headers['x-forwarded-for'];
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

/** Whether a request may reach the app (used for WebSocket upgrades, which bypass the middleware chain). */
export function requestAllowed(store, req) {
  const { password } = store.gate();
  return !password || isLocal(req) || sameSecret(cookieOf(req), cookieValue(store));
}

/**
 * Connect-style middleware. `lang` is 'auto' (Accept-Language) or a UI language code.
 * Authenticated responses are never cached (`no-store`), so reviewers never see stale styles.
 */
export function createGate(store, { lang = 'auto' } = {}) {
  const failures = new Map();
  const recentFailures = (ip) => {
    const now = Date.now();
    const list = (failures.get(ip) ?? []).filter((t) => now - t < LOCKOUT_MS);
    failures.set(ip, list);
    return list;
  };

  return async function gate(req, res, next) {
    const { password } = store.gate();
    if (!password) return next();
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
        const recent = recentFailures(ip);
        if (recent.length >= MAX_FAILURES) return html(429, loginPage({ L, next: '/', error: L.loginLocked }));
        const form = await readForm(req);
        const nextUrl = safeNext(form.get('next'));
        if (!sameSecret(form.get('password') ?? '', password)) {
          recent.push(Date.now());
          const locked = recent.length >= MAX_FAILURES;
          return html(locked ? 429 : 401, loginPage({ L, next: nextUrl, error: locked ? L.loginLocked : L.loginWrong }));
        }
        failures.delete(ip);
        const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
        res.statusCode = 303;
        res.setHeader('Set-Cookie', `${COOKIE}=${cookieValue(store)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86400}${secure ? '; Secure' : ''}`);
        res.setHeader('Location', nextUrl);
        return res.end();
      }
      if (url.pathname === '/__gate/logout') {
        res.statusCode = 303;
        res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`);
        res.setHeader('Location', '/');
        return res.end();
      }
      if (isLocal(req) || sameSecret(cookieOf(req), cookieValue(store))) return next();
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
