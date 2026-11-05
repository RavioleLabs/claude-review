// The `.review/` file protocol (docs/protocol.md). Shared by the dev-server middleware, the CLI, the MCP server
// and the watcher, so any of them can run on its own. No dependencies.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** Parses a KEY=VALUE file (comments and blank lines ignored). */
export function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const vars = {};
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    vars[line.slice(0, line.indexOf('=')).trim()] = line.slice(line.indexOf('=') + 1).trim();
  }
  return vars;
}

/** Writes a KEY=VALUE file readable by the owner only. */
export function writeEnvFile(file, vars) {
  const body = Object.entries(vars)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  writeFileSync(file, `${body}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

/** Route without query string or trailing slash, lower-cased: how comments are matched to a page. */
export function normalizeRoute(route) {
  const path = String(route ?? '/').split(/[?#]/)[0].toLowerCase();
  return path.length > 1 ? path.replace(/\/+$/, '') : '/';
}

/** One line per comment in inbox.log: what a watcher (and Claude) sees first. */
export function formatLogLine(comment, suffix = '') {
  const who = comment.author ? ` [${comment.author}]` : '';
  const t = comment.target;
  const label = t?.label ?? t?.text;
  const target = t ? ` on ${t.tag}${label ? ` “${String(label).slice(0, 40)}”` : ''}` : '';
  const components = comment.components?.length ? ` (${comment.components.slice(0, 3).join(' ‹ ')})` : '';
  const text = String(comment.comment ?? '').replace(/\s+/g, ' ').slice(0, 200);
  return `#${comment.id}${who}  ${comment.route ?? '/'}${target}${components}  “${text}”${suffix}`;
}

export function createStore(dir = '.review') {
  const root = resolve(dir);
  const paths = {
    root,
    inbox: join(root, 'inbox'),
    log: join(root, 'inbox.log'),
    replies: join(root, 'replies.jsonl'),
    journal: join(root, 'journal.jsonl'),
    gateEnv: join(root, 'gate.env'),
    gateSecret: join(root, 'gate-secret'),
    tunnelEnv: join(root, 'tunnel.env'),
    server: join(root, 'server.json'),
    pages: join(root, 'pages'),
    config: join(root, 'config.json'),
    devices: join(root, 'devices.json'),
    lockouts: join(root, 'lockouts.json'),
    publish: join(root, 'publish'),
    board: join(root, 'board'),
  };

  const ensure = () => mkdirSync(paths.inbox, { recursive: true });

  function ids() {
    if (!existsSync(paths.inbox)) return [];
    return readdirSync(paths.inbox)
      .map((f) => /^(\d+)\.json$/.exec(f)?.[1])
      .filter(Boolean)
      .map(Number)
      .sort((a, b) => a - b);
  }

  function getComment(id) {
    const file = join(paths.inbox, `${Number(id)}.json`);
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  /** Stores a new comment (JSON + DOM snapshot) under the next free number. Safe with concurrent writers. */
  function addComment(record, html = '') {
    ensure();
    const { id: _id, receivedAt: _at, ...rest } = record;
    for (let attempt = 0; attempt < 100; attempt++) {
      const id = (ids().at(-1) ?? 0) + 1;
      const stored = { id, receivedAt: new Date().toISOString(), ...rest };
      try {
        writeFileSync(join(paths.inbox, `${id}.json`), JSON.stringify(stored, null, 2), { flag: 'wx' });
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        throw err;
      }
      writeFileSync(join(paths.inbox, `${id}.html`), html);
      return stored;
    }
    throw new Error('could not allocate a comment number');
  }

  const replies = (after = -1) => readJsonl(paths.replies).filter((r) => r.n > after);

  const cancelPath = (id) => join(paths.inbox, `${Number(id)}.cancelled`);
  /** `{ at, by }` when the reviewer withdrew this comment before Claude answered it, otherwise null. */
  function cancelled(id) {
    if (!existsSync(cancelPath(id))) return null;
    try {
      return JSON.parse(readFileSync(cancelPath(id), 'utf8'));
    } catch {
      return { at: null, by: null };
    }
  }

  // « After » picture of a comment: the page as the reviewer saw it once Claude's change was in (see POST /__review/after).
  const afterPath = (id, ext) => join(paths.inbox, `${Number(id)}.after.${ext}`);
  /** `{ at, viewport, scroll, click, colorScheme }` of the « after » copy of the page, or null. */
  function after(id) {
    if (!existsSync(afterPath(id, 'json'))) return null;
    try {
      return JSON.parse(readFileSync(afterPath(id, 'json'), 'utf8'));
    } catch {
      return null;
    }
  }
  /** Stores the « after » copy of the page once; false when there already is one. */
  function setAfter(id, meta, html) {
    try {
      writeFileSync(afterPath(id, 'json'), JSON.stringify({ at: new Date().toISOString(), ...meta }), { flag: 'wx' });
    } catch (err) {
      if (err.code === 'EEXIST') return false;
      throw err;
    }
    writeFileSync(afterPath(id, 'html'), html);
    return true;
  }

  /** The reviewer withdraws an open comment: Claude must leave it alone. Returns the stored mark. */
  function cancelComment(id, by = null) {
    const mark = { at: new Date().toISOString(), by: by ? String(by).slice(0, 40) : null };
    writeFileSync(cancelPath(id), JSON.stringify(mark));
    return mark;
  }

  /** Replies are what the reviewer sees as a toast; a comment with at least one reply is "done". */
  function addReply(to, text) {
    mkdirSync(root, { recursive: true });
    const last = readJsonl(paths.replies).reduce((max, r) => Math.max(max, Number(r.n) || 0), 0);
    const reply = { n: last + 1, to: Number(to), text: String(text), at: new Date().toISOString() };
    appendFileSync(paths.replies, `${JSON.stringify(reply)}\n`);
    return reply;
  }

  const notes = () => readJsonl(paths.journal);

  function addNote(text) {
    mkdirSync(root, { recursive: true });
    const note = { at: new Date().toISOString(), text: String(text) };
    appendFileSync(paths.journal, `${JSON.stringify(note)}\n`);
    return note;
  }

  /** Comments with their replies and status (open, done, or cancelled by the reviewer), oldest first. */
  function comments({ status = 'all', route } = {}) {
    const all = readJsonl(paths.replies);
    return ids()
      .map(getComment)
      .filter(Boolean)
      .map((c) => {
        const own = all.filter((r) => Number(r.to) === c.id).map(({ text, at }) => ({ text, at }));
        const withdrawn = own.length ? null : cancelled(c.id);
        const later = own.length ? after(c.id) : null;
        return {
          ...c,
          replies: own,
          status: own.length ? 'done' : withdrawn ? 'cancelled' : 'open',
          ...(withdrawn ? { cancelled: withdrawn } : {}),
          ...(later ? { after: { at: later.at } } : {}),
        };
      })
      .filter((c) => status === 'all' || c.status === status)
      .filter((c) => route === undefined || normalizeRoute(c.route) === normalizeRoute(route));
  }

  const snapshotPath = (id, { later = false } = {}) => (later ? afterPath(id, 'html') : join(paths.inbox, `${Number(id)}.html`));
  const screenshotPath = (id, { later = false } = {}) => (later ? afterPath(id, 'png') : join(paths.inbox, `${Number(id)}.png`));

  /** The log line that tells Claude a comment was withdrawn. */
  function appendCancelLog(comment, by = null) {
    mkdirSync(root, { recursive: true });
    const who = comment.author ? ` [${comment.author}]` : '';
    const text = String(comment.comment ?? '').replace(/\s+/g, ' ').slice(0, 120);
    appendFileSync(paths.log, `#${comment.id}${who}  CANCELLED${by ? ` by ${by}` : ''}: do not handle it  “${text}”\n`);
  }

  function appendLog(comment, suffix = '') {
    mkdirSync(root, { recursive: true });
    const where = relative(process.cwd(), join(paths.inbox, `${comment.id}.json`)) || join(paths.inbox, `${comment.id}.json`);
    appendFileSync(paths.log, `${formatLogLine(comment, suffix)}  → ${where}\n`);
  }

  const gate = () => {
    const env = readEnvFile(paths.gateEnv);
    return { password: env.REVIEW_PASSWORD ?? '', host: env.REVIEW_HOST ?? '' };
  };

  const tunnel = () => {
    const env = readEnvFile(paths.tunnelEnv);
    return { token: env.TUNNEL_TOKEN ?? '', host: env.TUNNEL_HOST ?? '' };
  };

  const readJson = (file, fallback) => {
    if (!existsSync(file)) return fallback;
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  };
  const writePrivateJson = (file, value) => {
    mkdirSync(root, { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  };

  /** Devices signed in with the password, in sign-in order: `{ n, id, label, firstSeen, lastSeen }`. */
  const devices = () => readJson(paths.devices, { devices: [] }).devices ?? [];
  const saveDevices = (list) => writePrivateJson(paths.devices, { devices: list });

  /** Wrong-password times per address: `{ "<address>": [<ms>, …] }`. Kept on disk so a restart doesn't reset them. */
  const lockouts = () => readJson(paths.lockouts, {});
  const saveLockouts = (map) => writePrivateJson(paths.lockouts, map);
  /** Lifts every lockout; returns how many addresses were locked out or had failures. */
  function clearLockouts() {
    const count = Object.keys(lockouts()).length;
    if (existsSync(paths.lockouts)) rmSync(paths.lockouts);
    return count;
  }

  function readServerInfo() {
    if (!existsSync(paths.server)) return null;
    try {
      return JSON.parse(readFileSync(paths.server, 'utf8'));
    } catch {
      return null;
    }
  }

  function writeServerInfo(info) {
    mkdirSync(root, { recursive: true });
    writeFileSync(paths.server, JSON.stringify({ ...(readServerInfo() ?? {}), ...info }, null, 2));
  }

  return {
    root,
    paths,
    ensure,
    ids,
    getComment,
    addComment,
    comments,
    replies,
    addReply,
    cancelled,
    cancelComment,
    after,
    setAfter,
    appendCancelLog,
    notes,
    addNote,
    snapshotPath,
    screenshotPath,
    appendLog,
    gate,
    tunnel,
    devices,
    saveDevices,
    lockouts,
    saveLockouts,
    clearLockouts,
    readServerInfo,
    writeServerInfo,
  };
}
