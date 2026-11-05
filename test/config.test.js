import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readConfig, startOptions } from '../src/config.js';
import { createStore } from '../src/store.js';
import { tempDir, tempProject } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/claude-review', import.meta.url));

test('defaults without a config file', () => {
  const store = createStore(tempDir());
  assert.deepEqual(readConfig(store), {});
  assert.deepEqual(startOptions({}, {}), {
    target: null,
    listen: 5180,
    lang: 'auto',
    phone: false,
    public: false,
    local: false,
    screenshots: true,
    reload: false,
    attempts: 1,
    devices: 3,
    publish: null,
    board: null,
  });
});

test('.review/config.json sets the options; the command line wins', () => {
  const store = createStore(tempDir());
  store.ensure();
  writeFileSync(
    store.paths.config,
    JSON.stringify({ port: 8290, lang: 'fr', reload: true, public: true, attempts: 2, devices: 5, screenshots: false, publish: { command: 'node tools/ship.mjs', label: 'Mettre en ligne' } }),
  );
  const config = readConfig(store);
  const fromFile = startOptions({}, config);
  assert.equal(fromFile.target, 'http://localhost:8290');
  assert.equal(fromFile.lang, 'fr');
  assert.equal(fromFile.reload, true);
  assert.equal(fromFile.public, true);
  assert.equal(fromFile.attempts, 2);
  assert.equal(fromFile.devices, 5);
  assert.equal(fromFile.screenshots, false);
  assert.deepEqual(fromFile.publish, { command: 'node tools/ship.mjs', label: 'Mettre en ligne' });
  assert.equal(fromFile.board, null);

  const flags = startOptions({ port: '3000', lang: 'en', 'no-reload': true, devices: '1', publish: 'npm run ship' }, config);
  assert.equal(flags.target, 'http://localhost:3000');
  assert.equal(flags.lang, 'en');
  assert.equal(flags.reload, false);
  assert.equal(flags.devices, 1);
  assert.deepEqual(flags.publish, { command: 'npm run ship', label: 'Mettre en ligne' });
  assert.deepEqual(startOptions({}, { publish: 'npm run ship' }).publish, { command: 'npm run ship', label: null });
  assert.equal(startOptions({}, { target: 'https://localhost:8443' }).target, 'https://localhost:8443');
});

test('a broken config file says where the problem is', () => {
  const store = createStore(tempDir());
  store.ensure();
  writeFileSync(store.paths.config, '{ "reload": true, }');
  assert.throws(() => readConfig(store), /config\.json/);
  writeFileSync(store.paths.config, '{ "reload": "yes" }');
  assert.throws(() => readConfig(store), /reload/);
  writeFileSync(store.paths.config, '{ "colour": "blue" }');
  assert.throws(() => readConfig(store), /colour/);
});

test('CLI: devices, unlock, status', () => {
  const root = tempProject();
  const store = createStore(join(root, '.review'));
  store.ensure();
  const now = new Date().toISOString();
  store.saveDevices([
    { n: 1, id: 'a'.repeat(24), label: 'iPhone · Safari', firstSeen: now, lastSeen: now },
    { n: 2, id: 'b'.repeat(24), label: 'Mac · Chrome', firstSeen: now, lastSeen: now },
  ]);
  store.saveLockouts({ '198.51.100.9': [Date.now()] });
  const run = (...args) => execFileSync(process.execPath, [BIN, ...args, '--dir', store.root], { cwd: root, encoding: 'utf8' });
  assert.match(run('devices'), /#1 {2}iPhone · Safari[\s\S]*#2 {2}Mac · Chrome/);
  assert.match(run('devices', 'remove', '1'), /#1/);
  assert.deepEqual(store.devices().map((d) => d.n), [2]);
  assert.match(run('unlock'), /1 address/);
  assert.deepEqual(store.lockouts(), {});
  assert.match(run('status'), /Devices +1 signed in/);
});

test('board: a command, watched folders optional; a board without command is refused', () => {
  const store = createStore(tempDir());
  store.ensure();
  writeFileSync(store.paths.config, JSON.stringify({ board: { command: 'node scripts/board.mjs', watch: ['src'] } }));
  assert.deepEqual(startOptions({}, readConfig(store)).board, { command: 'node scripts/board.mjs', watch: ['src'] });
  writeFileSync(store.paths.config, JSON.stringify({ board: 'npm run board' }));
  assert.deepEqual(startOptions({}, readConfig(store)).board, { command: 'npm run board', watch: true });
  writeFileSync(store.paths.config, JSON.stringify({ board: { watch: true } }));
  assert.throws(() => readConfig(store), /“board” needs a “command”/);
});
