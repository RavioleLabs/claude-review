// The publish button: runs the command the project's owner set up (`publish.command` in .review/config.json), one at a
// time, from the project folder. Nothing typed in the page reaches the command. Its output goes to
// .review/publish/<n>.log, its state to .review/publish/<n>.json; the last line it prints is what reviewers see.
// A failure is filed as a comment from “claude-review”, so Claude gets it like any other and can fix what broke.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const TAIL_LINES = 20;
// Colours and cursor moves (npm, wrangler, test runners) have nothing to do in a status line.
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

/**
 * @param store            review store
 * @param options.command  shell command, run in `cwd`
 * @param options.label    what the button says (“Publish”, “Mettre en ligne”…)
 * @param options.cwd      project folder (default: the current directory)
 * @param options.onFinish called with the final state
 */
export function createPublisher(store, { command, label = null, cwd = process.cwd(), onFinish } = {}) {
  const name = label || 'Publish'; // in the change log and failure comments; the overlay shows its own translation
  const dir = store.paths.publish;
  const stateFile = (id) => join(dir, `${id}.json`);
  const save = (state) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(stateFile(state.id), JSON.stringify(state, null, 2));
  };
  const runIds = () =>
    existsSync(dir)
      ? readdirSync(dir)
          .map((f) => /^(\d+)\.json$/.exec(f)?.[1])
          .filter(Boolean)
          .map(Number)
          .sort((a, b) => a - b)
      : [];
  const read = (id) => {
    try {
      return JSON.parse(readFileSync(stateFile(id), 'utf8'));
    } catch {
      return null;
    }
  };

  let child = null;
  let current = null;
  let stopping = false;

  // A run still marked running belongs to a proxy that stopped in the middle: it can't be followed any more.
  const lastId = runIds().at(-1);
  if (lastId !== undefined) {
    current = read(lastId);
    if (current?.status === 'running') {
      current = { ...current, status: 'interrupted', endedAt: new Date().toISOString() };
      save(current);
    }
  }

  function finish(status, exitCode, tail) {
    const { stopping: _s, ...rest } = current;
    current = { ...rest, status, exitCode, endedAt: new Date().toISOString() };
    save(current);
    child = null;
    const line = current.line ? `: ${current.line}` : '';
    if (status === 'done') store.addNote(`${name} #${current.id} ✓${line}`);
    else if (status === 'cancelled') store.addNote(`${name} #${current.id} stopped${line}`);
    else {
      store.addNote(`${name} #${current.id} failed (exit ${exitCode})${line}`);
      const log = relative(process.cwd(), join(dir, `${current.id}.log`)) || join(dir, `${current.id}.log`);
      const comment = store.addComment(
        {
          comment: `${name} #${current.id} failed (exit ${exitCode}). Last lines of ${log}:\n\n${tail.join('\n') || '(no output)'}`,
          author: 'claude-review',
          kind: 'publish',
          publish: current.id,
          route: '/',
          target: null,
        },
        '',
      );
      store.appendLog(comment);
    }
    onFinish?.(current);
  }

  function start({ by = 'this computer' } = {}) {
    if (child) return { error: 'busy', state: current };
    const id = (runIds().at(-1) ?? 0) + 1;
    const log = join(dir, `${id}.log`);
    current = { id, status: 'running', line: '', by, startedAt: new Date().toISOString(), endedAt: null, exitCode: null };
    save(current);
    stopping = false;
    const tail = [];
    let partial = '';
    const take = (text) => {
      for (const raw of text.split(/\r\n|\n|\r/)) {
        const line = raw.replace(ANSI, '').trim();
        if (!line) continue;
        current.line = line.slice(0, 300);
        tail.push(line);
        if (tail.length > TAIL_LINES) tail.shift();
      }
    };
    let saveTimer = null;
    const onData = (chunk) => {
      appendFileSync(log, chunk);
      const lines = (partial + chunk).split(/\r\n|\n|\r/);
      partial = lines.pop();
      take(lines.join('\n'));
      saveTimer ??= setTimeout(() => {
        saveTimer = null;
        if (current.status === 'running') save(current);
      }, 200);
    };

    child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32', // its own process group, so Stop reaches npm, node and whatever they started
      env: { ...process.env, CLAUDE_REVIEW_DIR: store.root, CLAUDE_REVIEW_PUBLISH: String(id) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      take(err.message);
      finish('failed', null, tail);
    });
    child.on('close', (code, signal) => {
      clearTimeout(saveTimer);
      take(partial);
      if (!child) return; // already finished by an 'error'
      finish(stopping ? 'cancelled' : code === 0 ? 'done' : 'failed', code ?? signal, tail);
    });
    return current;
  }

  /**
   * First call: SIGTERM to the command's process group, and the command decides — a deploy script may finish the
   * upload it started rather than leave production half-done. Second call while it is still stopping: SIGKILL.
   */
  function cancel() {
    if (!child) return false;
    const signal = stopping ? 'SIGKILL' : 'SIGTERM';
    stopping = true;
    current = { ...current, stopping: true };
    save(current);
    try {
      if (process.platform === 'win32') child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch {
      /* already gone */
    }
    return true;
  }

  return { label, start, cancel, state: () => current, running: () => Boolean(child) };
}
