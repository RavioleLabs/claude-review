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
});
