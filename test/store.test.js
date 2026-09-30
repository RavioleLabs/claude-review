import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore, formatLogLine, normalizeRoute } from '../src/store.js';
import { tempDir } from './helpers.js';

test('comments get increasing numbers, replies mark them done', () => {
  const store = createStore(tempDir());
  const a = store.addComment({ comment: 'Bigger title', route: '/' }, '<html></html>');
  const b = store.addComment({ comment: 'Other', route: '/about', id: 99 });
  assert.equal(a.id, 1);
  assert.equal(b.id, 2, 'a client-provided id is ignored');
  assert.equal(store.comments({ status: 'open' }).length, 2);
  const r1 = store.addReply(1, 'Done');
  const r2 = store.addReply(1, 'And more');
  assert.deepEqual([r1.n, r2.n], [1, 2]);
  assert.deepEqual(store.comments({ status: 'done' }).map((c) => c.id), [1]);
  assert.equal(store.comments({ route: '/About/' }).length, 1, 'routes match case- and slash-insensitively');
  assert.deepEqual(store.replies(1).map((r) => r.text), ['And more']);
});

test('notes, server info and env files', () => {
  const store = createStore(tempDir());
  store.addNote('Header spacing');
  assert.equal(store.notes()[0].text, 'Header spacing');
  store.writeServerInfo({ proxy: 'http://localhost:5180' });
  store.writeServerInfo({ publicUrl: 'https://x.trycloudflare.com' });
  assert.deepEqual(store.readServerInfo(), { proxy: 'http://localhost:5180', publicUrl: 'https://x.trycloudflare.com' });
  assert.deepEqual(store.gate(), { password: '', host: '' });
});

test('log line format', () => {
  const line = formatLogLine({ id: 3, author: 'Ana', route: '/', target: { tag: 'button', text: 'Buy now' }, components: ['Cart', 'Page'], comment: 'Make it\ngreen' });
  assert.equal(line, '#3 [Ana]  / on button “Buy now” (Cart ‹ Page)  “Make it green”');
  assert.equal(normalizeRoute('/Shop/?q=1'), '/shop');
});
