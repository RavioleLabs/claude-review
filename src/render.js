#!/usr/bin/env node
// Screenshot of a comment: Chromium (Playwright) renders the DOM copy served by the proxy at the reviewer's viewport,
// size, pixel density and colour scheme, restores the scroll positions, rings the tapped spot and outlines the element.
//   node src/render.js <review dir> <comment id> <base url> [after]
// With `after`: the copy of the page taken once Claude's change was in (<id>.after.html → <id>.after.png).
// Exit codes: 0 ok, 3 Playwright missing, 1 other error. Runs as a child process so a crash never touches the proxy.
import { createStore } from './store.js';

const [dir, id, base, which] = process.argv.slice(2);
const later = which === 'after';
const store = createStore(dir);
const found = store.getComment(id);
const comment = later && found ? { id: found.id, ...store.after(id) } : found;
if (!found || (later && !store.after(id))) {
  console.error(`comment ${id}${later ? ' (after)' : ''} not found`);
  process.exit(1);
}

let chromium;
for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
  try {
    ({ chromium } = await import(name));
    break;
  } catch {
    /* try the next one */
  }
}
if (!chromium) {
  console.error('playwright not installed');
  process.exit(3);
}

const { viewport = {}, click = { x: 0, y: 0 }, scroll = { x: 0, y: 0 }, colorScheme } = comment;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: Math.max(200, viewport.width ?? 390), height: Math.max(200, viewport.height ?? 844) },
    deviceScaleFactor: Math.min(Math.max(viewport.dpr ?? 2, 1), 2),
    colorScheme: colorScheme === 'dark' ? 'dark' : 'light',
  });
  const page = await context.newPage();
  await page.goto(`${base}/__review/${comment.id}${later ? '.after' : ''}.html`, { waitUntil: 'networkidle', timeout: 20_000 }).catch(() => {});
  await page.evaluate(
    async ({ x, y, sx, sy }) => {
      await document.fonts?.ready;
      window.scrollTo(sx, sy);
      document.querySelectorAll('[data-cr-scroll]').forEach((node) => {
        const [left, top] = (node.getAttribute('data-cr-scroll') ?? '0,0').split(',').map(Number);
        node.scrollLeft = left;
        node.scrollTop = top;
      });
      const target = document.querySelector('[data-cr-target]');
      if (target instanceof HTMLElement) {
        target.style.outline = '2px dashed #ff0078';
        target.style.outlineOffset = '2px';
      }
      const ring = document.createElement('div');
      ring.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:3px solid #ff0078;background:rgb(255 0 120 / 0.3);box-shadow:0 0 0 3px #fff;z-index:2147483647;pointer-events:none`;
      document.body.append(ring);
    },
    { x: click.x, y: click.y, sx: scroll.x ?? 0, sy: scroll.y ?? 0 },
  );
  await page.screenshot({ path: store.screenshotPath(comment.id, { later }) });
} finally {
  await browser.close();
}
