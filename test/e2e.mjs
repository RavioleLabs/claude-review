// End-to-end: the demo app (React on Vite), behind `claude-review start`, driven by Chromium.
//   npm run test:e2e
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { tempDir } from './helpers.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const BIN = `${root}bin/claude-review`;
const DEV_PORT = 5199;
const LISTEN = 5190;
const PLAIN_PORT = 5198;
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
  // The marker sits on the button that was tapped, not on the first of the identical product cards.
  const mark = await page.locator('.cr-mark', { hasText: '1' }).boundingBox();
  const cortado = await page.getByRole('button', { name: 'Add Cortado' }).boundingBox();
  const [mx, my] = [mark.x + mark.width / 2, mark.y + mark.height / 2];
  assert.ok(mx >= cortado.x - 1 && mx <= cortado.x + cortado.width + 1 && my >= cortado.y - 1 && my <= cortado.y + cortado.height + 1, `marker on “Add Cortado” (marker at ${mx},${my})`);
  await page.locator('.cr-mark.done').click();
  await page.locator('.cr-card', { hasText: 'Title enlarged' }).waitFor();
  // The card shows the page as it was when the comment was sent…
  await page.locator('.cr-card .cr-shot', { hasText: 'Before' }).waitFor();
  // …and the reviewer's page sends the « after » copy once the change is answered.
  await until(() => existsSync(`${dir}/inbox/1.after.png`), 'after picture', 45_000);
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

  // A comment being written survives a page reload; a deliberate Cancel forgets it.
  await page.getByRole('button', { name: 'Send a design comment to Claude' }).click();
  const heading = await page.getByRole('heading', { name: 'Your order' }).boundingBox();
  await page.mouse.click(heading.x + 20, heading.y + heading.height / 2);
  await page.locator('.cr-box textarea').fill('Half-written thought');
  await page.reload();
  await page.locator('.cr-box', { hasText: 'draft restored' }).waitFor();
  assert.equal(await page.locator('.cr-box textarea').inputValue(), 'Half-written thought');
  // Tapping elsewhere moves the box and keeps the text.
  await page.mouse.click(200, 700);
  assert.equal(await page.locator('.cr-box textarea').inputValue(), 'Half-written thought');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload();
  await page.getByRole('heading', { name: 'Your order' }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.cr-box').count(), 0, 'cancelled draft stays gone');
  step('a draft survives a reload, moves with the box, Cancel forgets it');

  // The reviewer changes their mind: an open comment is withdrawn from its marker, Claude is told to leave it alone.
  await page.getByRole('button', { name: 'Send a design comment to Claude' }).click();
  await page.mouse.click(heading.x + 20, heading.y + heading.height / 2);
  await page.locator('.cr-box textarea').fill('Actually, never mind');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator('.cr-toast', { hasText: 'Sent (#3)' }).waitFor();
  await page.locator('.cr-mark.open', { hasText: '3' }).click();
  await page.getByRole('button', { name: 'Cancel this request' }).click();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await page.locator('.cr-toast', { hasText: 'Comment #3 cancelled' }).waitFor();
  await until(async () => (await page.locator('.cr-mark', { hasText: '3' }).count()) === 0, 'withdrawn marker gone');
  await until(() => watcher.output().includes('#3 [Ana]  CANCELLED by Ana'), 'watch line for the withdrawal');
  assert.throws(() => execFileSync(process.execPath, [BIN, 'reply', '3', 'Done', '--dir', dir], { stdio: 'pipe' }), 'no reply to a withdrawn comment');
  step('an open comment withdrawn from its marker: marker gone, Claude told, no reply possible');

  // On a phone, the phone-frame address shows the site itself.
  await page.goto(`http://localhost:${LISTEN}/__phone/menu`);
  await page.waitForURL(`http://localhost:${LISTEN}/menu`);
  await page.getByRole('heading', { name: 'Menu' }).waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  step('on a phone, /__phone/ opens the site itself, no frame');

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

  // A wrong password locks the address out at once, even for the right one.
  const guesser = await (await browser.newContext({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.8' } })).newPage();
  await guesser.goto(`http://localhost:${LISTEN}/menu`);
  await guesser.locator('input[name=password]').fill('wrong');
  await guesser.getByRole('button', { name: 'Enter' }).click();
  await guesser.getByRole('alert', { name: '' }).filter({ hasText: 'locked out for an hour' }).waitFor();
  await guesser.goto(`http://localhost:${LISTEN}/menu`);
  await guesser.locator('input[name=password]').fill(password);
  await guesser.getByRole('button', { name: 'Enter' }).click();
  await guesser.getByRole('alert').filter({ hasText: 'locked out' }).waitFor();
  step('one wrong password locks the address out');

  // A remote reviewer (as relayed by a tunnel): password first, then the app with live updates.
  const remote = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.9' } });
  const r = await remote.newPage();
  await r.goto(`http://localhost:${LISTEN}/menu`);
  await r.locator('input[name=password]').fill(password);
  await r.getByRole('button', { name: 'Enter' }).click();
  await r.getByRole('heading', { name: 'Menu' }).waitFor();
  await r.getByRole('button', { name: 'Send a design comment to Claude' }).waitFor();
  writeFileSync(cssFile, css.replace('h1 { font-size: 34px;', 'h1 { font-size: 34px; color: rgb(0, 0, 200);'));
  await until(() => r.evaluate(() => getComputedStyle(document.querySelector('h1')).color === 'rgb(0, 0, 200)'), 'remote hot update');
  writeFileSync(cssFile, css);
  step('remote reviewer: password, app, live updates over the guarded WebSocket');
  assert.match(execFileSync(process.execPath, [BIN, 'devices', '--dir', dir], { encoding: 'utf8' }), /#1 {2}Linux · Chrome|#1 {2}\S+ · \S+/);
  step('the device is listed');

  // ── A dev server without hot reload, with reload and a publish button ──
  const site = mkdtempSync(join(tmpdir(), 'claude-review-site-'));
  const html = (title) => `<!doctype html><html><head><title>${title}</title></head><body style="height:3000px"><h1>${title}</h1></body></html>`;
  writeFileSync(join(site, 'index.html'), html('Version 1'));
  writeFileSync(join(site, 'ship.sh'), 'echo "Tests: 12 passed"; sleep 1; echo "Live: v2"\n');
  const plain = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(readFileSync(join(site, 'index.html')));
  });
  await new Promise((done) => plain.listen(PLAIN_PORT, '127.0.0.1', done));
  const siteDir = join(site, '.review');
  const shipping = run(process.execPath, [BIN, 'start', '--port', String(PLAIN_PORT), '--listen', String(LISTEN + 1), '--dir', siteDir, '--lang', 'fr', '--reload', '--publish', 'sh ship.sh'], { cwd: site });
  await until(() => shipping.output().includes('Publish button'), 'second proxy banner');
  const p = await context.newPage();
  await p.goto(`http://localhost:${LISTEN + 1}/`);
  await p.getByRole('button', { name: 'Mettre en ligne' }).waitFor();
  await p.evaluate(() => window.scrollTo(0, 800));
  writeFileSync(join(site, 'index.html'), html('Version 2'));
  await p.getByRole('heading', { name: 'Version 2' }).waitFor({ timeout: 10_000 });
  await until(() => p.evaluate(() => window.scrollY === 800), 'scroll kept after the reload');
  step('reload on change for a server without hot reload, scroll kept');

  await p.getByRole('button', { name: 'Mettre en ligne' }).click();
  await p.getByRole('button', { name: 'Mettre en ligne maintenant' }).click();
  await p.locator('.cr-card', { hasText: 'en cours' }).waitFor();
  await p.locator('.cr-toast', { hasText: 'Mettre en ligne : Live: v2' }).waitFor({ timeout: 10_000 });
  await p.locator('.cr-card', { hasText: 'terminé' }).waitFor();
  assert.match(readFileSync(join(siteDir, 'publish', '1.log'), 'utf8'), /Tests: 12 passed/);
  step('publish button: runs, shows progress, reports the last line');

  const reloaded = p.waitForEvent('load');
  writeFileSync(join(site, 'ship.sh'), 'echo "Tests: 1 failed"; exit 1\n'); // a project file: the page reloads
  await reloaded;
  await p.getByRole('button', { name: 'Mettre en ligne', exact: true }).click();
  await p.getByRole('button', { name: 'Mettre en ligne maintenant' }).click();
  await p.locator('.cr-card', { hasText: 'échec' }).waitFor({ timeout: 10_000 });
  await until(() => existsSync(join(siteDir, 'inbox', '1.json')), 'failure filed as a comment');
  assert.equal(JSON.parse(readFileSync(join(siteDir, 'inbox', '1.json'), 'utf8')).author, 'claude-review');
  step('a failed publish is filed as a comment for Claude');
  plain.close();
  rmSync(site, { recursive: true, force: true });

  assert.deepEqual(errors, []);
  console.log('\nAll end-to-end checks passed.');
} finally {
  writeFileSync(cssFile, css);
  await browser?.close();
  for (const c of children) c.kill();
  rmSync(dirname(dir), { recursive: true, force: true });
}
