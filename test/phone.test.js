import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import { after, before, test } from 'node:test';
import { startProxy } from '../src/proxy.js';
import { createStore } from '../src/store.js';
import { request, tempDir } from './helpers.js';

// The phone frame must never bounce a tab back and forth, whatever the browser says about itself. These tests browse the
// real proxy and run the scripts it serves in a small model of a tab: on a phone (or a phone emulator), a page is laid
// out 980px wide until its viewport meta is read, so a script placed before that meta sees a desktop-wide page.

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/145.0.7632.6 Safari/537.36';
const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />';

let upstream;
let proxy;
let base;

before(async () => {
  upstream = http.createServer((req, res) => {
    const meta = req.url.startsWith('/no-viewport') ? '' : VIEWPORT;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="fr"><head><script type="module" src="/@vite/client"></script><meta charset="UTF-8" />${meta}<title>app</title></head><body><div id="root"></div></body></html>`);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  proxy = await startProxy({ store: createStore(tempDir()), target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', phoneFrame: true, screenshots: false });
  base = `http://127.0.0.1:${proxy.address().port}`;
});

after(() => {
  proxy.close();
  upstream.close();
});

/** A browser tab: what its scripts can read, and a sessionStorage that lasts as long as the tab. */
function tab({ ua, touchPoints = 0, hover = 'hover', pointer = 'fine', width, phone = false, mobileHint, storage = 'ok' }) {
  const saved = new Map();
  const sessionStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
  const headers = { 'user-agent': ua, accept: 'text/html', 'sec-fetch-dest': 'document', ...(mobileHint ? { 'sec-ch-ua-mobile': mobileHint } : {}) };
  return { ua, touchPoints, hover, pointer, width, phone, storage, saved, sessionStorage, headers };
}

/** Classic scripts of the page's <head>, in order, each with whether the viewport meta comes before it. */
async function headScripts(html) {
  const head = html.slice(0, html.indexOf('</head>'));
  const meta = head.search(/<meta[^>]+name="?viewport/);
  const scripts = [];
  for (const m of head.matchAll(/<script([^>]*)>([^]*?)<\/script>/g)) {
    if (/type="module"/.test(m[1])) continue;
    const src = m[1].match(/src="([^"]+)"/)?.[1];
    const code = src ? (await request(base + src)).text : m[2];
    scripts.push({ code, afterViewport: meta >= 0 && meta < m.index });
  }
  return scripts;
}

/** Runs one script as the tab would; returns where it sends the tab, or null. */
function run(t, path, { code, afterViewport }) {
  const width = t.phone && !afterViewport ? 980 : t.width;
  const url = new URL(path, 'http://review.test');
  let target = null;
  const matchMedia = (query) => ({
    matches: [...query.matchAll(/\(([\w-]+):\s*([\w-]+)\)/g)].every(([, feature, value]) =>
      feature === 'min-width' ? width >= parseInt(value, 10) : t[feature] === value),
  });
  const context = {
    navigator: { userAgent: t.ua, maxTouchPoints: t.touchPoints },
    location: { pathname: url.pathname, search: url.search, hash: url.hash, replace: (to) => { target ??= to; } },
    matchMedia,
    innerWidth: width,
  };
  Object.defineProperty(context, 'sessionStorage', {
    get() {
      if (t.storage === 'blocked') throw new Error('SecurityError');
      return t.sessionStorage;
    },
  });
  context.window = context;
  context.top = context;
  vm.runInNewContext(code, context);
  return target;
}

/** Opens a path in the tab and follows every redirect (HTTP or script) until the tab settles. */
async function browse(t, path) {
  const visited = [path];
  for (let i = 0; i < 8; i++) {
    const res = await request(base + path, { headers: t.headers });
    let next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) {
      for (const script of await headScripts(res.text)) {
        next = run(t, path, script);
        if (next) break;
      }
    }
    if (!next) return { at: path, visited, framed: res.text.includes('<iframe name="claude-review-phone"') };
    path = next;
    visited.push(path);
  }
  assert.fail(`redirect loop: ${visited.join(' → ')}`);
}

test('Mac user agent emulating a touch phone, media still hover/fine: the site stays, no loop', async () => {
  const t = tab({ ua: MAC, touchPoints: 1, width: 390, phone: true });
  assert.deepEqual(await browse(t, '/bibliotheque/concentration-curl'), { at: '/bibliotheque/concentration-curl', visited: ['/bibliotheque/concentration-curl'], framed: false });
  // Opened on the frame address, it is sent to the site once and stays there.
  assert.deepEqual((await browse(t, '/__phone/bibliotheque/concentration-curl')).visited, ['/__phone/bibliotheque/concentration-curl', '/bibliotheque/concentration-curl']);
});

test('Mac user agent emulating a touch phone, media coarse/none: the site stays', async () => {
  const t = tab({ ua: MAC, touchPoints: 1, hover: 'none', pointer: 'coarse', width: 390, phone: true });
  assert.deepEqual((await browse(t, '/bibliotheque/concentration-curl')).visited, ['/bibliotheque/concentration-curl']);
});

test('a real iPhone gets the site, even from a frame link', async () => {
  const t = tab({ ua: IPHONE, touchPoints: 5, hover: 'none', pointer: 'coarse', width: 390, phone: true });
  assert.deepEqual((await browse(t, '/bibliotheque/concentration-curl')).visited, ['/bibliotheque/concentration-curl']);
  assert.deepEqual(await browse(t, '/__phone/bibliotheque/concentration-curl'), { at: '/bibliotheque/concentration-curl', visited: ['/__phone/bibliotheque/concentration-curl', '/bibliotheque/concentration-curl'], framed: false });
});

test('a computer 1440px wide is sent into the frame and kept there, on every visit', async () => {
  const t = tab({ ua: MAC, width: 1440 });
  assert.deepEqual(await browse(t, '/bibliotheque/concentration-curl?x=1'), { at: '/__phone/bibliotheque/concentration-curl?x=1', visited: ['/bibliotheque/concentration-curl?x=1', '/__phone/bibliotheque/concentration-curl?x=1'], framed: true });
  assert.equal(t.saved.size, 0, 'the frame clears the redirect mark once it keeps the reviewer');
  assert.equal((await browse(t, '/bienvenue')).at, '/__phone/bienvenue');
});

test('the server and the page disagree (Mac user agent with Sec-CH-UA-Mobile: ?1): one round trip, then the site stays', async () => {
  const t = tab({ ua: MAC, width: 1440, mobileHint: '?1' });
  assert.deepEqual(await browse(t, '/bibliotheque/concentration-curl'), {
    at: '/bibliotheque/concentration-curl',
    visited: ['/bibliotheque/concentration-curl', '/__phone/bibliotheque/concentration-curl', '/bibliotheque/concentration-curl'],
    framed: false,
  });
});

test('a page without a viewport meta, in a phone emulator: one round trip, then the site stays', async () => {
  const t = tab({ ua: MAC, touchPoints: 1, width: 390, phone: true });
  assert.deepEqual((await browse(t, '/no-viewport')).visited, ['/no-viewport', '/__phone/no-viewport', '/no-viewport']);
});

test('without sessionStorage, the site is shown as is rather than risk a loop', async () => {
  const t = tab({ ua: MAC, width: 1440, storage: 'blocked' });
  assert.deepEqual((await browse(t, '/bienvenue')).visited, ['/bienvenue']);
});
