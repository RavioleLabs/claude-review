// Finds the review directory: --dir, then $CLAUDE_REVIEW_DIR, then a `.review/` in the project or a few levels
// below it (monorepos: apps/web/.review). With several, the most recently active wins.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target']);
const MARKERS = ['inbox', 'inbox.log', 'gate.env', 'server.json', 'replies.jsonl'];

export function isReviewDir(dir) {
  return existsSync(dir) && MARKERS.some((m) => existsSync(join(dir, m)));
}

export function findReviewDirs(start = process.cwd(), depth = 3) {
  const found = [];
  const walk = (dir, level) => {
    const candidate = join(dir, '.review');
    if (isReviewDir(candidate)) found.push(candidate);
    if (level === 0) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) walk(join(dir, entry.name), level - 1);
    }
  };
  walk(resolve(start), depth);
  return found;
}

function lastActivity(dir) {
  let latest = 0;
  for (const m of MARKERS) {
    try {
      latest = Math.max(latest, statSync(join(dir, m)).mtimeMs);
    } catch {
      /* missing */
    }
  }
  return latest;
}

export function resolveReviewDir({ dir, env = process.env, cwd = process.cwd() } = {}) {
  if (dir) return resolve(dir);
  if (env.CLAUDE_REVIEW_DIR) return resolve(env.CLAUDE_REVIEW_DIR);
  const base = env.CLAUDE_REVIEW_PROJECT || cwd;
  const found = findReviewDirs(base);
  if (found.length) return found.sort((a, b) => lastActivity(b) - lastActivity(a))[0];
  return join(resolve(base), '.review');
}
