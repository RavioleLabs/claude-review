// End-to-end: the demo app (React on Vite), behind `claude-review start`, driven by Chromium.
//   npm run test:e2e
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { tempDir } from './helpers.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const BIN = `${root}bin/claude-review`;
const DEV_PORT = 5199;
const LISTEN = 5190;
const dir = tempDir();
const children = [];
const step = (msg) => console.log(`✔ ${msg}`);

function run(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  children.push(child);
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return { child, output: () => out };
}

async function until(check, what, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timeout: ${what}`);
}

const cssFile = `${root}demo/src/style.css`;
const css = readFileSync(cssFile, 'utf8');
let browser;
try {
  run(process.execPath, [`${root}node_modules/vite/bin/vite.js`, 'demo', '--port', String(DEV_PORT), '--strictPort']);
  await until(async () => (await fetch(`http://localhost:${DEV_PORT}/`).catch(() => null))?.ok, 'vite');
  const proxy = run(process.execPath, [BIN, 'start', '--port', String(DEV_PORT), '--listen', String(LISTEN), '--dir', dir, '--lang', 'en']);
  await until(() => proxy.output().includes('On this computer'), 'proxy banner');
  const password = /Password\s+(\S+)/.exec(proxy.output())?.[1];
  assert.ok(password, 'a password is generated');
  const watcher = run(process.execPath, [BIN, 'watch', '--dir', dir]);
  step('dev server, proxy and watcher running');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${LISTEN}/menu`);
  await page.getByRole('button', { name: 'Send a design comment to Claude' }).waitFor();
  await page.getByRole('button', { name: 'Add Flat white' }).click();
  await page.getByRole('link', { name: 'Cart, 1 items' }).waitFor();
  step('overlay injected, app works (React, client-side routes, state)');

  // Live reload through the proxy (Vite HMR over the proxied WebSocket), without a full reload.
  await page.evaluate(() => (window.__marker = 1));
  writeFileSync(cssFile, css.replace('h1 { font-size: 34px;', 'h1 { font-size: 34px; color: rgb(200, 0, 0);'));
  await until(() => page.evaluate(() => getComputedStyle(document.querySelector('h1')).color === 'rgb(200, 0, 0)'), 'css hot update');
  assert.equal(await page.evaluate(() => window.__marker), 1, 'hot update, not a reload');
  writeFileSync(cssFile, css);
  step('hot update through the proxy');

  // Comment on an "Add" button of the menu.
  await page.getByRole('button', { name: 'Send a design comment to Claude' }).click();
  const add = await page.getByRole('button', { name: 'Add Cortado' }).boundingBox();
  await page.mouse.click(add.x + add.width / 2, add.y + add.height / 2);
  await page.locator('.cr-box input').fill('Ana');
  await page.locator('.cr-box textarea').fill('These Add buttons are too small to tap');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.cr-toast', { hasText: 'Sent (#1)' }).waitFor();
  const record = JSON.parse(readFileSync(`${dir}/inbox/1.json`, 'utf8'));
  assert.equal(record.author, 'Ana');
  assert.equal(record.target.tag, 'button');
  assert.equal(record.target.label, 'Add Cortado');
  assert.equal(record.route, '/menu');
  assert.deepEqual(record.components.slice(0, 2), ['ProductCard', 'Menu'], 'React components around the element');
  await until(() => existsSync(`${dir}/inbox/1.png`), 'screenshot', 45_000);
  await until(() => watcher.output().includes('#1 [Ana]  /menu on button “Add Cortado” (ProductCard ‹ Menu'), 'watch line');
  step('comment stored with element and React components, screenshot rendered, watcher notified');

  // Claude replies → toast + marker turns green.
  run(process.execPath, [BIN, 'reply', '1', 'Title enlarged', '--dir', dir]);
  await page.locator('.cr-toast', { hasText: 'Claude, comment #1: Title enlarged' }).waitFor({ timeout: 10_000 });
  await page.locator('.cr-mark.done', { hasText: '1' }).waitFor({ timeout: 10_000 });
  await page.locator('.cr-mark.done').click();
  await page.locator('.cr-card', { hasText: 'Title enlarged' }).waitFor();
  await page.getByRole('button', { name: 'Show or hide comment markers' }).click();
  assert.equal(await page.locator('.cr-mark').isVisible(), false);
  step('reply toast, green marker with its card, markers hidden');

  // Markers follow the view: a comment made on the "Thanks" state of /cart doesn't show on the cart list.
  await page.goto(`http://localhost:${LISTEN}/cart`);
  await page.getByRole('button', { name: 'Pay at the counter' }).click();
  await page.getByRole('heading', { name: 'Thanks!' }).waitFor();
  await page.getByRole('button', { name: 'Show or hide comment markers' }).click(); // markers back on
  await page.getByRole('button', { name: 'Send a design comment to Claude' }).click();
  const thanks = await page.getByRole('heading', { name: 'Thanks!' }).boundingBox();
  await page.mouse.click(thanks.x + 20, thanks.y + thanks.height / 2);
  await page.locator('.cr-box textarea').fill('Say when it will be ready');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.cr-toast', { hasText: 'Sent (#2)' }).waitFor();
  assert.equal(JSON.parse(readFileSync(`${dir}/inbox/2.json`, 'utf8')).screen, 'thanks');
  await page.locator('.cr-mark', { hasText: '2' }).waitFor();
  await page.getByRole('button', { name: 'Back home' }).click();
  await page.getByRole('button', { name: 'Add Flat white' }).first().click();
  await page.goto(`http://localhost:${LISTEN}/cart`);
  await page.getByRole('heading', { name: 'Your order' }).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('.cr-mark', { hasText: '2' }).count(), 0, 'not on the cart list');
  step('markers scoped to the screen they were made on');

  // Journal and phone frame.
  const journal = await (await fetch(`http://localhost:${LISTEN}/__review/journal`)).text();
  assert.match(journal, /These Add buttons are too small to tap/);
  assert.match(journal, /Title enlarged/);
  const desk = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await desk.goto(`http://localhost:${LISTEN}/__phone/`);
  const frame = desk.frameLocator('iframe[name="claude-review-phone"]');
  await frame.getByRole('heading', { name: 'Good coffee, no queue.' }).waitFor();
  await frame.getByRole('button', { name: 'Send a design comment to Claude' }).waitFor();
  await frame.getByRole('link', { name: 'Menu' }).click();
  await until(async () => (await desk.locator('#route').textContent()) === '/menu', 'frame follows the route');
  step('journal and phone frame');

  // A remote reviewer (as relayed by a tunnel): password first, then the app with live updates.
  const remote = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.9' } });
  const r = await remote.newPage();
  await r.goto(`http://localhost:${LISTEN}/menu`);
  await r.locator('input[name=password]').fill('wrong');
  await r.getByRole('button', { name: 'Enter' }).click();
  await r.getByRole('alert').waitFor();
  await r.locator('input[name=password]').fill(password);
  await r.getByRole('button', { name: 'Enter' }).click();
  await r.getByRole('heading', { name: 'Menu' }).waitFor();
  await r.getByRole('button', { name: 'Send a design comment to Claude' }).waitFor();
  writeFileSync(cssFile, css.replace('h1 { font-size: 34px;', 'h1 { font-size: 34px; color: rgb(0, 0, 200);'));
  await until(() => r.evaluate(() => getComputedStyle(document.querySelector('h1')).color === 'rgb(0, 0, 200)'), 'remote hot update');
  writeFileSync(cssFile, css);
  step('remote reviewer: password, app, live updates over the guarded WebSocket');

  assert.deepEqual(errors, []);
  console.log('\nAll end-to-end checks passed.');
} finally {
  writeFileSync(cssFile, css);
  await browser?.close();
  for (const c of children) c.kill();
  rmSync(dirname(dir), { recursive: true, force: true });
}
