import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { overlayBundle } from '../src/bundle.js';
import { injectOverlay } from '../src/proxy.js';
import { tempProject } from './helpers.js';

test('the overlay bundle is valid JavaScript', () => {
  const file = join(tempProject(), 'overlay.mjs');
  writeFileSync(file, overlayBundle({ lang: 'fr' }));
  execFileSync(process.execPath, ['--check', file]);
  assert.ok(true);
});

test('injection: before the last </body>, phone redirect in <head>', () => {
  const out = injectOverlay('<html><head><title>x</title></head><body>a</body><!-- </body> --></html>', { phoneFrame: true });
  assert.match(out, /<head><script src="\/__review\/phone.js"><\/script><title>/);
  assert.equal(out.indexOf('overlay.js') > out.indexOf('a</body>') - 60, true);
  assert.match(injectOverlay('<p>fragment</p>'), /<p>fragment<\/p><script type="module"/);
  assert.match(injectOverlay('<p>fragment</p>', { phoneFrame: true }), /^<script src="\/__review\/phone.js"><\/script><p>/);
});

test('injection: the phone redirect comes right after the viewport meta, so a phone reads its real width', () => {
  const page = '<html><head><meta charset="utf-8"><title>x</title><meta name="viewport" content="width=device-width, initial-scale=1" /><link rel="icon" href="/i.svg"></head><body></body></html>';
  assert.match(injectOverlay(page, { phoneFrame: true }), /<head><meta charset="utf-8"><title>x<\/title><meta name="viewport" content="width=device-width, initial-scale=1" \/><script src="\/__review\/phone.js"><\/script><link /);
  assert.match(injectOverlay("<head><META NAME='viewport' content='width=device-width'></head>", { phoneFrame: true }), /<META NAME='viewport' content='width=device-width'><script src="\/__review\/phone.js">/);
  assert.equal(injectOverlay(page, { phoneFrame: true }).split('phone.js').length, 2);
});
