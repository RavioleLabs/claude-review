import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { startProxy } from '../src/proxy.js';
import { createReloader } from '../src/reload.js';
import { createStore } from '../src/store.js';
import { request, startUpstream, tempProject } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error('timed out');
};

let upstream;
let target;
const closers = [];
before(async () => {
  upstream = await startUpstream();
  target = `http://127.0.0.1:${upstream.address().port}`;
});
after(() => {
  closers.forEach((c) => c.close());
  upstream.close();
});

function gitProject() {
  const root = tempProject();
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, '.gitignore'), 'data/\n');
  mkdirSync(join(root, 'data'));
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, '.review'));
  return root;
}

test('a change to a project file reloads the pages; git-ignored files, .git and .review do not', async () => {
  const root = gitProject();
  const reloads = [];
  const reloader = createReloader({ root, reviewDir: join(root, '.review'), target, delayMs: 100, onReload: (gen, files) => reloads.push({ gen, files }) });
  closers.push(reloader);
  await sleep(300); // let the watcher settle (macOS may still report the files created above)

  writeFileSync(join(root, 'data', 'app.sqlite'), 'x');
  writeFileSync(join(root, '.review', 'replies.jsonl'), '{}\n');
  await sleep(700);
  const seen = () => reloads.flatMap((r) => r.files);
  assert.equal(seen().some((f) => f.startsWith('data/') || f.startsWith('.review') || f.startsWith('.git/')), false);

  const before = reloader.generation;
  writeFileSync(join(root, 'src', 'style.css'), 'body{}');
  await until(() => reloader.generation > before);
  assert.deepEqual(reloads.at(-1).files, ['src/style.css']);
});

test('the reload waits until the dev server answers again', async () => {
  const root = gitProject();
  const server = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  server.close(); // as if the dev server were restarting
  const reloader = createReloader({ root, reviewDir: join(root, '.review'), target: `http://127.0.0.1:${port}`, delayMs: 50 });
  closers.push(reloader);
  await sleep(300);
  writeFileSync(join(root, 'src', 'server.js'), '1');
  await sleep(900);
  assert.equal(reloader.generation, 0, 'no reload while the server is down');
  const again = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => again.listen(port, '127.0.0.1', r));
  closers.push(again);
  await until(() => reloader.generation >= 1);
});

test('/__review/live exposes the reload generation; the down page retries by itself', async () => {
  const root = gitProject();
  const store = createStore(join(root, '.review'));
  const proxy = await startProxy({ store, target, port: 0, host: '127.0.0.1', screenshots: false, cwd: root, reload: true });
  closers.push(proxy);
  const base = `http://127.0.0.1:${proxy.address().port}`;
  assert.equal(JSON.parse((await request(`${base}/__review/live`)).text).reload, 0);
  await sleep(300);
  writeFileSync(join(root, 'src', 'app.js'), '2');
  await until(async () => JSON.parse((await request(`${base}/__review/live`)).text).reload >= 1);

  const down = await startProxy({ store, target: 'http://127.0.0.1:9', port: 0, host: '127.0.0.1', screenshots: false, cwd: root, reload: true });
  closers.push(down);
  const page = await request(`http://127.0.0.1:${down.address().port}/`, { headers: { accept: 'text/html' } });
  assert.equal(page.status, 502);
  assert.match(page.text, /http-equiv="refresh"/);
});

test('without reload, /live says so', async () => {
  const root = gitProject();
  const proxy = await startProxy({ store: createStore(join(root, '.review')), target, port: 0, host: '127.0.0.1', screenshots: false, cwd: root });
  closers.push(proxy);
  assert.equal(JSON.parse((await request(`http://127.0.0.1:${proxy.address().port}/__review/live`)).text).reload, null);
});
