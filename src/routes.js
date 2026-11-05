// Review endpoints under /__review (and the phone frame under /__phone), as a connect-style handler.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { overlayBundle } from './bundle.js';
import { langFrom } from './i18n.js';
import { boardPage, isHandheld, journalPage, phonePage, phoneRedirectScript, siteRoute } from './pages.js';
import { normalizeRoute } from './store.js';

const MAX_BODY = 12 * 1024 * 1024;
const RENDER = fileURLToPath(new URL('./render.js', import.meta.url));
const RENDER_TIMEOUT_MS = 45_000;
export const SNAPSHOT_CSP = "script-src 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'; form-action 'none'";
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function send(res, status, type, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

const json = (res, status, body) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(body));

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('request too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Renders the screenshot in a child process, then appends the comment to inbox.log (so watchers see it with its image). */
function renderThenLog(store, comment, baseUrl) {
  const child = spawn(process.execPath, [RENDER, store.root, String(comment.id), baseUrl], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const timer = setTimeout(() => child.kill('SIGKILL'), RENDER_TIMEOUT_MS);
  child.on('close', (code) => {
    clearTimeout(timer);
    const suffix =
      code === 0
        ? ` + ${comment.id}.png`
        : code === 3
          ? '  (no screenshot: npm i -D playwright && npx playwright install chromium)'
          : `  (no screenshot: ${stderr.trim().split('\n').pop() || `exit ${code}`})`;
    store.appendLog(comment, suffix);
  });
}

/** Renders the « after » picture of a comment, quietly (Claude needs no log line for it). */
function renderAfter(store, id, baseUrl) {
  const child = spawn(process.execPath, [RENDER, store.root, String(id), baseUrl, 'after'], { stdio: 'ignore' });
  const timer = setTimeout(() => child.kill('SIGKILL'), RENDER_TIMEOUT_MS);
  child.on('close', () => clearTimeout(timer));
}

/** An « after » picture is taken while the change is fresh: up to this long after Claude's first reply. */
export const AFTER_WINDOW_MS = 60 * 60 * 1000;

/** What the browser sends, minus anything unexpected. */
function sanitize(body) {
  const pick = (v, max = 400) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const record = {
    comment: String(body.comment).trim().slice(0, 5000),
    author: pick(body.author, 40) || null,
    route: pick(body.route, 2000) ?? '/',
    title: pick(body.title, 300),
    viewport: body.viewport && typeof body.viewport === 'object' ? body.viewport : undefined,
    colorScheme: body.colorScheme === 'dark' ? 'dark' : 'light',
    reducedMotion: body.reducedMotion === true ? true : undefined,
    theme: pick(body.theme, 40) ?? null,
    scroll: body.scroll && typeof body.scroll === 'object' ? body.scroll : { x: 0, y: 0 },
    click: body.click && typeof body.click === 'object' ? body.click : { x: 0, y: 0 },
    target: body.target && typeof body.target === 'object' ? body.target : null,
    screen: pick(body.screen, 120) || null,
    dialog: pick(body.dialog, 120) || null,
    components: Array.isArray(body.components) ? body.components.filter((c) => typeof c === 'string').slice(0, 8) : [],
    userAgent: pick(body.userAgent, 400),
  };
  return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined));
}

/**
 * Actions (comment, publish) only come from the overlay itself: never from another site open in the same browser:
 * requests from this computer skip the password, so a page elsewhere could otherwise post to localhost.
 */
