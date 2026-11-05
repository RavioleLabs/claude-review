import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createBoard } from '../src/board.js';
import { startProxy } from '../src/proxy.js';
import { createStore } from '../src/store.js';
import { request, startUpstream, tempProject } from './helpers.js';

const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
};

// A capture command: writes board.json and one picture where claude-review tells it to.
const CAPTURE = `node -e "const fs=require('fs'),p=require('path'),d=process.env.CLAUDE_REVIEW_BOARD_DIR;fs.mkdirSync(p.join(d,'shots'),{recursive:true});fs.writeFileSync(p.join(d,'shots','home.jpg'),'JPEG');fs.writeFileSync(p.join(d,'board.json'),JSON.stringify({generatedAt:new Date().toISOString(),frames:[{id:'home',group:'App',title:'Home',route:'/',image:'shots/home.jpg',hash:'h1',width:390,height:844,texts:['Hello']}]}));console.log('Captured 1 screen')"`;

test('the board command runs on demand, gets the board folder and reports its last line', async () => {
  const root = tempProject();
  const store = createStore(join(root, '.review'));
  const runs = [];
  const board = createBoard(store, { command: CAPTURE, cwd: root, watch: false, onRun: (s) => runs.push(s) });
  board.run('test');
  await until(() => runs.length === 1);
  assert.equal(runs[0].status, 'done');
  assert.equal(runs[0].line, 'Captured 1 screen');
  assert.ok(existsSync(join(store.paths.board, 'board.json')));
  assert.ok(board.state().generatedAt);
  board.close();
});

test('a change during a run queues exactly one more run; changes in the review folder are ignored', async () => {
  const root = tempProject();
  const store = createStore(join(root, '.review'));
  mkdirSync(join(root, 'src'), { recursive: true });
  const runs = [];
  const board = createBoard(store, { command: 'node -e "setTimeout(()=>{},300)"', cwd: root, watch: ['src'], delayMs: 50, onRun: (s) => runs.push(s) });
  board.run('start');
  board.run('again');
  board.run('and again');
  await until(() => runs.length === 2);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(runs.length, 2, 'two runs, not three');
  store.ensure();
  writeFileSync(join(store.root, 'noise.txt'), 'x');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(runs.length, 2, 'the review folder does not trigger a capture');
  writeFileSync(join(root, 'src', 'app.js'), 'changed');
  await until(() => runs.length === 3);
  board.close();
});

let upstream;
const proxies = [];
before(async () => {
  upstream = await startUpstream();
});
after(() => {
  proxies.forEach((p) => p.close());
  upstream.close();
});

test('board routes: page, data, pictures (inside the board folder only), refresh from the page only', async () => {
  const root = tempProject();
  const store = createStore(join(root, '.review'));
  const proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false, cwd: root, board: { command: CAPTURE, watch: false } });
  proxies.push(proxy);
  const base = `http://127.0.0.1:${proxy.address().port}`;

  const page = await request(`${base}/__review/board`);
  assert.equal(page.status, 200);
  assert.match(page.text, /Screens board|Tableau des écrans/);
  const data = await until(async () => {
    const d = JSON.parse((await request(`${base}/__review/board/data`)).text);
    return d.board ? d : null;
  });
  assert.equal(data.board.frames[0].title, 'Home');
  assert.equal((await request(`${base}/__review/board/shots/home.jpg?v=h1`)).text, 'JPEG');
  // Only pictures under shots/: anything else is not served from the board folder.
  assert.ok(!(await request(`${base}/__review/board/shots/..%2Fboard.json`)).text.includes('generatedAt'));
  assert.ok(!(await request(`${base}/__review/board/state.json`)).text.includes('"status"'));
  assert.equal((await request(`${base}/__review/board/refresh`, { method: 'POST' })).status, 403, 'needs the page header');
  const host = new URL(base).host;
  const refreshed = await request(`${base}/__review/board/refresh`, { method: 'POST', headers: { 'x-claude-review': '1', origin: `http://${host}` } });
  assert.equal(refreshed.status, 200);
  assert.match((await request(`${base}/__review/overlay.js`)).text, /"board":true/);
});

test('without a board command: the page explains, refresh is 404, no tab in the overlay', async () => {
  const root = tempProject();
  const store = createStore(join(root, '.review'));
  const proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false, cwd: root });
  proxies.push(proxy);
  const base = `http://127.0.0.1:${proxy.address().port}`;
  assert.deepEqual(JSON.parse((await request(`${base}/__review/board/data`)).text), { board: null, state: null });
  assert.equal((await request(`${base}/__review/board/refresh`, { method: 'POST', headers: { 'x-claude-review': '1' } })).status, 404);
  assert.match((await request(`${base}/__review/overlay.js`)).text, /"board":false/);
});

test('share link: pictures only, while it lasts, never with a wrong token', async () => {
  const { shareBoard, unshareBoard } = await import('../src/board.js');
  const root = tempProject();
  const store = createStore(join(root, '.review'));
  mkdirSync(join(store.paths.board, 'shots'), { recursive: true });
  writeFileSync(join(store.paths.board, 'shots', 'home.jpg'), 'JPEG');
  writeFileSync(join(store.paths.board, 'board.json'), '{"secret":true}');
  store.ensure();
  writeFileSync(store.paths.gateEnv, 'REVIEW_PASSWORD=correct-horse-battery\n');
  const proxy = await startProxy({ store, target: `http://127.0.0.1:${upstream.address().port}`, port: 0, host: '127.0.0.1', screenshots: false, cwd: root });
  proxies.push(proxy);
  const base = `http://127.0.0.1:${proxy.address().port}`;
  const { token, path } = shareBoard(store, { minutes: 1 });
  assert.equal((await request(`${base}${path}home.jpg`)).text, 'JPEG');
  assert.equal((await request(`${base}/__review/board/share/${'0'.repeat(64)}/shots/home.jpg`)).status, 404, 'wrong token');
  // Behind the password, the rest of the review is closed to a stranger, share link or not.
  assert.notEqual((await request(`${base}/__review/board/data`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).status, 200);
  assert.ok(!(await request(`${base}/__review/board/share/${token}/shots/..%2Fboard.json`)).text.includes('secret'));
  writeFileSync(join(store.paths.board, 'share.json'), JSON.stringify({ token, expiresAt: new Date(Date.now() - 1000).toISOString() }));
  assert.equal((await request(`${base}${path}home.jpg`)).status, 404, 'expired');
  shareBoard(store, { minutes: 1 });
  unshareBoard(store);
  assert.equal((await request(`${base}${path}home.jpg`)).status, 404, 'closed');
});
