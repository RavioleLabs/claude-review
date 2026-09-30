import assert from 'node:assert/strict';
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

test('pages/ cannot escape the review directory', async () => {
  const res = await request(`${base}/__review/pages/..%2Fgate.env`);
  assert.equal(res.status, 404);
});

test('with a password: remote visitors must sign in, three tries, this computer never asked', async () => {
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
  assert.equal((await request(`${base}/__gate`, wrong)).status, 401);
  assert.equal((await request(`${base}/__gate`, wrong)).status, 401);
  assert.equal((await request(`${base}/__gate`, wrong)).status, 429);
  const locked = { ...wrong, body: 'password=right-password-1' };
  assert.equal((await request(`${base}/__gate`, locked)).status, 429, 'locked even with the right password');

  setPassword(store, 'another-password-2');
  assert.equal((await request(`${base}/api`, { headers: { ...remote, cookie } })).status, 401, 'changing the password signs everyone out');
});
