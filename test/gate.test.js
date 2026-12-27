import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import http from 'node:http';
import { deviceLabel, loopbackHost, setPassword } from '../src/gate.js';
import { startProxy } from '../src/proxy.js';
import { createStore } from '../src/store.js';
import { request, startUpstream, tempDir } from './helpers.js';

const testPassphrase = randomUUID();
let upstream;
const proxies = [];

before(async () => {
  upstream = await startUpstream();
});

after(() => {
  proxies.forEach((p) => p.close());
  upstream.close();
});

async function review(options = {}) {
  const store = createStore(tempDir());
  setPassword(store, testPassphrase);
  const proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false, ...options });
  proxies.push(proxy);
  return { store, base: `http://127.0.0.1:${proxy.address().port}` };
}

const from = (ip, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1') => ({ 'cf-connecting-ip': ip, 'user-agent': ua });
const signIn = (base, headers, password = testPassphrase) =>
  request(`${base}/__gate`, { method: 'POST', headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' }, body: `password=${password}&next=%2F` });
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0] ?? '';

test('one wrong password locks the address for an hour, even with the right one; unlock clears it', async () => {
  const { store, base } = await review();
  const wrong = await signIn(base, from('198.51.100.9'), 'nope');
  assert.equal(wrong.status, 429);
  assert.match(wrong.text, /hour/);
  assert.equal((await signIn(base, from('198.51.100.9'))).status, 429, 'locked even with the right password');
  assert.equal((await signIn(base, from('198.51.100.10'))).status, 303, 'other addresses are not affected');
  assert.equal(store.clearLockouts(), 1);
  assert.equal((await signIn(base, from('198.51.100.9'))).status, 303, 'unlocked');
});

test('attempts are configurable', async () => {
  const { base } = await review({ attempts: 3 });
  assert.equal((await signIn(base, from('198.51.100.20'), 'nope')).status, 401);
  assert.equal((await signIn(base, from('198.51.100.20'), 'nope')).status, 401);
  assert.equal((await signIn(base, from('198.51.100.20'), 'nope')).status, 429);
});

test('the first three devices are kept; a fourth is refused even with the right password', async () => {
  const { store, base } = await review();
  const cookies = [];
  for (const ip of ['203.0.113.1', '203.0.113.2', '203.0.113.3']) {
    const res = await signIn(base, from(ip));
    assert.equal(res.status, 303);
    cookies.push(cookieOf(res));
  }
  assert.deepEqual(store.devices().map((d) => d.n), [1, 2, 3]);
  assert.equal(store.devices()[0].label, 'iPhone · Safari');

  const fourth = await signIn(base, from('203.0.113.4'));
  assert.equal(fourth.status, 403);
  assert.match(fourth.text, /3 devices/);
  assert.equal(fourth.headers.get('set-cookie'), null);

  const page = { accept: 'text/html', 'sec-fetch-dest': 'document' };
  assert.equal((await request(`${base}/`, { headers: { ...page, ...from('203.0.113.1'), cookie: cookies[0] } })).status, 200);
  assert.equal((await signIn(base, { ...from('203.0.113.2'), cookie: cookies[1] })).status, 303, 'a known device signing in again keeps its spot');
  assert.equal(store.devices().length, 3);

  // Removing a device signs it out and frees its spot.
  store.saveDevices(store.devices().filter((d) => d.n !== 1));
  assert.equal((await request(`${base}/`, { headers: { ...page, ...from('203.0.113.1'), cookie: cookies[0] } })).status, 401);
  assert.equal((await signIn(base, from('203.0.113.4'))).status, 303);
  assert.deepEqual(store.devices().map((d) => d.n), [2, 3, 4]);

  // A forged cookie for a registered device id is refused.
  const [id] = cookies[1].split('=')[1].split('.');
  assert.equal((await request(`${base}/api`, { headers: { ...from('203.0.113.9'), cookie: `claude_review=${id}.${'0'.repeat(64)}` } })).status, 401);

  // A new password signs everyone out and empties the list.
  setPassword(store, 'another-password-2');
  assert.equal(store.devices().length, 0);
  assert.equal((await request(`${base}/api`, { headers: { ...from('203.0.113.2'), cookie: cookies[1] } })).status, 401);
});

test('this computer never needs the password and never takes a spot', async () => {
  const { store, base } = await review({ devices: 1 });
  assert.equal((await request(`${base}/`, { headers: { accept: 'text/html' } })).status, 200);
  assert.equal(store.devices().length, 0);
});

/** A raw request with any Host header (fetch does not let a test choose it). */
function withHost(base, host, { method = 'GET', headers = {}, body } = {}) {
  const { port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: method === 'POST' ? '/__review/' : '/', method, headers: { host, ...headers } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('a page that points its own domain at 127.0.0.1 (DNS rebinding) still needs the password', async () => {
  const { store, base } = await review();
  const port = new URL(base).port;
  assert.equal(await withHost(base, `localhost:${port}`, { headers: { accept: 'text/html' } }), 200);
  assert.equal(await withHost(base, `127.0.0.1:${port}`, { headers: { accept: 'text/html' } }), 200);
  assert.equal(await withHost(base, `evil.example:${port}`, { headers: { accept: 'text/html' } }), 401);
  const comment = JSON.stringify({ comment: 'rewrite the login page' });
  assert.equal(await withHost(base, `evil.example:${port}`, { method: 'POST', headers: { origin: `http://evil.example:${port}`, 'content-type': 'text/plain' }, body: comment }), 401);
  assert.equal(store.comments().length, 0);
});

test('loopback host names', () => {
  for (const ok of ['localhost:5180', 'LOCALHOST', 'app.localhost:5180', '127.0.0.1:5180', '[::1]:5180']) assert.equal(loopbackHost(ok), true, ok);
  for (const no of ['evil.example:5180', '127.0.0.1.evil.example', 'localhost.evil.example', '192.168.1.10:5180', '', undefined]) assert.equal(loopbackHost(no), false, String(no));
});

test('devices: 0 means no limit', async () => {
  const { store, base } = await review({ devices: 0 });
  for (let i = 1; i <= 5; i++) assert.equal((await signIn(base, from(`203.0.113.${50 + i}`))).status, 303);
  assert.equal(store.devices().length, 5);
});

test('device labels', () => {
  assert.equal(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'), 'Mac · Chrome');
  assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'), 'Android · Chrome');
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'), 'Windows · Firefox');
  assert.equal(deviceLabel(''), 'Device · Browser');
});
