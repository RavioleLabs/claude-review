// The board: every screen of the project on one zoomable canvas, with its texts: a Miro-like overview reviewers open
// at /__review/board. The project's own command (`board.command` in .review/config.json) captures the screens and
// writes .review/board/board.json plus its pictures; claude-review runs it once at start, again a few seconds after
// project files change, and on demand from the board's refresh button. One run at a time: a change during a run
// queues exactly one more.
//
// board.json, as the command writes it:
//   { generatedAt, viewport: { width, height }, groups?: [name…],
//     frames: [{ id, group, title, route?, image, hash?, width, height, texts: [line…], error? }] }
// `image` is a path inside .review/board/ (e.g. "shots/home.jpg").
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, watch, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const ALWAYS_SKIPPED = /(^|\/)(node_modules|\.git|dist|build|coverage|test-results|playwright-report)(\/|$)|(^|\/)\.DS_Store$|(~|\.swp|\.swx|\.tmp)$/;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * @param store            review store
 * @param options.command  shell command that captures the screens (run in `cwd`, gets CLAUDE_REVIEW_BOARD_DIR)
 * @param options.cwd      project folder
 * @param options.watch    re-run when files change: true = the project folder (default), an array = these folders
 *                         (relative to `cwd`, e.g. ["src", "../shared/src"]), false = only on start and on demand
 * @param options.delayMs  quiet time after the last change before a run
 * @param options.onRun    called with each finished run's state
 */
export function createBoard(store, { command, cwd = process.cwd(), watch: watching = true, delayMs = 8000, onRun } = {}) {
  const dir = store.paths.board;
  const stateFile = join(dir, 'state.json');
  const logFile = join(dir, 'capture.log');
  let child = null;
  let queued = false;
  let timer = null;
  let killer = null;
  let state = read(stateFile) ?? { status: 'idle', runs: 0 };
  if (state.status === 'running') state = { ...state, status: 'interrupted' };

  const save = () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state, null, 2));
  };

  function run(reason = 'start') {
    if (child) {
      queued = true;
      return state;
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(logFile, `# ${new Date().toISOString()}: ${reason}\n`);
    state = { ...state, status: 'running', reason, line: '', startedAt: new Date().toISOString(), endedAt: null, exitCode: null };
    save();
    let partial = '';
    const onData = (chunk) => {
      appendFileSync(logFile, chunk);
      const lines = (partial + chunk).split(/\r\n|\n|\r/);
      partial = lines.pop();
      const last = lines.map((l) => l.replace(ANSI, '').trim()).filter(Boolean).pop();
      if (last) state.line = last.slice(0, 300);
    };
    child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, CLAUDE_REVIEW_BOARD_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    killer = setTimeout(() => stop('SIGKILL'), RUN_TIMEOUT_MS);
    const done = (status, exitCode) => {
      if (!child) return;
      clearTimeout(killer);
      child = null;
      state = { ...state, status, exitCode, endedAt: new Date().toISOString(), runs: (state.runs ?? 0) + 1 };
      save();
      onRun?.(state);
      if (queued) {
        queued = false;
        run('change');
      }
    };
    child.on('error', (err) => {
      state.line = err.message;
      done('failed', null);
    });
    child.on('close', (code, signal) => done(code === 0 ? 'done' : 'failed', code ?? signal));
    return state;
  }

  function stop(signal = 'SIGTERM') {
    if (!child) return;
    try {
      if (process.platform !== 'win32') process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      /* already gone */
    }
  }

  // Project files changed: run again once they stop changing (formatters and editors write several times).
  const real = (p) => (existsSync(p) ? realpathSync(p) : resolve(p));
  const folders = watching === true ? [cwd] : Array.isArray(watching) ? watching.map((f) => resolve(cwd, f)) : [];
  const watchers = folders.filter(existsSync).map((folder) => {
    const root = real(folder);
    const review = relative(root, real(store.root)).split(sep).join('/');
    const w = watch(root, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      const file = String(filename).split(sep).join('/');
      if (ALWAYS_SKIPPED.test(file)) return;
      if (review && !review.startsWith('..') && (file === review || file.startsWith(`${review}/`))) return;
      clearTimeout(timer);
      timer = setTimeout(() => run('change'), delayMs);
    });
    w.on('error', () => {
      /* a watched folder disappeared: keep going */
    });
    return w;
  });

  return {
    run,
    /** The capture's state, plus when the board itself was last written. */
    state() {
      return { ...state, queued, generatedAt: read(join(dir, 'board.json'))?.generatedAt ?? null };
    },
    close() {
      clearTimeout(timer);
      for (const w of watchers) w.close();
      stop();
    },
  };
}

function read(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ── Temporary share link for the pictures ──
// A whiteboard (Miro, FigJam…) imports pictures from a public address. `claude-review board share` opens one for the
// board's pictures only, for a few minutes: GET /__review/board/share/<token>/shots/<file>, nothing else, no listing.
// The rest of the review stays behind the password.

const SHARE_PATH = /^\/__review\/board\/share\/([0-9a-f]{64})\/shots\/([\w.-]+\.(?:jpg|jpeg|png|webp))$/;

export function shareBoard(store, { minutes = 15 } = {}) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + Math.max(1, minutes) * 60_000).toISOString();
  mkdirSync(store.paths.board, { recursive: true });
  writeFileSync(join(store.paths.board, 'share.json'), JSON.stringify({ token, expiresAt }), { mode: 0o600 });
  return { token, expiresAt, path: `/__review/board/share/${token}/shots/` };
}

export function unshareBoard(store) {
  rmSync(join(store.paths.board, 'share.json'), { force: true });
}

/** Serves a picture through a live share link; returns false when the request is not one (the gate then applies). */
export function serveSharedShot(store, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const match = SHARE_PATH.exec(new URL(req.url ?? '/', 'http://localhost').pathname);
  if (!match) return false;
  const share = read(join(store.paths.board, 'share.json'));
  const ok =
    share &&
    Date.parse(share.expiresAt) > Date.now() &&
    typeof share.token === 'string' &&
    share.token.length === match[1].length &&
    timingSafeEqual(Buffer.from(share.token), Buffer.from(match[1]));
  const root = resolve(join(store.paths.board, 'shots'));
  const file = resolve(join(root, match[2]));
  if (!ok || !file.startsWith(root + sep) || !existsSync(file)) {
    res.statusCode = 404;
    res.setHeader('Cache-Control', 'no-store');
    res.end('not found');
    return true;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
  return true;
}
