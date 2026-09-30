// Reload on change, for dev servers without hot reload (a plain Node or Python server, static files, `node --watch`).
// The proxy watches the project folder; once files have changed and the dev server answers again, the generation goes
// up and every open page reloads itself (the overlay polls /__review/live). Files git ignores (data, builds, logs),
// .git, node_modules and the review directory never trigger a reload.
import { spawn } from 'node:child_process';
import { existsSync, realpathSync, watch } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { relative, resolve, sep } from 'node:path';

const ALWAYS_SKIPPED = /(^|\/)(node_modules|\.git)(\/|$)|(^|\/)\.DS_Store$|(~|\.swp|\.swx|\.tmp)$/;
const WAIT_FOR_SERVER_MS = 30_000;

/** Paths (relative to `root`) that git does not ignore. Outside a git repository, all of them. */
function notIgnored(root, files) {
  return new Promise((resolveFiles) => {
    const git = spawn('git', ['check-ignore', '--stdin'], { cwd: root, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    git.stdout.on('data', (d) => (out += d));
    git.on('error', () => resolveFiles(files));
    git.on('close', (code) => {
      if (code !== 0 && code !== 1) return resolveFiles(files); // 128: not a repository
      const ignored = new Set(out.split('\n').filter(Boolean));
      resolveFiles(files.filter((f) => !ignored.has(f)));
    });
    git.stdin.end(`${files.join('\n')}\n`);
  });
}

/** Resolves once the dev server answers anything at all (a restart after a server-side change takes a moment). */
async function answering(target) {
  const url = new URL(target);
  const client = url.protocol === 'https:' ? https : http;
  const end = Date.now() + WAIT_FOR_SERVER_MS;
  while (Date.now() < end) {
    const ok = await new Promise((done) => {
      const req = client.request(url, { method: 'HEAD', timeout: 1500, rejectUnauthorized: false }, (res) => {
        res.resume();
        done(true);
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => done(false));
      req.end();
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/**
 * @param o.root       project folder to watch
 * @param o.reviewDir  the review directory (never triggers a reload)
 * @param o.target     dev server URL, polled before reloading
 * @param o.delayMs    quiet time after the last change (editors and formatters write several times)
 * @param o.onReload   called with (generation, changed files)
 */
export function createReloader({ root: folder, reviewDir, target, delayMs = 300, onReload }) {
  // Real paths on both sides: on macOS the temp folder is /var → /private/var, and process.cwd() is always resolved.
  const real = (p) => (existsSync(p) ? realpathSync(p) : resolve(p));
  const root = real(folder);
  const review = relative(root, real(reviewDir)).split(sep).join('/');
  let generation = 0;
  let timer = null;
  const pending = new Set();

  const flush = async () => {
    const files = [...pending];
    pending.clear();
    const kept = await notIgnored(root, files);
    if (!kept.length) return;
    if (!(await answering(target))) return;
    generation += 1;
    onReload?.(generation, kept);
  };

  const watcher = watch(root, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const file = String(filename).split(sep).join('/');
    if (ALWAYS_SKIPPED.test(file) || (review && !review.startsWith('..') && (file === review || file.startsWith(`${review}/`)))) return;
    pending.add(file);
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delayMs);
  });
  watcher.on('error', () => {
    /* a watched folder disappeared: keep going with the others */
  });

  return {
    get generation() {
      return generation;
    },
    close() {
      clearTimeout(timer);
      watcher.close();
    },
  };
}
