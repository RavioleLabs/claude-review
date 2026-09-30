// npm run demo [-- --public] — the demo café app on Vite, with claude-review in front of it.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';

const root = fileURLToPath(new URL('..', import.meta.url));

const isFree = (port) =>
  new Promise((done) => {
    const probe = net.createServer();
    probe.once('error', () => done(false));
    probe.listen(port, () => probe.close(() => done(true)));
  });

let port = 5199;
while (!(await isFree(port))) port++;

const vite = spawn(process.execPath, [`${root}node_modules/vite/bin/vite.js`, 'demo', '--port', String(port), '--strictPort', '--logLevel', 'warn'], {
  cwd: root,
  stdio: 'inherit',
});
process.on('exit', () => vite.kill());

// Wait for Vite, then start the review in front of it.
for (let i = 0; i < 100; i++) {
  const up = await fetch(`http://localhost:${port}/`).then((r) => r.ok, () => false);
  if (up) break;
  await new Promise((r) => setTimeout(r, 100));
}
await main(['start', '--port', String(port), '--dir', `${root}demo/.review`, ...process.argv.slice(2)]);
