import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStore } from '../src/store.js';
import { startTunnel } from '../src/tunnel.js';
import { tempProject } from './helpers.js';

// cloudflared's own messages (reconnections, errors) are kept in .review/tunnel.log: when the public link misbehaves,
// there is something to read afterwards, not just the last line in memory.
test('cloudflared output is kept in .review/tunnel.log', async () => {
  const bin = join(tempProject(), 'bin');
  mkdirSync(bin);
  const fake = join(bin, 'cloudflared');
  writeFileSync(fake, '#!/bin/sh\necho "INF Registered tunnel connection connIndex=0" >&2\necho "ERR lost connection to the edge connIndex=1" >&2\n');
  chmodSync(fake, 0o755);
  const store = createStore(join(tempProject(), '.review'));
  store.ensure();
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  try {
    const exited = new Promise((resolve) => {
      const child = startTunnel({ store, port: 1, onExit: resolve });
      child.on('exit', resolve);
    });
    await exited;
  } finally {
    process.env.PATH = previous;
  }
  const file = join(store.root, 'tunnel.log');
  assert.equal(existsSync(file), true);
  const log = readFileSync(file, 'utf8');
  assert.match(log, /Registered tunnel connection connIndex=0/);
  assert.match(log, /lost connection to the edge connIndex=1/);
});
