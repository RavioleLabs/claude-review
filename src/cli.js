// claude-review command line. `start` is the only command people need; the others are for scripts and Claude.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { shareBoard, unshareBoard } from './board.js';
import { readConfig, startOptions } from './config.js';
import { resolveReviewDir } from './discover.js';
import { generatePassword, LOCKOUT_MS, setPassword } from './gate.js';
import { runMcpServer } from './mcp.js';
import { startProxy } from './proxy.js';
import { createStore, formatLogLine } from './store.js';
import { startTunnel } from './tunnel.js';
import { watch } from './watch.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const DEV_PORTS = [5173, 5174, 3000, 3001, 4321, 4200, 8080, 8000, 8081, 5500, 1234];

const HELP = `claude-review ${VERSION}: live design review of your running app, straight into Claude.

  claude-review start               Review your running dev server (detected automatically)
  claude-review start --public      …and share it with a password-protected public link

Other commands
  watch               Print each new comment as it arrives
  list [--all]        Open comments (--all: every comment)
  show <id>           One comment as JSON
  reply <id> <text>   Answer a comment (appears on the reviewer's screen, marks it done)
  note <text>         Add to the change log (/__review/journal)
  password [new|<v>]  Show the review password, or set a new one (signs every device out)
  devices             Devices signed in with the password
  devices remove <n>  Sign one out and free its spot
  unlock              Lift the lockouts after wrong passwords
  board share [<min>] Open a temporary public link to the board's pictures (default 15 min), for a whiteboard import
  board unshare       Close it now
  status              Review directory, addresses, password, devices, counts
  mcp                 Run the MCP server (stdio)

start options (also settable in .review/config.json; the command line wins)
  --port <n>          Dev server port (default: detected among ${DEV_PORTS.slice(0, 6).join(', ')}…)
  --target <url>      Dev server URL instead of --port (e.g. https://localhost:8443)
  --listen <n>        Port of the review address (default 5180)
  --public            Also open a public link (Cloudflare quick tunnel, or your named tunnel)
  --phone             Show the site inside a phone frame on desktop
  --lang <en|fr>      Interface language (default: the reviewer's browser)
  --local             This computer only (no access from the local network)
  --no-screenshots    Don't render screenshots
  --reload            Reload open pages when project files change (dev servers without hot reload)
  --attempts <n>      Wrong passwords per address before an hour of lockout (default 1)
  --devices <n>       Devices allowed to sign in with the password (default 3, 0 = no limit)
  --publish <cmd>     Add a publish button that runs <cmd> in the project

  --dir <path>        Review directory (default: ./.review, or the one found in the project)
`;

function parseArgs(argv) {
  const flags = {};
  const args = [];
  const valued = new Set(['port', 'target', 'listen', 'lang', 'dir', 'attempts', 'devices', 'publish']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [name, inline] = a.slice(2).split('=');
      if (valued.has(name)) flags[name] = inline ?? argv[++i];
      else flags[name] = true;
    } else if (a === '-h') flags.help = true;
    else args.push(a);
  }
  return { flags, args };
}

const reachable = (port, host = 'localhost') =>
  new Promise((done) => {
    const socket = net.connect({ port, host, autoSelectFamily: true, timeout: 400 });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      done(false);
    });
    socket.once('error', () => done(false));
  });

async function detectDevServer() {
  for (const port of DEV_PORTS) if (await reachable(port)) return `http://localhost:${port}`;
  return null;
}

