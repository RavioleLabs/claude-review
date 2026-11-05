// MCP server (stdio, JSON-RPC 2.0, newline-delimited), with no dependencies, so the Claude Code plugin works as soon as
// it is installed. Gives Claude the review comments (with their screenshot as an image), lets it reply and log changes.
//   node src/mcp.js            (or: claude-review mcp)
// Review directory: $CLAUDE_REVIEW_DIR, else discovered from $CLAUDE_REVIEW_PROJECT or the working directory.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { resolveReviewDir } from './discover.js';
import { createStore } from './store.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const INSTRUCTIONS = `Live design review. People look at the running app through the claude-review proxy, tap a spot, type a comment and
send it. For each open comment: call get_comment (read it and look at the screenshot: the pink ring is where they
tapped, the dashed outline the element), change the code (the page updates live), then call reply with one short sentence
in the reviewer's language saying what changed. Use add_note for changes made without a comment. wait_for_comment blocks
until the next comment arrives. A reviewer can cancel an open comment (status cancelled, a CANCELLED line in inbox.log):
leave it alone, and undo what you already changed for it if it isn't finished.`;

const TOOLS = [
  {
    name: 'list_comments',
    title: 'List review comments',
    description: 'Comments left on the running app, oldest first. "open" = not answered yet.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'done', 'cancelled', 'all'], default: 'open' },
        route: { type: 'string', description: 'Only comments made on this page path, e.g. /settings' },
        limit: { type: 'integer', minimum: 1, maximum: 500, default: 50 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_comment',
    title: 'Read a comment',
    description: 'One comment in full: text, page, tapped element (tag, text, CSS path), UI components, viewport, replies, and the screenshot of what the reviewer saw.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', minimum: 1 } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'reply',
    title: 'Reply to a comment',
    description: "Shown to the reviewer as a toast on their screen within a few seconds; marks the comment done (its marker turns green). One short sentence, in the reviewer's language.",
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer', minimum: 1 }, text: { type: 'string', minLength: 1, maxLength: 1000 } },
      required: ['id', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_note',
    title: 'Add to the change log',
    description: 'Adds an entry to the change log reviewers see at /__review/journal, for changes made without a comment.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['text'], additionalProperties: false },
  },
  {
    name: 'wait_for_comment',
    title: 'Wait for the next comment',
    description: 'Blocks until a comment newer than `after` arrives (default: the latest existing one), then returns it like get_comment. Returns a short message on timeout.',
    inputSchema: {
      type: 'object',
      properties: { after: { type: 'integer', minimum: 0 }, timeout_seconds: { type: 'integer', minimum: 5, maximum: 3600, default: 300 } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'review_status',
    title: 'Review status',
    description: 'Where the review runs: review directory, proxy and public URLs, whether a password is set, how many comments are open.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
];

const store = () => createStore(resolveReviewDir());
const text = (t) => ({ type: 'text', text: t });
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** The latest run of the publish button, if any: .review/publish/<n>.json. */
function publishLine(s) {
  if (!existsSync(s.paths.publish)) return '';
  const last = readdirSync(s.paths.publish)
    .map((f) => /^(\d+)\.json$/.exec(f)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b)
    .at(-1);
  if (last === undefined) return '';
  try {
    const run = JSON.parse(readFileSync(join(s.paths.publish, `${last}.json`), 'utf8'));
    return `Last publish: #${run.id} ${run.status}${run.line ? `: ${run.line}` : ''} (log: ${join(s.paths.publish, `${run.id}.log`)})`;
  } catch {
    return '';
  }
}

function summary(c) {
  const label = c.target?.label ?? c.target?.text;
  const where = c.target ? ` on ${c.target.tag}${label ? ` “${String(label).slice(0, 50)}”` : ''}` : '';
  return `#${c.id} [${c.status}]${c.author ? ` ${c.author}` : ''} ${c.route ?? '/'}${where}: “${String(c.comment).replace(/\s+/g, ' ').slice(0, 160)}”`;
}

function details(s, id) {
  const c = s.comments().find((x) => x.id === Number(id));
  if (!c) return { content: [text(`No comment #${id} in ${s.root}.`)], isError: true };
  const t = c.target ?? {};
  const v = c.viewport ?? {};
  const lines = [
    `Comment #${c.id} (${c.status})`,
    c.status === 'cancelled' ? `Cancelled by ${c.cancelled?.by || 'the reviewer'}${c.cancelled?.at ? ` at ${fmtTime(c.cancelled.at)}` : ''}: leave it alone (no change, no reply).` : '',
    `From: ${c.author || 'anonymous'} · ${fmtTime(c.receivedAt)} · page ${c.route ?? '/'}${c.title ? ` (“${c.title}”)` : ''}`,
    `Comment: ${c.comment}`,
    c.screen || c.dialog ? `View: ${[c.screen ? `screen “${c.screen}”` : '', c.dialog ? `dialog “${c.dialog}” open` : ''].filter(Boolean).join(', ')}` : '',
    c.target ? `Element: <${t.tag}>${t.label ? ` aria-label “${t.label}”` : ''}${t.testId ? ` data-testid “${t.testId}”` : ''}${t.text ? ` text “${t.text}”` : ''}` : 'Element: (none: the page itself)',
    t.path ? `CSS path: ${t.path}` : '',
    t.classes ? `Classes: ${t.classes}` : '',
    c.components?.length ? `Components (nearest first): ${c.components.join(' ‹ ')}` : '',
    `Viewport: ${v.width ?? '?'}×${v.height ?? '?'} @${v.dpr ?? 1}x${v.touch ? ', touch' : ''}, ${c.colorScheme ?? 'light'} scheme${c.reducedMotion ? ', reduced motion' : ''}${c.theme ? `, app theme “${c.theme}”` : ''}; tapped at (${c.click?.x}, ${c.click?.y}), page scrolled to (${c.scroll?.x ?? 0}, ${c.scroll?.y ?? 0})`,
    c.replies.length ? `Replies:\n${c.replies.map((r) => `  - ${fmtTime(r.at)} ${r.text}`).join('\n')}` : 'Replies: none yet',
    `Files: ${relative(process.cwd(), s.snapshotPath(c.id))} (DOM snapshot)${existsSync(s.screenshotPath(c.id)) ? `, ${relative(process.cwd(), s.screenshotPath(c.id))}` : ''}`,
  ].filter(Boolean);
  const content = [text(lines.join('\n'))];
  if (existsSync(s.screenshotPath(c.id))) content.push({ type: 'image', data: readFileSync(s.screenshotPath(c.id)).toString('base64'), mimeType: 'image/png' });
  else content.push(text('(No screenshot: the proxy needs Playwright: npm i -D playwright && npx playwright install chromium.)'));
  return { content };
}

const waits = new Map(); // request id → cancel()

function waitForComment(requestId, { after, timeout_seconds: timeout = 300 }) {
  return new Promise((resolveWait) => {
    const s = store();
    const since = after ?? s.ids().at(-1) ?? 0;
    const deadline = Date.now() + Math.min(Math.max(timeout, 5), 3600) * 1000;
    let found = null;
    let foundAt = 0;
    const timer = setInterval(() => {
      const current = store();
      if (!found) {
        const next = current.ids().find((id) => id > since);
        if (next) {
          found = next;
          foundAt = Date.now();
        }
      }
      // Give the screenshot a few seconds to render before answering.
      if (found && (existsSync(current.screenshotPath(found)) || Date.now() - foundAt > 15_000)) {
        clearInterval(timer);
        waits.delete(requestId);
        resolveWait(details(current, found));
      } else if (!found && Date.now() > deadline) {
        clearInterval(timer);
        waits.delete(requestId);
        resolveWait({ content: [text(`No new comment after #${since} in ${timeout} s. Call wait_for_comment again to keep listening.`)] });
      }
    }, 1000);
    waits.set(requestId, () => {
      clearInterval(timer);
      resolveWait(null);
    });
  });
}

async function callTool(name, args, requestId) {
  const s = store();
  switch (name) {
    case 'list_comments': {
      const all = s.comments({ status: args.status ?? 'open', ...(args.route ? { route: args.route } : {}) });
      const shown = all.slice(-(args.limit ?? 50));
      if (!shown.length) {
        const hint = existsSync(s.root) ? '' : ` No review directory yet at ${s.root}. Start the proxy with \`npx claude-review start\` in the project.`;
        return { content: [text(`No ${args.status ?? 'open'} comments.${hint}`)] };
      }
      return { content: [text(shown.map(summary).join('\n'))] };
    }
    case 'get_comment':
      return details(s, args.id);
    case 'reply': {
      if (!s.getComment(args.id)) return { content: [text(`No comment #${args.id}.`)], isError: true };
      if (s.cancelled(args.id)) return { content: [text(`Comment #${args.id} was cancelled by the reviewer: leave it alone (no change, no reply).`)], isError: true };
      const r = s.addReply(args.id, String(args.text).trim());
      return { content: [text(`Reply #${r.n} sent to comment #${args.id}; the reviewer sees it within a few seconds.`)] };
    }
    case 'add_note':
      s.addNote(String(args.text).trim());
      return { content: [text('Added to the change log (/__review/journal).')] };
    case 'wait_for_comment':
      return waitForComment(requestId, args);
    case 'review_status': {
      const saved = s.readServerInfo() ?? {};
      const running = (() => {
        try {
          return Boolean(saved.pid) && process.kill(saved.pid, 0);
        } catch {
          return false;
        }
      })();
      const info = running ? saved : { target: saved.target };
      const open = s.comments({ status: 'open' }).length;
      const lines = [
        `Review directory: ${s.root}${existsSync(s.root) ? '' : ' (not created yet)'}`,
        `Proxy: ${info.proxy ?? 'not running (npx claude-review start)'}${info.target ? ` → dev server ${info.target}` : ''}`,
        info.lan ? `Local network: ${info.lan}` : '',
        info.publicUrl ? `Public link: ${info.publicUrl}` : 'Public link: none (npx claude-review start --public)',
        `Password: ${s.gate().password ? 'set (in .review/gate.env)' : 'not set'}`,
        `Devices signed in: ${s.devices().length}`,
        `Comments: ${s.ids().length} total, ${open} open`,
        publishLine(s),
      ].filter(Boolean);
      return { content: [text(lines.join('\n'))] };
    }
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const result = (id, value) => send({ jsonrpc: '2.0', id, result: value });
const failure = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  if (Array.isArray(msg)) return msg.forEach((m) => void handle(m));
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return; // responses: we never send requests
  const { id, method, params = {} } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    switch (method) {
      case 'initialize':
        return result(id, {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'claude-review', title: 'Claude Review', version: VERSION },
          instructions: INSTRUCTIONS,
        });
      case 'ping':
        return result(id, {});
      case 'tools/list':
        return result(id, { tools: TOOLS });
      case 'tools/call': {
        const value = await callTool(params.name, params.arguments ?? {}, id);
        if (value) result(id, value); // null = cancelled, no answer expected
        return;
      }
      case 'notifications/cancelled':
        waits.get(params.requestId)?.();
        return;
      default:
        if (method.startsWith('notifications/')) return;
        if (isRequest) failure(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    if (!isRequest) return;
    if (err.code === -32602) return failure(id, -32602, err.message);
    result(id, { content: [text(`Error: ${err instanceof Error ? err.message : String(err)}`)], isError: true });
  }
}

export function runMcpServer() {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        continue;
      }
      void handle(msg);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
