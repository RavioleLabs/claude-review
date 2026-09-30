// Programmatic API — most people only need the `claude-review` command.
export { createStore, formatLogLine, normalizeRoute } from './store.js';
export { startProxy, injectOverlay } from './proxy.js';
export { createReviewRoutes } from './routes.js';
export { createGate, generatePassword, setPassword } from './gate.js';
export { resolveReviewDir, findReviewDirs } from './discover.js';
export { overlayBundle } from './bundle.js';
export { watch } from './watch.js';
