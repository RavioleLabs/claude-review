import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { setPassword } from '../src/gate.js';
import { startProxy } from '../src/proxy.js';
import { createStore } from '../src/store.js';
import { request, startUpstream, tempDir } from './helpers.js';

let upstream;
let proxy;
let base;
let store;

before(async () => {
  upstream = await startUpstream();
  store = createStore(tempDir());
  proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false });
  base = `http://127.0.0.1:${proxy.address().port}`;
});

after(() => {
  proxy.close();
  upstream.close();
});

const page = { accept: 'text/html', 'sec-fetch-dest': 'document' };
const remote = { 'cf-connecting-ip': '203.0.113.7' }; // as if relayed by a tunnel

test('pages get the overlay, never cached, without a blocking CSP', async () => {
  const res = await request(`${base}/`, { headers: page });
  assert.equal(res.status, 200);
  assert.match(res.text, /<script type="module" src="\/__review\/overlay.js"><\/script><\/body>/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('etag'), null);
  assert.equal(res.headers.get('content-security-policy'), null);
});

test('assets and XHR pass through untouched; host, origin and redirects are rewritten', async () => {
  const js = await request(`${base}/app.js`);
  assert.equal(js.text, 'console.log("app")');
  const api = JSON.parse((await request(`${base}/api`, { headers: { origin: 'https://review.example.com' } })).text);
  assert.equal(api.host, `127.0.0.1:${upstream.address().port}`);
  assert.equal(api.origin, `http://127.0.0.1:${upstream.address().port}`);
  const go = await request(`${base}/go`);
  assert.equal(go.headers.get('location'), '/landing');
});

test('overlay bundle, phone frame and journal are served', async () => {
  const overlay = await request(`${base}/__review/overlay.js`);
  assert.match(overlay.text, /^const CONFIG = /);
  assert.match(overlay.text, /function t\(lang\)/);
  const phone = await request(`${base}/__phone/shop?x=1`);
  assert.match(phone.text, /<iframe name="claude-review-phone" src="\/shop\?x=1"/);
  const journal = await request(`${base}/__review/journal`, { headers: { 'accept-language': 'fr-FR,fr;q=0.9' } });
  assert.match(journal.text, /Journal des modifications/);
});

test('a comment is stored, listed as a pin, answered', async () => {
  const post = await request(`${base}/__review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ comment: 'Title too small', route: '/', target: { tag: 'h1', path: 'body > h1', rect: { x: 0, y: 0, width: 10, height: 10 } }, click: { x: 5, y: 5 }, html: '<html></html>' }),
  });
  assert.equal(post.status, 200);
  const { id } = JSON.parse(post.text);
  assert.equal(store.getComment(id).comment, 'Title too small');
  store.addReply(id, 'Title enlarged');
  const pins = JSON.parse((await request(`${base}/__review/pins?route=/`)).text).pins;
  assert.equal(pins[0].status, 'done');
  const replies = JSON.parse((await request(`${base}/__review/replies?after=0`)).text).replies;
  assert.equal(replies[0].text, 'Title enlarged');
  const bad = await request(`${base}/__review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"comment":"  "}' });
  assert.equal(bad.status, 400);
});

test('phones and tablets get the site itself, never the phone frame', async () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  for (const headers of [{ 'user-agent': iphone }, { 'user-agent': android }, { 'user-agent': mac, 'sec-ch-ua-mobile': '?1' }]) {
    const res = await request(`${base}/__phone/shop?x=1`, { headers });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/shop?x=1');
  }
  const desk = await request(`${base}/__phone/shop?x=1`, { headers: { 'user-agent': mac } });
  assert.equal(desk.status, 200);
  assert.match(desk.text, /<iframe name="claude-review-phone" src="\/shop\?x=1"/);
  // iPadOS asks for the desktop site: the frame page itself sends touch screens (and narrow windows) to the site.
  assert.match(desk.text, /if \(!\(matchMedia\('\(min-width: 700px\) and \(hover: hover\)'\)\.matches && ![^\n]*maxTouchPoints > 1[^\n]*\)\) location\.replace\("\/shop\?x=1"\)/);
  // The script that sends computers into the frame leaves phones and tablets alone.
  assert.match((await request(`${base}/__review/phone.js`)).text, /!\(\/Mobi\|Android/);
  // Only routes of this site, never another host.
  assert.equal((await request(`${base}/__phone//evil.example/x`, { headers: { 'user-agent': iphone } })).headers.get('location'), '/evil.example/x');
  assert.match((await request(`${base}/__phone//evil.example/x`, { headers: { 'user-agent': mac } })).text, /src="\/evil\.example\/x"/);
});

