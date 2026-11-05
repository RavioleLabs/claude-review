// Public link through Cloudflare: a free quick tunnel (random *.trycloudflare.com address, no account), or your own
// named tunnel when .review/tunnel.env holds TUNNEL_TOKEN (and TUNNEL_HOST, the hostname you routed to this proxy).
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const LOG_BYTES = 1024 * 1024;

/** cloudflared's messages go to .review/tunnel.log (rotated at 1 MB): reconnections stay readable after an incident. */
function keep(store, text) {
  try {
    mkdirSync(store.root, { recursive: true });
    const file = join(store.root, 'tunnel.log');
    try {
      if (statSync(file).size > LOG_BYTES) renameSync(file, `${file}.1`);
    } catch {
      // no log yet
    }
    appendFileSync(file, text);
  } catch {
    // a log must never stop the tunnel
  }
}

export const INSTALL_HINT = 'cloudflared is not installed. macOS: brew install cloudflared · others: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';

/**
 * Starts cloudflared. Calls onUrl(url) once the public address is known, onExit(message) if it stops.
 * The token travels in the environment, never on the command line.
 */
export function startTunnel({ store, port, onUrl, onExit }) {
  const { token, host } = store.tunnel();
  // --url also for a named tunnel: one created with `cloudflared tunnel create` has no ingress rules of its own (a tunnel
  // configured in the Cloudflare dashboard keeps its own).
  const args = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`, ...(token ? ['run'] : [])];
  const env = token ? { ...process.env, TUNNEL_TOKEN: token } : { ...process.env };
  const child = spawn('cloudflared', args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let announced = false;
  let tail = '';
  const scan = (chunk) => {
    const text = String(chunk);
    keep(store, text);
    tail = (tail + text).slice(-2000);
    if (announced) return;
    const quick = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(text);
    if (!token && quick) {
      announced = true;
      onUrl?.(quick[0]);
    } else if (token && /Registered tunnel connection/.test(text)) {
      announced = true;
      onUrl?.(host ? `https://${host}` : '(your named tunnel hostname)');
    }
  };
  child.stdout.on('data', scan);
  child.stderr.on('data', scan);
  child.on('error', (err) => onExit?.(err.code === 'ENOENT' ? INSTALL_HINT : err.message));
  child.on('exit', (code, signal) => {
    if (signal === 'SIGTERM' || signal === 'SIGINT') return;
    onExit?.(`cloudflared stopped (${code ?? signal}): ${tail.trim().split('\n').pop() ?? ''}`);
  });
  return child;
}
