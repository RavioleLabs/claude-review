// Settings of a review, in .review/config.json (git-ignored with the rest of .review/), so `claude-review start` needs
// no options in a project that has one. Command-line options win over the file. Secrets stay in their own files:
// the password in gate.env, the tunnel token in tunnel.env.
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_ATTEMPTS, DEFAULT_DEVICES } from './gate.js';

const TYPES = {
  target: 'string',
  port: 'number',
  listen: 'number',
  lang: 'string',
  phone: 'boolean',
  public: 'boolean',
  local: 'boolean',
  screenshots: 'boolean',
  reload: 'boolean',
  attempts: 'number',
  devices: 'number',
  publish: 'object|string',
  board: 'object|string',
};

/** The parsed config file, `{}` when there is none. Throws a readable error for a broken one. */
export function readConfig(store) {
  const file = store.paths.config;
  if (!existsSync(file)) return {};
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file}: ${err.message}`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`${file}: expected an object`);
  for (const [key, value] of Object.entries(config)) {
    if (!(key in TYPES)) throw new Error(`${file}: unknown setting “${key}” (known: ${Object.keys(TYPES).join(', ')})`);
    if (!TYPES[key].split('|').includes(typeof value) || value === null) throw new Error(`${file}: “${key}” should be a ${TYPES[key].replace('|', ' or ')}`);
  }
  if (typeof config.publish === 'object' && typeof config.publish.command !== 'string') throw new Error(`${file}: “publish” needs a “command”`);
  if (typeof config.board === 'object' && typeof config.board.command !== 'string') throw new Error(`${file}: “board” needs a “command”`);
  return config;
}

/** Options of `start`, from its flags first, then the config file, then the defaults. */
export function startOptions(flags, config) {
  const first = (...values) => values.find((v) => v !== undefined && v !== null);
  const url = (port) => (port ? `http://localhost:${port}` : undefined);
  const publish = typeof config.publish === 'string' ? { command: config.publish } : config.publish;
  const command = first(typeof flags.publish === 'string' ? flags.publish : undefined, publish?.command);
  const board = typeof config.board === 'string' ? { command: config.board } : config.board;
  return {
    target: first(flags.target, url(flags.port), config.target, url(config.port)) ?? null,
    listen: Number(first(flags.listen, config.listen, 5180)),
    lang: first(flags.lang, config.lang, 'auto'),
    phone: Boolean(first(flags.phone, config.phone)),
    public: Boolean(first(flags.public, config.public)),
    local: Boolean(first(flags.local, config.local)),
    screenshots: flags['no-screenshots'] ? false : first(config.screenshots, true),
    reload: flags['no-reload'] ? false : Boolean(first(flags.reload, config.reload)),
    attempts: Number(first(flags.attempts, config.attempts, DEFAULT_ATTEMPTS)),
    devices: Number(first(flags.devices, config.devices, DEFAULT_DEVICES)),
    publish: command ? { command, label: publish?.label ?? null } : null,
    board: board?.command ? { command: board.command, watch: board.watch ?? true } : null,
  };
}
