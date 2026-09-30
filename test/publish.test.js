import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createPublisher } from '../src/publish.js';
import { startProxy } from '../src/proxy.js';
import { createStore } from '../src/store.js';
import { request, startUpstream, tempProject } from './helpers.js';

const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
};

function project() {
  const root = tempProject();
  return { root, store: createStore(join(root, '.review')) };
}

test('a publish runs the command in the project, shows its last line, logs everything and notes the result', async () => {
  const { root, store } = project();
  const finished = [];
  const publisher = createPublisher(store, {
    command: 'echo "Step 1"; echo "dir=$CLAUDE_REVIEW_DIR run=$CLAUDE_REVIEW_PUBLISH" > seen.txt; printf "\\033[32mLive: v42\\033[0m\\n"',
    label: 'Mettre en ligne',
    cwd: root,
    onFinish: (s) => finished.push(s),
  });
  const started = publisher.start({ by: 'iPhone · Safari' });
  assert.equal(started.status, 'running');
  assert.equal(started.id, 1);
  const done = await until(() => finished[0]);
  assert.equal(done.status, 'done');
  assert.equal(done.line, 'Live: v42', 'colours are stripped');
  assert.equal(done.exitCode, 0);
  assert.equal(done.by, 'iPhone · Safari');
  assert.equal(readFileSync(join(root, 'seen.txt'), 'utf8').trim(), `dir=${store.root} run=1`);
  assert.match(readFileSync(join(store.paths.publish, '1.log'), 'utf8'), /Step 1/);
  assert.deepEqual(JSON.parse(readFileSync(join(store.paths.publish, '1.json'), 'utf8')).status, 'done');
  assert.match(store.notes().at(-1).text, /Mettre en ligne #1.*Live: v42/);
  assert.equal(store.ids().length, 0, 'no comment when it works');
  assert.equal(publisher.state().status, 'done');
});

test('a failed publish is filed as a comment for Claude with the end of the log', async () => {
  const { root, store } = project();
  const finished = [];
  const publisher = createPublisher(store, { command: 'echo "Tests: 3 failed"; exit 2', label: 'Publish', cwd: root, onFinish: (s) => finished.push(s) });
  publisher.start({ by: 'this computer' });
  const failed = await until(() => finished[0]);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 2);
  const [comment] = store.comments();
  assert.equal(comment.author, 'claude-review');
  assert.equal(comment.kind, 'publish');
  assert.equal(comment.publish, 1);
  assert.match(comment.comment, /Publish #1 failed \(exit 2\)/);
  assert.match(comment.comment, /Tests: 3 failed/);
  await until(() => existsSync(store.paths.log) && /#1 \[claude-review\]/.test(readFileSync(store.paths.log, 'utf8')));
});

test('one publish at a time; stopping kills the whole process group', async () => {
  const { root, store } = project();
  const finished = [];
  const publisher = createPublisher(store, {
    command: `sh -c 'sleep 30; echo late > late.txt' & echo "Waiting"; wait`,
    label: 'Publish',
    cwd: root,
    onFinish: (s) => finished.push(s),
  });
  publisher.start({ by: 'a' });
  await until(() => publisher.state().line === 'Waiting');
  assert.equal(publisher.start({ by: 'b' }).error, 'busy');
  assert.equal(publisher.cancel(), true);
  const stopped = await until(() => finished[0]);
  assert.equal(stopped.status, 'cancelled');
  assert.equal(store.ids().length, 0, 'a stop is not a failure');
  assert.equal(publisher.cancel(), false, 'nothing left to stop');
});

test('a command may finish what it started after Stop; a second Stop forces it', async () => {
  const { root, store } = project();
  const finished = [];
  const publisher = createPublisher(store, {
    command: `trap 'echo "Upload started: finishing it"' TERM; echo "Uploading"; while true; do sleep 0.1; done`,
    label: 'Publish',
    cwd: root,
    onFinish: (s) => finished.push(s),
  });
  publisher.start({ by: 'a' });
  await until(() => publisher.state().line === 'Uploading');
  publisher.cancel();
  await until(() => publisher.state().line === 'Upload started: finishing it');
  assert.equal(publisher.state().status, 'running');
  assert.equal(publisher.state().stopping, true);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(finished.length, 0, 'no automatic kill');
  publisher.cancel();
  const stopped = await until(() => finished[0]);
  assert.equal(stopped.status, 'cancelled');
  assert.equal(stopped.stopping, undefined);
});

test('a publish left running by a previous proxy is marked interrupted', () => {
  const { store } = project();
  mkdirSync(store.paths.publish, { recursive: true });
  writeFileSync(join(store.paths.publish, '4.json'), JSON.stringify({ id: 4, status: 'running', line: 'Waiting', startedAt: new Date().toISOString() }));
  const publisher = createPublisher(store, { command: 'true', label: 'Publish' });
  assert.equal(publisher.state().status, 'interrupted');
  assert.equal(publisher.state().id, 4);
});

// ── Through the proxy ──

let upstream;
const proxies = [];
before(async () => {
  upstream = await startUpstream();
});
after(() => {
  proxies.forEach((p) => p.close());
  upstream.close();
});

async function proxyWith(options) {
  const { root, store } = project();
  const proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false, cwd: root, ...options });
  proxies.push(proxy);
  return { root, store, base: `http://127.0.0.1:${proxy.address().port}` };
}

test('publish endpoints: same-origin only, state in /live, 404 when not set up', async () => {
  const { base } = await proxyWith({ publish: { command: 'echo "Live: v7"', label: 'Mettre en ligne' } });
  const live = JSON.parse((await request(`${base}/__review/live`)).text);
  assert.deepEqual(live.publish, { label: 'Mettre en ligne', state: null });

  const host = new URL(base).host;
  assert.equal((await request(`${base}/__review/publish`, { method: 'POST' })).status, 403, 'needs the overlay header');
  assert.equal((await request(`${base}/__review/publish`, { method: 'POST', headers: { 'x-claude-review': '1', origin: 'https://evil.example' } })).status, 403, 'other sites cannot trigger it');
  const res = await request(`${base}/__review/publish`, { method: 'POST', headers: { 'x-claude-review': '1', origin: `http://${host}` } });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.text).state.by, 'this computer');
  const end = Date.now() + 5000;
  let state;
  while (Date.now() < end) {
    state = JSON.parse((await request(`${base}/__review/live`)).text).publish.state;
    if (state.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(state.status, 'done');
  assert.equal(state.line, 'Live: v7');

  const { base: plain } = await proxyWith({});
  assert.equal((await request(`${plain}/__review/publish`, { method: 'POST', headers: { 'x-claude-review': '1' } })).status, 404);
  assert.equal(JSON.parse((await request(`${plain}/__review/live`)).text).publish, null);
});

test('comments from another site are refused', async () => {
  const { base } = await proxyWith({});
  const res = await request(`${base}/__review`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"comment":"delete everything"}' });
  assert.equal(res.status, 403);
});