async function freePort(start, host) {
  for (let port = start; port < start + 30; port++) {
    const free = await new Promise((done) => {
      const probe = net.createServer();
      probe.once('error', () => done(false));
      probe.listen(port, host, () => probe.close(() => done(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free port between ${start} and ${start + 29}`);
}

function lanAddress() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).map((i) => ({ ...i, name })));
  const v4 = all.filter((i) => i.family === 'IPv4' && !i.internal);
  return (v4.find((i) => /^(en|eth|wl)/.test(i.name)) ?? v4[0])?.address ?? null;
}

/** .review/ holds comments, the password and tunnel settings: never committed. */
function ensureGitignored(dir) {
  const cwd = process.cwd();
  const rel = relative(cwd, dir);
  if (rel.startsWith('..') || !(existsSync(join(cwd, '.git')) || existsSync(join(cwd, '.gitignore')))) return;
  const file = join(cwd, '.gitignore');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const entry = `${rel.replace(/\\/g, '/')}/`;
  const name = basename(dir);
  // A pattern without a slash (".review/") matches at every level.
  const covered = [entry, entry.slice(0, -1), `/${entry}`, `/${entry.slice(0, -1)}`, `${name}/`, name];
  if (current.split('\n').some((l) => covered.includes(l.trim()))) return;
  appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}${entry}\n`);
}

const alive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function start(flags) {
  const store = createStore(flags.dir ? resolve(flags.dir) : join(process.cwd(), '.review'));
  store.ensure();
  ensureGitignored(store.root);
  let options;
  try {
    options = startOptions(flags, readConfig(store));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const target = options.target ?? (await detectDevServer());
  if (!target) {
    console.error(`No dev server found on ports ${DEV_PORTS.join(', ')}.\nStart it first, or tell me where it is: claude-review start --port <n>`);
    process.exit(1);
  }

  // Remote access always needs the password; this computer never does.
  let { password } = store.gate();
  if (!password) {
    password = generatePassword();
    setPassword(store, password);
  }

  const host = options.local ? '127.0.0.1' : '0.0.0.0';
  const port = await freePort(options.listen, host);
  const server = await startProxy({
    store,
    target,
    port,
    host,
    lang: options.lang,
    phoneFrame: options.phone,
    screenshots: options.screenshots,
    reload: options.reload,
    attempts: options.attempts,
    devices: options.devices,
    publish: options.publish,
    onComment: (c) => console.log(`  ↳ ${formatLogLine(c)}`),
    onPublish: (s) => console.log(`  ↳ ${options.publish.label || 'Publish'} #${s.id} ${s.status}${s.line ? `: ${s.line}` : ''}`),
    board: options.board,
    onBoard: (s) => console.log(`  ↳ Board ${s.status}${s.status === 'done' ? '' : s.line ? `: ${s.line}` : ''}`),
  });

  const local = `http://localhost:${port}`;
  const lanIp = options.local ? null : lanAddress();
  const lan = lanIp ? `http://${lanIp}:${port}` : null;
  store.writeServerInfo({ proxy: local, lan, target, publicUrl: null, pid: process.pid, startedAt: new Date().toISOString() });

  const pad = (label) => `  ${label.padEnd(18)}`;
  const signedIn = store.devices().length;
  console.log(`\n  claude-review ▸ reviewing ${target}\n`);
  console.log(`${pad('On this computer')}${local}`);
  if (lan) console.log(`${pad('On your phone')}${lan}   (same Wi-Fi)`);
  console.log(`${pad('Password')}${password}   (${options.attempts === 1 ? 'one try' : `${options.attempts} tries`} per address, never asked on this computer)`);
  console.log(`${pad('Devices')}${options.devices ? `${signedIn}/${options.devices}` : signedIn} signed in   (claude-review devices)`);
  console.log(`${pad('Change log')}${local}/__review/journal`);
  if (options.reload) console.log(`${pad('Reload')}pages reload when project files change`);
  if (options.board) console.log(`${pad('Board')}${local}/__review/board   (runs: ${options.board.command})`);
  if (options.publish) console.log(`${pad('Publish button')}${options.publish.label ? `“${options.publish.label}” ` : ''}runs: ${options.publish.command}`);
  console.log(`\n  Comments land in ${relative(process.cwd(), store.root) || '.review'}/. In Claude Code: “watch the review” (claude-review plugin), or run: claude-review watch\n`);

  let tunnel = null;
  if (options.public) {
    console.log('  Opening the public link…');
    tunnel = startTunnel({
      store,
      port,
      onUrl: (url) => {
        store.writeServerInfo({ publicUrl: url });
        console.log(`\n${pad('Public link')}${url}   (password above)\n`);
      },
      onExit: (message) => console.error(`\n  Public link unavailable: ${message}\n`),
    });
  }

  const stop = () => {
    tunnel?.kill('SIGTERM');
    store.writeServerInfo({ proxy: null, lan: null, publicUrl: null, pid: null });
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

const day = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');

export async function main(argv) {
  const { flags, args } = parseArgs(argv);
  const [command, ...rest] = args;
  if (!command || flags.help || command === 'help') return console.log(HELP);
  if (command === '--version' || command === 'version') return console.log(VERSION);
  if (command === 'start') return start(flags);
  if (command === 'mcp') return runMcpServer();

  const store = createStore(resolveReviewDir({ dir: flags.dir }));
  switch (command) {
    case 'watch':
      console.error(`Watching for review comments under ${process.cwd()} (Ctrl+C to stop)…`);
      watch({ dirs: flags.dir ? [store.root] : undefined });
      return;
    case 'list': {
      const comments = store.comments({ status: flags.all ? 'all' : 'open' });
      if (!comments.length) return console.log(flags.all ? 'No comments yet.' : 'No open comments.');
      for (const c of comments) console.log(`${formatLogLine(c)}  [${c.status}]`);
      return;
    }
    case 'show': {
      const c = store.comments().find((x) => x.id === Number(rest[0]));
      if (!c) return fail(`No comment #${rest[0]}.`);
      return console.log(JSON.stringify(c, null, 2));
    }
    case 'reply': {
      const [id, ...words] = rest;
      const text = words.join(' ').trim();
      if (!/^\d+$/.test(id ?? '') || !text) return fail('usage: claude-review reply <id> <text>');
      if (!store.getComment(id)) return fail(`No comment #${id}.`);
      if (store.cancelled(id)) return fail(`Comment #${id} was cancelled by the reviewer: leave it alone, no reply.`);
      const r = store.addReply(id, text);
      return console.log(`Reply #${r.n} sent to comment #${id}.`);
    }
    case 'note': {
      const text = rest.join(' ').trim();
      if (!text) return fail('usage: claude-review note <text>');
      store.addNote(text);
      return console.log('Added to the change log.');
    }
    case 'board': {
      const [action, minutes] = rest;
      if (action === 'share') {
        const { path, expiresAt } = shareBoard(store, { minutes: Number(minutes) || 15 });
        const { publicUrl, proxy } = store.readServerInfo() ?? {};
        return console.log(JSON.stringify({ base: `${publicUrl ?? proxy ?? ''}${path}`, expiresAt }));
      }
      if (action === 'unshare') {
        unshareBoard(store);
        return console.log('Share link closed.');
      }
      return fail('usage: claude-review board share [minutes] | board unshare');
    }
    case 'password': {
      const [value] = rest;
      if (!value) {
        const { password } = store.gate();
        return console.log(password || 'No password yet: `claude-review start` creates one.');
      }
      const next = value === 'new' ? generatePassword() : value;
      if (next.length < 8) return fail('Use at least 8 characters.');
      setPassword(store, next);
      return console.log(`Password set: ${next}\n(everyone signed in is signed out)`);
    }
    case 'devices': {
      const [action, n] = rest;
      const list = store.devices();
      if (action === 'remove') {
        const device = list.find((d) => d.n === Number(n));
        if (!device) return fail(`No device #${n}. See: claude-review devices`);
        store.saveDevices(list.filter((d) => d !== device));
        return console.log(`Device #${device.n} (${device.label}) signed out; its spot is free.`);
      }
      if (action) return fail('usage: claude-review devices [remove <n>]');
      if (!list.length) return console.log('No device signed in yet (this computer never needs to).');
      for (const d of list) console.log(`#${d.n}  ${d.label.padEnd(20)}  first ${day(d.firstSeen)}  ·  last ${day(d.lastSeen)}`);
      return;
    }
    case 'unlock': {
      const locked = Object.values(store.lockouts()).filter((times) => times.some((t) => Date.now() - t < LOCKOUT_MS)).length;
      store.clearLockouts();
      return console.log(locked ? `Unlocked ${locked} address${locked > 1 ? 'es' : ''}.` : 'No address was locked out.');
    }
    case 'status': {
      const info = store.readServerInfo() ?? {};
      const running = alive(info.pid);
      console.log(`Review directory  ${store.root}${existsSync(store.root) ? '' : ' (not created yet)'}`);
      console.log(`Proxy             ${running && info.proxy ? `${info.proxy} → ${info.target}` : 'not running (claude-review start)'}`);
      if (running && info.lan) console.log(`Local network     ${info.lan}`);
      if (running && info.publicUrl) console.log(`Public link       ${info.publicUrl}`);
      console.log(`Password          ${store.gate().password ? 'set' : 'not set'}`);
      console.log(`Devices           ${store.devices().length} signed in`);
      console.log(`Comments          ${store.ids().length} total, ${store.comments({ status: 'open' }).length} open`);
      return;
    }
    default:
      return fail(`Unknown command “${command}”.\n\n${HELP}`);
  }
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}