function fromOverlay(req, { needHeader = false } = {}) {
  if (needHeader && req.headers['x-claude-review'] !== '1') return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/**
 * @param store       see src/store.js
 * @param options.lang        'auto' | 'en' | 'fr'
 * @param options.screenshots render a screenshot per comment (needs Playwright)
 * @param options.onComment   called with each stored comment
 * @param options.reloader    src/reload.js instance, when pages reload on change
 * @param options.publisher   src/publish.js instance, when the publish button is set up
 * @param options.board       src/board.js instance, when the screens board is set up
 */
export function createReviewRoutes(store, { lang = 'auto', screenshots = true, onComment, reloader = null, publisher = null, board = null } = {}) {
  return async function reviewRoutes(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const L = langFrom(lang, req.headers['accept-language']);
    try {
      if (req.method === 'GET' && (path === '/__phone' || path.startsWith('/__phone/'))) {
        const route = siteRoute((path.slice('/__phone'.length) || '/') + url.search);
        // A phone or a tablet shows the site itself: the frame only stands in for one on a computer.
        if (isHandheld(req.headers)) {
          res.writeHead(302, { Location: route, 'Cache-Control': 'no-store', Vary: 'User-Agent, Sec-CH-UA-Mobile' });
          return res.end();
        }
        return send(res, 200, 'text/html; charset=utf-8', phonePage({ L, route }));
      }
      if (path !== '/__review' && !path.startsWith('/__review/')) return next();
      const sub = path.slice('/__review'.length) || '/';

      if (req.method === 'POST' && !fromOverlay(req, { needHeader: sub.startsWith('/publish') || sub === '/cancel' || sub.startsWith('/board') })) return json(res, 403, { error: 'not from the review overlay' });

      // The screens board: refresh on demand (the capture also runs on start and when project files change).
      if (req.method === 'POST' && sub === '/board/refresh') {
        if (!board) return json(res, 404, { error: 'no board command set up' });
        return json(res, 200, { state: board.run('refresh') });
      }

      if (req.method === 'POST' && (sub === '/publish' || sub === '/publish/cancel')) {
        if (!publisher) return json(res, 404, { error: 'no publish command set up' });
        if (sub === '/publish/cancel') return json(res, 200, { stopped: publisher.cancel(), state: publisher.state() });
        const started = publisher.start({ by: req.reviewer ?? 'reviewer' });
        if (started.error) return json(res, 409, { error: started.error, state: started.state });
        return json(res, 200, { state: started });
      }

      // The reviewer withdraws a comment Claude has not answered yet.
      if (req.method === 'POST' && sub === '/cancel') {
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return json(res, 400, { error: 'invalid JSON' });
        }
        const comment = Number.isInteger(body?.id) ? store.comments().find((c) => c.id === body.id) : null;
        if (!comment) return json(res, 404, { error: 'unknown comment' });
        if (comment.status === 'done') return json(res, 409, { error: 'already answered by Claude' });
        if (comment.status === 'open') {
          const by = typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 40) : (comment.author ?? null);
          store.cancelComment(comment.id, by);
          store.appendCancelLog(comment, by);
        }
        return json(res, 200, { id: comment.id, status: 'cancelled' });
      }

      // The page as the reviewer sees it once Claude's change is in: the « after » of the change log.
      if (req.method === 'POST' && sub === '/after') {
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return json(res, 400, { error: 'invalid JSON' });
        }
        const comment = Number.isInteger(body?.id) ? store.comments().find((c) => c.id === body.id) : null;
        if (!comment) return json(res, 404, { error: 'unknown comment' });
        if (comment.status !== 'done') return json(res, 409, { error: 'not answered yet' });
        if (comment.after) return json(res, 200, { id: comment.id, after: true });
        if (Date.now() - Date.parse(comment.replies[0].at) > AFTER_WINDOW_MS) return json(res, 409, { error: 'too long after the change' });
        if (typeof body.html !== 'string' || !body.html) return json(res, 400, { error: 'no page copy' });
        const { viewport, colorScheme, scroll, click } = sanitize({ comment: '-', ...body });
        if (store.setAfter(comment.id, { viewport, colorScheme, scroll, click }, body.html) && screenshots) {
          renderAfter(store, comment.id, `${req.socket.encrypted ? 'https' : 'http'}://127.0.0.1:${req.socket.localPort}`);
        }
        return json(res, 200, { id: comment.id, after: true });
      }

      if (req.method === 'POST' && sub === '/') {
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return json(res, 400, { error: 'invalid JSON' });
        }
        if (typeof body?.comment !== 'string' || !body.comment.trim()) return json(res, 400, { error: 'empty comment' });
        const stored = store.addComment(sanitize(body), typeof body.html === 'string' ? body.html : '');
        json(res, 200, { id: stored.id });
        onComment?.(stored);
        const local = `${req.socket.encrypted ? 'https' : 'http'}://127.0.0.1:${req.socket.localPort}`;
        if (screenshots) renderThenLog(store, stored, local);
        else store.appendLog(stored);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (sub === '/overlay.js') return send(res, 200, 'text/javascript; charset=utf-8', overlayBundle({ lang, reload: Boolean(reloader), generation: reloader ? reloader.generation : null, publish: publisher ? { label: publisher.label } : null, board: Boolean(board) }));
      if (sub === '/board' || sub === '/board/') return send(res, 200, 'text/html; charset=utf-8', boardPage({ L, configured: Boolean(board) }));
      if (sub === '/board/data') {
        let data = null;
        try {
          data = JSON.parse(readFileSync(join(store.paths.board, 'board.json'), 'utf8'));
        } catch {
          /* not captured yet */
        }
        return json(res, 200, { board: data, state: board ? board.state() : null });
      }
      const boardFile = /^\/board\/(shots\/[\w.-]+\.(?:jpg|jpeg|png|webp))$/.exec(sub);
      if (boardFile) {
        const root = resolve(store.paths.board);
        const full = resolve(join(root, boardFile[1]));
        if (!full.startsWith(root + sep) || !existsSync(full)) return json(res, 404, { error: 'not found' });
        res.statusCode = 200;
        res.setHeader('Content-Type', TYPES[extname(full).toLowerCase()]);
        // Pictures are addressed by content (?v=<hash>): they can be kept.
        res.setHeader('Cache-Control', url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'no-store');
        return res.end(readFileSync(full));
      }
      if (sub === '/phone.js') return send(res, 200, 'text/javascript; charset=utf-8', phoneRedirectScript());
      if (sub === '/replies') return json(res, 200, { replies: store.replies(Number(url.searchParams.get('after') ?? -1)) });
      if (sub === '/live') return json(res, 200, { reload: reloader ? reloader.generation : null, publish: publisher ? { label: publisher.label, state: publisher.state() } : null });
      if (sub === '/pins') {
        const route = url.searchParams.get('route') ?? '/';
        const pins = store.comments({ route: normalizeRoute(route) }).filter((c) => c.kind !== 'publish').map((c) => ({
          id: c.id,
          author: c.author ?? null,
          comment: c.comment,
          status: c.status,
          replies: c.replies,
          click: c.click ?? { x: 0, y: 0 },
          scroll: c.scroll ?? { x: 0, y: 0 },
          target: c.target ? { path: c.target.path, rect: c.target.rect } : null,
          screen: c.screen ?? null,
          dialog: c.dialog ?? null,
          answeredAt: c.replies[0]?.at ?? null,
          after: Boolean(c.after),
        }));
        return json(res, 200, { pins });
      }
      if (sub === '/comments') {
        const status = ['open', 'done', 'cancelled'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'all';
        return json(res, 200, { comments: store.comments({ status }) });
      }
      if (sub === '/journal' || sub === '/journal/') return send(res, 200, 'text/html; charset=utf-8', journalPage({ L, store }));

      const file = /^\/(\d+)(\.after)?\.(html|png)$/.exec(sub);
      if (file) {
        const later = Boolean(file[2]);
        const full = file[3] === 'png' ? store.screenshotPath(file[1], { later }) : store.snapshotPath(file[1], { later });
        if (!existsSync(full)) return json(res, 404, { error: 'not found' });
        // The page copy comes from a reviewer's browser: shown as a still picture, never run (no scripts, frames or requests).
        if (file[3] === 'html') res.setHeader('Content-Security-Policy', SNAPSHOT_CSP);
        return send(res, 200, TYPES[`.${file[3]}`], readFileSync(full));
      }

      // Free-form pages Claude can publish for reviewers (proposals, comparisons): .review/pages/…
      const page = /^\/pages\/(.+)$/.exec(sub);
      if (page) {
        const root = resolve(store.paths.pages);
        const full = resolve(join(root, decodeURIComponent(page[1])));
        const type = TYPES[extname(full).toLowerCase()];
        if (!full.startsWith(root + sep) || !type || !existsSync(full)) return json(res, 404, { error: 'not found' });
        return send(res, 200, type, readFileSync(full));
      }
      return next();
    } catch (err) {
      return json(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
}