test('an open comment can be withdrawn by the reviewer; an answered one cannot', async () => {
  const post = (body) => request(`${base}/__review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route: '/menu', click: { x: 1, y: 1 }, html: '', ...body }) });
  const withdraw = (id, headers = { 'x-claude-review': '1' }) => request(`${base}/__review/cancel`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ id, by: 'Ana' }) });
  const open = JSON.parse((await post({ comment: 'Make it red', author: 'Ana' })).text).id;
  const answered = JSON.parse((await post({ comment: 'Make it blue' })).text).id;
  store.addReply(answered, 'Blue it is');

  assert.equal((await withdraw(open, {})).status, 403, 'only from the overlay');
  assert.equal((await withdraw(open)).status, 200);
  assert.equal((await withdraw(open)).status, 200, 'twice is fine');
  assert.equal((await withdraw(answered)).status, 409);
  assert.equal((await withdraw(9999)).status, 404);

  const pins = JSON.parse((await request(`${base}/__review/pins?route=/menu`)).text).pins;
  assert.deepEqual(pins.map((p) => [p.id, p.status]), [[open, 'cancelled'], [answered, 'done']]);
  assert.equal(store.comments({ status: 'open' }).some((c) => c.id === open), false);
  assert.deepEqual(store.cancelled(open).by, 'Ana');
  const log = readFileSync(store.paths.log, 'utf8').trim().split('\n');
  assert.equal(log.filter((l) => l.startsWith(`#${open} [Ana]  CANCELLED by Ana`)).length, 1, 'one line for Claude, even when sent twice');
  assert.match((await request(`${base}/__review/journal`)).text, /<b class="cancelled">cancelled<\/b>/);
});

test('an answered comment gets its « after » picture once, while the change is fresh', async () => {
  const send = (body) => request(`${base}/__review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route: '/after', click: { x: 1, y: 1 }, html: '', ...body }) });
  const after = (id, extra = {}) =>
    request(`${base}/__review/after`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, html: '<html><body>new</body></html>', viewport: { width: 390, height: 844 }, click: { x: 10, y: 20 }, ...extra }) });
  const id = JSON.parse((await send({ comment: 'Bigger title' })).text).id;
  assert.equal((await after(id)).status, 409, 'not before Claude answered');
  store.addReply(id, 'Title bigger');
  assert.equal((await after(id)).status, 200);
  assert.equal((await after(id, { html: '<html><body>later</body></html>' })).status, 200, 'a second copy is ignored');
  const copy = await request(`${base}/__review/${id}.after.html`);
  assert.equal(copy.text, '<html><body>new</body></html>');
  assert.match(copy.headers.get('content-security-policy') ?? '', /script-src 'none'/, 'a page copy is never run');
  assert.match(copy.headers.get('content-security-policy') ?? '', /frame-src 'none'/, 'nor frames the local network');
  assert.equal(store.after(id).click.y, 20);
  const pin = JSON.parse((await request(`${base}/__review/pins?route=/after`)).text).pins.find((x) => x.id === id);
  assert.equal(pin.after, true);
  assert.ok(pin.answeredAt);
  assert.match((await request(`${base}/__review/journal`)).text, new RegExp(`/__review/${id}\\.after\\.png`));

  // Too long after the reply: no « after » (it would show a later state of the page).
  const old = JSON.parse((await send({ comment: 'Old one' })).text).id;
  appendFileSync(store.paths.replies, `${JSON.stringify({ n: 999, to: old, text: 'done long ago', at: new Date(Date.now() - 2 * 3600_000).toISOString() })}\n`);
  assert.equal((await after(old)).status, 409);
});

test('pages/ cannot escape the review directory', async () => {
  const res = await request(`${base}/__review/pages/..%2Fgate.env`);
  assert.equal(res.status, 404);
});

test('with a password: remote visitors must sign in, one try, this computer never asked', async () => {
  setPassword(store, 'right-password-1');
  assert.equal((await request(`${base}/`, { headers: page })).status, 200, 'local requests pass');
  const login = await request(`${base}/`, { headers: { ...page, ...remote } });
  assert.equal(login.status, 401);
  assert.match(login.text, /name="password"/);
  assert.equal((await request(`${base}/api`, { headers: remote })).status, 401);

  const form = (password) => ({ method: 'POST', headers: { ...remote, 'content-type': 'application/x-www-form-urlencoded' }, body: `password=${password}&next=%2Fshop` });
  const ok = await request(`${base}/__gate`, form('right-password-1'));
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/shop');
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await request(`${base}/api`, { headers: { ...remote, cookie } })).status, 200);

  const attacker = { ...remote, 'cf-connecting-ip': '198.51.100.9' };
  const wrong = { method: 'POST', headers: { ...attacker, 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=nope' };
  assert.equal((await request(`${base}/__gate`, wrong)).status, 429);
  const locked = { ...wrong, body: 'password=right-password-1' };
  assert.equal((await request(`${base}/__gate`, locked)).status, 429, 'locked even with the right password');

  setPassword(store, 'another-password-2');
  assert.equal((await request(`${base}/api`, { headers: { ...remote, cookie } })).status, 401, 'changing the password signs everyone out');
});
