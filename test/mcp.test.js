import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStore } from '../src/store.js';
import { tempDir } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/claude-review', import.meta.url));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function client(dir) {
  const child = spawn(process.execPath, [BIN, 'mcp'], { env: { ...process.env, CLAUDE_REVIEW_DIR: dir }, stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map();
  let buffer = '';
  let next = 1;
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      pending.get(msg.id)?.(msg);
    }
  });
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  return { call, notify: (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`), close: () => child.kill() };
}

test('MCP: handshake, tools, comment with screenshot, reply, wait', async () => {
  const dir = tempDir();
  const store = createStore(dir);
  const c = store.addComment({ comment: 'Centre the logo', route: '/welcome', author: 'Ana', target: { tag: 'span', text: 'jim', path: 'main > span' }, components: ['Logo'] });
  writeFileSync(store.screenshotPath(c.id), PNG);

  const mcp = client(dir);
  try {
    const init = await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal(init.result.serverInfo.name, 'claude-review');
    mcp.notify('notifications/initialized', {});

    const tools = (await mcp.call('tools/list', {})).result.tools.map((t) => t.name);
    assert.deepEqual(tools, ['list_comments', 'get_comment', 'reply', 'add_note', 'wait_for_comment', 'review_status']);

    const list = await mcp.call('tools/call', { name: 'list_comments', arguments: {} });
    assert.match(list.result.content[0].text, /#1 \[open\] Ana \/welcome on span “jim”: “Centre the logo”/);

    const got = await mcp.call('tools/call', { name: 'get_comment', arguments: { id: 1 } });
    assert.match(got.result.content[0].text, /Components \(nearest first\): Logo/);
    assert.equal(got.result.content[1].type, 'image');
    assert.equal(got.result.content[1].mimeType, 'image/png');

    const replied = await mcp.call('tools/call', { name: 'reply', arguments: { id: 1, text: 'Logo centred.' } });
    assert.match(replied.result.content[0].text, /Reply #1 sent/);
    assert.equal(store.comments({ status: 'done' }).length, 1);

    const missing = await mcp.call('tools/call', { name: 'get_comment', arguments: { id: 42 } });
    assert.equal(missing.result.isError, true);
    const unknown = await mcp.call('tools/call', { name: 'nope', arguments: {} });
    assert.equal(unknown.error.code, -32602);

    const waiting = mcp.call('tools/call', { name: 'wait_for_comment', arguments: { timeout_seconds: 20 } });
    setTimeout(() => {
      const n = store.addComment({ comment: 'Spacing', route: '/' });
      writeFileSync(store.screenshotPath(n.id), PNG);
    }, 600);
    const arrived = await waiting;
    assert.match(arrived.result.content[0].text, /Comment #2 \(open\)/);

    const status = await mcp.call('tools/call', { name: 'review_status', arguments: {} });
    assert.match(status.result.content[0].text, /Comments: 2 total, 1 open/);
    assert.equal((await mcp.call('ping', {})).result && true, true);
    assert.equal((await mcp.call('does/not/exist', {})).error.code, -32601);
  } finally {
    mcp.close();
  }
});
