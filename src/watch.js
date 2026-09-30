// Prints one line per new review comment — for Claude Code plugin monitors, or `claude-review watch` in a terminal.
// Waits for a review directory to appear, follows every one it finds under the working directory.
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { findReviewDirs } from './discover.js';

export function watch({ cwd = process.cwd(), dirs: fixed, out = (line) => process.stdout.write(`${line}\n`), intervalMs = 1000 } = {}) {
  const offsets = new Map(); // log file → bytes already read
  const track = (dir) => {
    const log = join(dir, 'inbox.log');
    if (offsets.has(log)) return;
    offsets.set(log, existsSync(log) ? statSync(log).size : 0); // only comments that arrive from now on
  };
  const scan = () => (fixed ?? findReviewDirs(cwd)).forEach(track);
  scan();
  const rescan = setInterval(scan, 10_000);
  const poll = setInterval(() => {
    for (const [log, offset] of offsets) {
      if (!existsSync(log)) continue;
      const size = statSync(log).size;
      if (size < offset) offsets.set(log, 0); // truncated
      if (size <= offset) continue;
      const fd = openSync(log, 'r');
      const buffer = Buffer.alloc(size - offset);
      readSync(fd, buffer, 0, buffer.length, offset);
      closeSync(fd);
      offsets.set(log, size);
      const prefix = offsets.size > 1 ? `[${relative(cwd, join(log, '..')) || '.review'}] ` : '';
      for (const line of buffer.toString('utf8').split('\n').filter(Boolean)) out(prefix + line);
    }
  }, intervalMs);
  return () => {
    clearInterval(rescan);
    clearInterval(poll);
  };
}

