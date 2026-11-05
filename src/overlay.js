/* claude-review overlay: runs in the reviewed page (injected by the proxy, served at /__review/overlay.js).
 *
 * 💬 tab → tap a spot → type → Send. The proxy receives the comment, the page route, the tapped point, the element,
 * the UI components around it and an exact copy of the DOM, which it renders to a screenshot. Claude's replies show
 * up as toasts; earlier comments are drawn as numbered markers (amber = open, green = done), hidden with ◉.
 *
 * With `reload` on, the page reloads itself (keeping its scroll position) once Claude's change is served. With a publish
 * command set up, a 🚀 tab starts it, shows its last line while it runs, and stops it.
 *
 * src/bundle.js prepends `const CONFIG = { endpoint, lang, frameName, reload, generation, publish }` and src/i18n.js.
 */
/* global CONFIG, t */

(() => {
  if (window.__claudeReview) return;
  window.__claudeReview = true;

  const ENDPOINT = CONFIG.endpoint;
  const lang = CONFIG.lang && CONFIG.lang !== 'auto' ? CONFIG.lang : (navigator.language || document.documentElement.lang || 'en').slice(0, 2).toLowerCase();
  const L = t(lang);
  const KEYS = { reply: 'claude-review:last-reply', author: 'claude-review:author', pins: 'claude-review:pins' };
  const saved = {
    get: (k) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(k, v);
      } catch {
        /* private mode */
      }
    },
  };

  const CSS = `
[data-cr-ui] { box-sizing: border-box; font: 14px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: normal; text-transform: none; }
[data-cr-ui] { --cr-bg: #fff; --cr-ink: #17191c; --cr-muted: #6a6f76; --cr-line: #d7d7d2; --cr-soft: #f3f3f0; --cr-accent: #2458d3; --cr-accent-ink: #fff; }
[data-cr-tools-stowed] [data-cr-ui]:not(.cr-restore) { display: none !important; }
.cr-restore { position: static; display: block; width: 100%; min-height: 44px; margin: 0; padding: 10px 16px; border: 1px solid var(--cr-line); border-radius: 0; background: var(--cr-bg); color: var(--cr-ink); cursor: pointer; }
.cr-restore[hidden] { display: none !important; }
.cr-box[hidden], .cr-spot[hidden] { display: none !important; }
@media (prefers-color-scheme: dark) { [data-cr-ui] { --cr-bg: #1d2024; --cr-ink: #eceae6; --cr-muted: #9aa0a6; --cr-line: #353a40; --cr-soft: #25292e; --cr-accent: #8fb3ff; --cr-accent-ink: #0d1422; } }
.cr-tab { position: fixed; right: 0; z-index: 2147483600; width: 34px; border: 1px solid var(--cr-line); border-right: 0; background: var(--cr-bg);
  color: var(--cr-ink); box-shadow: 0 6px 20px rgb(0 0 0 / 0.18); cursor: pointer; padding: 0; opacity: 0.85; }
.cr-fab { top: 42%; height: 48px; border-radius: 10px 0 0 10px; font-size: 18px; }
.cr-fab[aria-pressed='true'] { background: var(--cr-accent); color: var(--cr-accent-ink); opacity: 1; }
.cr-eye { top: calc(42% + 54px); height: 38px; border-radius: 10px 0 0 10px; font-size: 14px; }
.cr-eye[aria-pressed='false'] { opacity: 0.45; }
.cr-pub { top: calc(42% + 98px); height: 38px; border-radius: 10px 0 0 10px; font-size: 15px; }
.cr-pub.running { background: #d97706; opacity: 1; animation: cr-pulse 1.4s ease-in-out infinite; }
.cr-board { top: calc(42% + 98px); height: 38px; border-radius: 10px 0 0 10px; font-size: 16px; display: grid; place-items: center; text-decoration: none; }
.cr-board.after-pub { top: calc(42% + 142px); }
.cr-stow { z-index: 2147483620; width: auto; min-width: 76px; height: 44px; padding: 0 10px; border-radius: 10px 0 0 10px; }
@keyframes cr-pulse { 50% { opacity: 0.55; } }
.cr-layer { position: fixed; inset: 0; z-index: 2147483590; cursor: crosshair; background: rgb(36 88 211 / 0.05); }
.cr-hint { position: fixed; top: calc(12px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%); padding: 8px 14px; border-radius: 999px;
  background: var(--cr-ink); color: var(--cr-bg); white-space: nowrap; }
.cr-spot { position: fixed; z-index: 2147483593; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; border: 3px solid #ff0078;
  background: rgb(255 0 120 / 0.3); box-shadow: 0 0 0 3px #fff; pointer-events: none; }
.cr-box { position: fixed; z-index: 2147483594; width: 290px; padding: 12px; border-radius: 14px; display: grid; gap: 8px; background: var(--cr-bg); color: var(--cr-ink);
  border: 1px solid var(--cr-line); box-shadow: 0 12px 36px rgb(0 0 0 / 0.3); }
.cr-box strong { font-size: 13px; }
.cr-target { font-size: 12px; color: var(--cr-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cr-box input, .cr-box textarea { width: 100%; padding: 7px 10px; border-radius: 10px; border: 1px solid var(--cr-line); background: var(--cr-soft); color: inherit; font: inherit; }
.cr-box input { font-size: 13px; min-height: 34px; }
.cr-box textarea { min-height: 76px; resize: vertical; }
.cr-row { display: flex; gap: 8px; justify-content: flex-end; }
.cr-row button, .cr-card button { min-height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--cr-line); background: var(--cr-bg); color: inherit;
  font: inherit; font-weight: 600; cursor: pointer; }
.cr-row button.cr-send { background: var(--cr-accent); color: var(--cr-accent-ink); border-color: transparent; }
.cr-row button:disabled { opacity: 0.6; }
.cr-toast { position: fixed; left: 50%; bottom: calc(96px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); z-index: 2147483610;
  max-width: min(92vw, 420px); padding: 10px 14px; border-radius: 12px; background: var(--cr-ink); color: var(--cr-bg); box-shadow: 0 8px 24px rgb(0 0 0 / 0.3); }
.cr-pins { position: fixed; inset: 0; z-index: 2147483580; pointer-events: none; }
.cr-pins[hidden] { display: none; }
.cr-mark { position: absolute; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; border: 2px solid #fff; padding: 0; cursor: pointer;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.35); font: 700 12px/22px system-ui, sans-serif; text-align: center; color: #fff; pointer-events: auto; }
.cr-mark.open { background: #d97706; }
.cr-mark.done { background: #15803d; }
.cr-card { position: fixed; left: 50%; bottom: calc(24px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); z-index: 2147483605;
  width: min(92vw, 360px); padding: 12px 14px; border-radius: 14px; display: grid; gap: 6px; background: var(--cr-bg); color: var(--cr-ink);
  border: 1px solid var(--cr-line); box-shadow: 0 12px 36px rgb(0 0 0 / 0.3); }
.cr-card .cr-k { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--cr-muted); }
.cr-card .cr-k b { padding: 1px 6px; border-radius: 4px; color: #fff; }
.cr-card .cr-k b.open, .cr-card .cr-k b.running { background: #d97706; } .cr-card .cr-k b.done { background: #15803d; }
.cr-card .cr-k b.failed { background: #c2410c; } .cr-card .cr-k b.cancelled, .cr-card .cr-k b.interrupted { background: #6a6f76; }
.cr-card .cr-line { font: 13px/1.4 ui-monospace, "SF Mono", Menlo, monospace; overflow-wrap: anywhere; }
.cr-card .cr-reply { color: var(--cr-muted); border-top: 1px dashed var(--cr-line); padding-top: 6px; }
.cr-card button { justify-self: end; min-height: 32px; }
.cr-card .cr-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
.cr-card .cr-shots { display: flex; gap: 8px; }
.cr-card .cr-shot { display: grid; gap: 3px; width: 96px; color: var(--cr-muted); font-size: 11px; font-weight: 600; text-decoration: none; }
.cr-card .cr-shot img { display: block; width: 100%; max-height: 150px; object-fit: cover; object-position: top; border-radius: 8px; border: 1px solid var(--cr-line); }
.cr-card button.cr-withdraw { color: #c2410c; border-color: currentColor; }
@media (prefers-color-scheme: dark) { .cr-card button.cr-withdraw { color: #fb923c; } }
`;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.setAttribute('data-cr-ui', '');
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const unique = (selector) => {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  };

  /**
   * A CSS path that finds this element and no other: id and two classes per level, `:nth-of-type` among siblings of
   * the same tag (cards, list items and table rows look alike), from the nearest ancestor with a unique id, or five
   * levels, or more while it is still ambiguous. Markers are drawn on the element this path finds.
   */
  function pathOf(target) {
    const parts = [];
    for (let node = target; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const classes = [...node.classList].filter((c) => !c.startsWith('cr-') && /^[a-zA-Z_-][\w-]*$/.test(c)).slice(0, 2);
      const id = node.id && /^[a-zA-Z][\w-]*$/.test(node.id) ? `#${node.id}` : '';
      let part = `${node.tagName.toLowerCase()}${id}${classes.length ? `.${classes.join('.')}` : ''}`;
      const alike = node.parentElement ? [...node.parentElement.children].filter((c) => c.tagName === node.tagName) : [];
      if (!id && alike.length > 1) part += `:nth-of-type(${alike.indexOf(node) + 1})`;
      parts.unshift(part);
      const path = parts.join(' > ');
      if ((id || parts.length >= 5) && unique(path)) return path;
    }
    return `body > ${parts.join(' > ')}`;
  }

  function describe(target) {
    if (!target) return null;
    const r = target.getBoundingClientRect();
    const text = (target.innerText || target.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    const info = { tag: target.tagName.toLowerCase(), path: pathOf(target), rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } };
    if (target.id) info.id = target.id;
    if (typeof target.className === 'string' && target.className) info.classes = target.className;
    for (const [attr, key] of [['role', 'role'], ['aria-label', 'label'], ['data-testid', 'testId'], ['alt', 'alt'], ['href', 'href']]) {
      const v = target.getAttribute(attr);
      if (v) info[key] = v;
    }
    if (text) info.text = text;
    return info;
  }

  /**
   * Where we are beyond the URL: the screen the app declares with `data-review-screen` (wizard steps, tabs, states
   * sharing one route) and the dialog open on top (sheet, modal). A comment's marker only shows in the same view.
   */
  const visible = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  function currentView() {
    const ours = (n) => n.closest('[data-cr-ui]');
    const screens = [...document.querySelectorAll('[data-review-screen]')].filter((n) => !ours(n) && visible(n));
    const screen = screens.at(-1)?.getAttribute('data-review-screen') || null;
    const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')].filter((n) => !ours(n) && visible(n));
    const top = dialogs.at(-1);
    let dialog = null;
    if (top) {
      const labelledBy = top.getAttribute('aria-labelledby');
      dialog = top.getAttribute('aria-label') || (labelledBy && document.getElementById(labelledBy)?.textContent?.trim()) || top.querySelector('h1, h2, h3')?.textContent?.trim() || 'dialog';
    }
    return { screen, dialog };
  }
  const sameView = (a, b) => (a.screen ?? null) === (b.screen ?? null) && (a.dialog ?? null) === (b.dialog ?? null);

  /** Framework internals that say nothing about where the code lives. */
  const INTERNAL = new Set(['Route', 'Routes', 'RouteId', 'IsDataRoute', 'RenderedRoute', 'Location', 'Router', 'BrowserRouter', 'Navigation', 'StrictMode',
    'Provider', 'Suspense', 'Fragment', 'Outlet', 'RouterView', 'RouterLink', 'Transition', 'KeepAlive', 'Teleport', 'BaseTransition', 'App']);

  /** UI components around the element, nearest first: React (development builds) and Vue 3. */
  function componentsOf(target) {
    const names = [];
    const push = (name) => {
      if (name && /^[A-Z]/.test(name) && !INTERNAL.has(name) && names[names.length - 1] !== name) names.push(name);
    };
    if (!target) return names;
    const fiberKey = Object.keys(target).find((k) => k.startsWith('__reactFiber$'));
    if (fiberKey) {
      for (let f = target[fiberKey]; f && names.length < 6; f = f.return) {
        const ty = f.type;
        if (ty && (typeof ty === 'function' || typeof ty === 'object')) push(ty.displayName || ty.name || ty.render?.name || ty.type?.name);
      }
    }
    let node = target;
    while (node && !node.__vueParentComponent) node = node.parentElement;
    for (let inst = node?.__vueParentComponent; inst && names.length < 6; inst = inst.parent) push(inst.type?.name || inst.type?.__name);
    return names;
  }

  /** An exact copy of the page as displayed: field values, scroll positions, the targeted element, without scripts. */
  function snapshot(target) {
    const live = document.documentElement;
    const clone = live.cloneNode(true);
    const liveAll = live.querySelectorAll('*');
    const cloneAll = clone.querySelectorAll('*');
    liveAll.forEach((node, i) => {
      const copy = cloneAll[i];
      if (!copy) return;
      if (node instanceof HTMLInputElement) {
        if (node.type === 'checkbox' || node.type === 'radio') {
          if (node.checked) copy.setAttribute('checked', '');
          else copy.removeAttribute('checked');
        } else copy.setAttribute('value', node.value);
      } else if (node instanceof HTMLTextAreaElement) copy.textContent = node.value;
      else if (node instanceof HTMLSelectElement) {
        copy.querySelectorAll('option').forEach((o, j) => {
          if (node.options[j]?.selected) o.setAttribute('selected', '');
          else o.removeAttribute('selected');
        });
      }
      if (node.scrollTop || node.scrollLeft) copy.setAttribute('data-cr-scroll', `${node.scrollLeft},${node.scrollTop}`);
      if (node === target) copy.setAttribute('data-cr-target', '');
    });
    clone.querySelectorAll('script, [data-cr-ui]').forEach((n) => n.remove());
    // Relative URLs must resolve as on the original page, not under /__review/.
    const head = clone.querySelector('head');
    if (head) {
      const base = document.createElement('base');
      base.setAttribute('href', location.pathname + location.search);
      head.prepend(base);
    }
    return `<!doctype html>\n${clone.outerHTML}`;
  }

  /** Inside the desktop phone frame: tell the frame our route, theme and background colour. */
  function announceToFrame() {
    if (window.name !== CONFIG.frameName || window.parent === window) return;
    let sent = '';
    const announce = () => {
      const root = getComputedStyle(document.documentElement);
      const body = getComputedStyle(document.body);
      const bg = root.backgroundColor === 'rgba(0, 0, 0, 0)' ? body.backgroundColor : root.backgroundColor;
      const dark = String(root.colorScheme || '').includes('dark') || /^rgb\((\d+), (\d+), (\d+)/.test(bg) && bg.match(/\d+/g).slice(0, 3).reduce((s, v) => s + Number(v), 0) < 200;
      const msg = { type: CONFIG.frameName, route: location.pathname + location.search + location.hash, dark, bg };
      const key = JSON.stringify(msg);
      if (key === sent) return;
      sent = key;
      window.parent.postMessage(msg, location.origin);
    };
    announce();
    setInterval(announce, 400);
  }

  /**
   * Vite's HMR socket goes idle between edits and tunnels close idle sockets (≈100 s), which makes Vite reload the
   * page. When the page runs Vite, send a tiny message on its socket every 25 s.
   */
  async function keepViteAlive() {
    const script = [...document.querySelectorAll('script[type="module"][src]')].find((s) => /\/@vite\/client(\?|$)/.test(s.getAttribute('src')));
    if (!script) return;
    try {
      const { createHotContext } = await import(script.src);
      const hot = createHotContext('/__review/overlay.js');
      setInterval(() => hot.send('claude-review:ping', {}), 25_000);
    } catch {
      /* not a Vite page after all */
    }
  }

  const DRAFT_KEY = 'claude-review:draft';
  const TOOLS_KEY = 'claude-review:tools-stowed';
  function forgetDraft() {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* private mode */
    }
  }

  function install() {
    let toolsStowed = false;
    try { toolsStowed = sessionStorage.getItem(TOOLS_KEY) === '1'; } catch { /* private mode */ }
    document.documentElement.toggleAttribute('data-cr-tools-stowed', toolsStowed);
    const style = document.createElement('style');
    style.setAttribute('data-cr-ui', '');
    style.textContent = CSS;
    document.head.append(style);

    const fab = el('button', 'cr-tab cr-fab', '💬');
    fab.type = 'button';
    fab.setAttribute('aria-label', L.fab);
    fab.setAttribute('aria-pressed', 'false');
    const eye = el('button', 'cr-tab cr-eye', '◉');
    eye.type = 'button';
    eye.setAttribute('aria-label', L.pinsToggle);
    const layer = el('div', 'cr-layer');
    layer.hidden = true;
    layer.append(el('div', 'cr-hint', L.hint));
    const pinsLayer = el('div', 'cr-pins');
    const stow = el('button', 'cr-tab cr-stow', L.stow);
    stow.type = 'button';
    stow.setAttribute('aria-label', L.stowTools);
    stow.style.top = `calc(42% + ${98 + (CONFIG.publish ? 44 : 0) + (CONFIG.board ? 44 : 0)}px)`;
    const restore = el('button', 'cr-restore', L.restoreTools);
    restore.type = 'button';
    restore.hidden = !toolsStowed;
    document.body.prepend(restore);
    document.body.append(pinsLayer, fab, eye, layer, stow);

    let spot;
    let box;
    let composerHref;
    let card;
    let toastNode;
    let toastTimer;
    let toastRemaining = 0;
    let toastUntil = 0;
    let lastToolFocus;
    let reloadPending = false;
    let publishCard = null;
    const closePublishCard = () => {
      publishCard?.remove();
      publishCard = null;
    };

    // ── Reload after a change (dev servers without hot reload) ──
    const SCROLL_KEY = 'claude-review:scroll';
    const here = () => location.pathname + location.search;
    const reloadNow = () => {
      try {
        sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ href: here(), x: Math.round(window.scrollX), y: Math.round(window.scrollY) }));
      } catch {
        /* private mode: reload anyway */
      }
      location.reload();
    };
    try {
      const back = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? 'null');
      sessionStorage.removeItem(SCROLL_KEY);
      if (back?.href === here()) {
        const go = () => window.scrollTo(back.x, back.y);
        go();
        setTimeout(go, 150); // pages that render after load
        setTimeout(go, 600);
      }
    } catch {
      /* nothing saved */
    }

    const resumeToast = () => {
      if (!toastNode?.isConnected || toolsStowed) return;
      toastUntil = Date.now() + toastRemaining;
      toastTimer = setTimeout(() => toastNode?.remove(), toastRemaining);
    };
    const toast = (text, ms = 4000) => {
      toastNode?.remove();
      toastNode = el('div', 'cr-toast', text);
      toastNode.setAttribute('role', 'status');
      document.body.append(toastNode);
      clearTimeout(toastTimer);
      toastRemaining = ms;
      resumeToast();
    };

    const closeComposer = () => {
      spot?.remove();
      box?.remove();
      spot = undefined;
      box = undefined;
      composerHref = undefined;
      if (reloadPending) reloadNow();
    };

    const setMode = (on) => {
      layer.hidden = !on;
      fab.setAttribute('aria-pressed', String(on));
      if (!on && (!box || composerHref === here())) {
        forgetDraft();
        closeComposer();
      }
    };

    const syncComposerRoute = () => {
      if (!box) return;
      const sameRoute = composerHref === here();
      box.hidden = !sameRoute;
      spot.hidden = !sameRoute;
      layer.hidden = !sameRoute;
      fab.setAttribute('aria-pressed', String(sameRoute));
    };

    // This only changes visibility: closing comment mode would discard the draft.
    const setToolsStowed = (on) => {
      if (on === toolsStowed) return;
      if (on) {
        clearTimeout(toastTimer);
        if (toastNode?.isConnected) toastRemaining = Math.max(0, toastUntil - Date.now());
      }
      toolsStowed = on;
      try { sessionStorage.setItem(TOOLS_KEY, on ? '1' : '0'); } catch { /* private mode */ }
      document.documentElement.toggleAttribute('data-cr-tools-stowed', on);
      restore.hidden = !on;
      if (on) restore.focus({ preventScroll: true });
      else {
        if (!box) restoreDraft();
        syncComposerRoute();
        resumeToast();
        const textarea = box?.querySelector('textarea');
        const focus = lastToolFocus?.isConnected && visible(lastToolFocus) ? lastToolFocus : textarea && visible(textarea) ? textarea : fab;
        focus.focus({ preventScroll: true });
      }
    };
    document.addEventListener('focusin', (e) => {
      if (!toolsStowed && e.target !== stow && e.target !== restore && e.target.closest('[data-cr-ui]')) lastToolFocus = e.target;
    });
    stow.addEventListener('click', () => setToolsStowed(true));
    restore.addEventListener('click', () => setToolsStowed(false));

    fab.addEventListener('click', () => setMode(layer.hidden));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !toolsStowed && !layer.hidden) setMode(false);
    });

    // Comment being written: kept in the tab (sessionStorage), so a page reload (hot reload that falls back to a full
    // one, a restart of the dev server, a tunnel hiccup) never loses it.
    const draft = {
      save: (d) => {
        if (!d) return forgetDraft();
        try {
          sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
        } catch {
          /* private mode */
        }
      },
      read: () => {
        try {
          const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null');
          return d && typeof d.comment === 'string' && d.href === here() ? d : null;
        } catch {
          return null;
        }
      },
    };

    /** Opens the comment box at a point of the screen. `text` pre-fills it (restored draft, or a box moved elsewhere). */
    function openComposer(x, y, { text = '', restored = false } = {}) {
      closeComposer();
      composerHref = here();
      layer.style.pointerEvents = 'none';
      pinsLayer.style.visibility = 'hidden';
      const target = document.elementFromPoint(x, y);
      pinsLayer.style.visibility = '';
      layer.style.pointerEvents = '';
      const info = describe(target);

      spot = el('div', 'cr-spot');
      spot.style.left = `${x}px`;
      spot.style.top = `${y}px`;

      box = el('div', 'cr-box');
      box.style.left = `${Math.min(Math.max(8, x - 145), Math.max(8, window.innerWidth - 298))}px`;
      if (y < window.innerHeight / 2) box.style.top = `${y + 20}px`;
      else box.style.bottom = `${window.innerHeight - y + 20}px`;
      const label = info?.label || info?.text;
      const author = el('input');
      author.placeholder = L.author;
      author.autocomplete = 'off';
      author.value = saved.get(KEYS.author) ?? '';
      const textarea = el('textarea');
      textarea.placeholder = L.placeholder;
      textarea.rows = 3;
      textarea.value = text;
      const cancel = el('button', '', L.cancel);
      cancel.type = 'button';
      const send = el('button', 'cr-send', L.send);
      send.type = 'button';
      const row = el('div', 'cr-row');
      row.append(cancel, send);
      box.append(el('strong', '', restored ? `${L.forClaude} · ${L.draftBack}` : L.forClaude), el('div', 'cr-target', info ? `${info.tag}${label ? ` “${label.slice(0, 40)}”` : ''}` : L.thePage), author, textarea, row);
      layer.append(spot, box);
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      const keep = () => draft.save(textarea.value.trim() ? { href: here(), x, y, comment: textarea.value } : null);
      keep();
      textarea.addEventListener('input', keep);

      cancel.addEventListener('click', () => setMode(false));
      textarea.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) send.click();
      });
      send.addEventListener('click', async () => {
        const comment = textarea.value.trim();
        if (!comment) return textarea.focus();
        send.disabled = true;
        send.textContent = L.sending;
        const who = author.value.trim().slice(0, 40);
        saved.set(KEYS.author, who);
        const view = currentView();
        const payload = {
          comment,
          author: who || null,
          screen: view.screen,
          dialog: view.dialog,
          route: location.pathname + location.search,
          title: document.title,
          viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio, touch: matchMedia('(pointer: coarse)').matches },
          colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          theme: document.documentElement.dataset.theme ?? null,
          scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
          click: { x: Math.round(x), y: Math.round(y) },
          target: info,
          components: componentsOf(target),
          userAgent: navigator.userAgent,
          html: snapshot(target),
        };
        try {
          const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const { id } = await res.json();
          setMode(false);
          toast(L.sent(id));
          void loadPins(true);
        } catch {
          send.disabled = false;
          send.textContent = L.send;
          toast(L.failed, 6000);
        }
      });
    }

    layer.addEventListener('click', (e) => {
      if (box?.contains(e.target)) return;
      // Moving a box on this page keeps its text; an explicit new pick on another route starts a new draft.
      openComposer(e.clientX, e.clientY, { text: composerHref === here() ? box?.querySelector('textarea')?.value ?? '' : '' });
    });

    function restoreDraft() {
      const pending = draft.read();
      if (pending) {
        setMode(true);
        openComposer(pending.x, pending.y, { text: pending.comment, restored: true });
      }
    }
    // Restore only once the normal-flow reminder is removed: the target keeps its original coordinates.
    if (!toolsStowed) restoreDraft();

    // ── Markers of earlier comments on this page ──
    let pins = [];
    let pinsKey = '';
    const setPinsVisible = (on) => {
      pinsLayer.hidden = !on;
      eye.setAttribute('aria-pressed', String(on));
      saved.set(KEYS.pins, on ? '1' : '0');
      if (!on) card?.remove();
    };
    eye.addEventListener('click', () => setPinsVisible(Boolean(pinsLayer.hidden)));
    setPinsVisible(saved.get(KEYS.pins) !== '0');

    const locate = (p) => {
      // The commented element if it is still there (current position), otherwise the tapped point in the page.
      if (p.target?.path && p.target?.rect) {
        try {
          // Only an unambiguous path: comments made before paths were unique fall back to the tapped point.
          const found = document.querySelectorAll(p.target.path);
          const node = found.length === 1 ? found[0] : null;
          if (node) {
            const r = node.getBoundingClientRect();
            const dx = Math.min(Math.max(p.click.x - p.target.rect.x, 0), r.width);
            const dy = Math.min(Math.max(p.click.y - p.target.rect.y, 0), r.height);
            return { x: r.left + dx, y: r.top + dy };
          }
        } catch {
          /* selector no longer valid */
        }
      }
      return { x: p.click.x + (p.scroll?.x ?? 0) - window.scrollX, y: p.click.y + (p.scroll?.y ?? 0) - window.scrollY };
    };

    const showCard = (p) => {
      card?.remove();
      closePublishCard();
      card = el('div', 'cr-card');
      const head = el('div', 'cr-k');
      head.append(el('span', '', `${L.comment(p.id)}${p.author ? ` · ${p.author}` : ''}`), el('b', p.status, p.status === 'done' ? L.done : L.todo));
      card.append(head, el('div', '', p.comment));
      // The page when the comment was sent (and, once Claude's change is in, the same view after it).
      const shots = el('div', 'cr-shots');
      for (const [label, src] of [[L.before, `${ENDPOINT}/${p.id}.png`], ...(p.after ? [[L.after, `${ENDPOINT}/${p.id}.after.png`]] : [])]) {
        const fig = el('a', 'cr-shot');
        fig.href = src;
        fig.target = '_blank';
        const img = el('img');
        img.src = `${src}?v=${p.status}`;
        img.alt = '';
        img.addEventListener('error', () => fig.remove());
        fig.append(el('span', '', label), img);
        shots.append(fig);
      }
      card.append(shots);
      for (const r of p.replies) card.append(el('div', 'cr-reply', `${L.claude} : ${r.text}`));
      const actions = el('div', 'cr-actions');
      // Changed one's mind: an open comment can be withdrawn (two taps, so never by accident). Claude leaves it alone.
      if (p.status === 'open') {
        const withdraw = el('button', 'cr-withdraw', L.withdraw);
        withdraw.type = 'button';
        let armed = null;
        withdraw.addEventListener('click', async () => {
          if (!armed) {
            withdraw.textContent = L.withdrawConfirm;
            armed = setTimeout(() => {
              armed = null;
              withdraw.textContent = L.withdraw;
            }, 4000);
            return;
          }
          clearTimeout(armed);
          withdraw.disabled = true;
          try {
            const res = await fetch(`${ENDPOINT}/cancel`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Claude-Review': '1' },
              body: JSON.stringify({ id: p.id, by: saved.get(KEYS.author) || null }),
            });
            if (res.status === 409) toast(L.withdrawTooLate(p.id));
            else if (!res.ok) throw new Error(`HTTP ${res.status}`);
            else toast(L.withdrawn(p.id));
            card?.remove();
            void loadPins(true);
          } catch {
            withdraw.disabled = false;
            toast(L.withdrawFailed, 6000);
          }
        });
        actions.append(withdraw);
      }
      const close = el('button', '', L.close);
      close.type = 'button';
      close.addEventListener('click', () => card?.remove());
      actions.append(close);
      card.append(actions);
      document.body.append(card);
    };

    const drawPins = () => {
      pinsLayer.replaceChildren();
      const view = currentView();
      for (const p of pins.filter((pin) => pin.status !== 'cancelled' && sameView(pin, view))) {
        const { x, y } = locate(p);
        if (x < -20 || y < -20 || x > window.innerWidth + 20 || y > window.innerHeight + 20) continue;
        const mark = el('button', `cr-mark ${p.status}`, String(p.id));
        mark.type = 'button';
        mark.title = p.comment;
        mark.style.left = `${x}px`;
        mark.style.top = `${y}px`;
        mark.addEventListener('click', (e) => {
          e.stopPropagation();
          showCard(p);
        });
        pinsLayer.append(mark);
      }
    };

    async function loadPins(force = false) {
      try {
        const res = await fetch(`${ENDPOINT}/pins?route=${encodeURIComponent(location.pathname)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const key = JSON.stringify(data.pins.map((p) => [p.id, p.status, p.after]));
        if (force || key !== pinsKey) {
          pinsKey = key;
          pins = data.pins;
          drawPins();
        }
        captureAfters();
      } catch {
        /* proxy restarting */
      }
    }

    // « After » pictures for the change log: once Claude has answered a comment, the first reviewer who looks at the same
    // view sends a copy of the page, while the change is fresh (the proxy takes it up to an hour after the reply).
    const AFTER_WINDOW_MS = 60 * 60 * 1000;
    const afterSent = new Set();
    function captureAfters() {
      const view = currentView();
      for (const p of pins) {
        if (p.status !== 'done' || p.after || afterSent.has(p.id) || !p.answeredAt || Date.now() - Date.parse(p.answeredAt) > AFTER_WINDOW_MS) continue;
        if (!sameView(p, view) || !layer.hidden) continue;
        afterSent.add(p.id);
        // Leave the hot update a moment to land.
        setTimeout(() => {
          if (!sameView(p, currentView()) || location.pathname !== route) return afterSent.delete(p.id);
          let node = null;
          try {
            const found = p.target?.path ? document.querySelectorAll(p.target.path) : [];
            node = found.length === 1 ? found[0] : null;
          } catch {
            /* selector no longer valid */
          }
          const at = locate(p);
          const body = {
            id: p.id,
            html: snapshot(node),
            viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio, touch: matchMedia('(pointer: coarse)').matches },
            colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
            scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
            click: { x: Math.round(at.x), y: Math.round(at.y) },
          };
          fetch(`${ENDPOINT}/after`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => afterSent.delete(p.id));
        }, 2500);
      }
    }

    let frame = 0;
    const redraw = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        drawPins();
      });
    };
    addEventListener('scroll', redraw, { capture: true, passive: true });
    addEventListener('resize', redraw);
    let route = location.pathname;
    setInterval(() => {
      if (box && box.hidden === (composerHref === here())) syncComposerRoute();
      if (location.pathname !== route) {
        route = location.pathname;
        card?.remove();
        void loadPins(true);
      } else if (pins.length) drawPins();
    }, 1000);
    void loadPins();
    setInterval(() => void loadPins(), 4000);

    // ── Publish button ──
    const publishLabel = CONFIG.publish?.label || L.publish;
    let publishState = null;
    let publishTab = null;
    if (CONFIG.publish) {
      publishTab = el('button', 'cr-tab cr-pub', '🚀');
      publishTab.type = 'button';
      publishTab.setAttribute('aria-label', publishLabel);
      publishTab.title = publishLabel;
      document.body.append(publishTab);
    }

    // ── Screens board (every screen and its texts on one canvas) ──
    if (CONFIG.board) {
      const boardTab = el('a', `cr-tab cr-board${CONFIG.publish ? ' after-pub' : ''}`, '▦');
      boardTab.href = `${ENDPOINT}/board`;
      boardTab.target = '_blank';
      boardTab.rel = 'noopener';
      boardTab.setAttribute('aria-label', L.boardTab);
      boardTab.title = L.boardTab;
      document.body.append(boardTab);
    }
    const running = () => publishState?.status === 'running';

    const renderPublishCard = () => {
      if (!publishCard) return;
      const s = publishState;
      publishCard.replaceChildren();
      const head = el('div', 'cr-k');
      head.append(el('span', '', publishLabel), s ? el('b', s.status, L.publishStatus[s.status] ?? s.status) : el('span', ''));
      publishCard.append(head, el('div', 'cr-line', s ? s.line || (running() ? L.publishRunning : '') : L.publishNever));
      if (s?.startedAt) {
        const at = new Date(s.startedAt).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
        publishCard.append(el('div', 'cr-reply', `#${s.id} · ${s.by ?? ''} · ${at}`));
      }
      if (!running()) publishCard.append(el('div', 'cr-reply', L.publishLead));
      else if (s.stopping) publishCard.append(el('div', 'cr-reply', L.publishStopping));
      const row = el('div', 'cr-row');
      const close = el('button', '', L.close);
      close.type = 'button';
      close.addEventListener('click', closePublishCard);
      const action = el('button', 'cr-send', running() ? (s.stopping ? L.publishForce : L.publishStop) : L.publishStart);
      action.type = 'button';
      action.addEventListener('click', async () => {
        action.disabled = true;
        try {
          const res = await fetch(`${ENDPOINT}/publish${running() ? '/cancel' : ''}`, { method: 'POST', headers: { 'X-Claude-Review': '1' } });
          const data = await res.json().catch(() => ({}));
          if (res.status === 409) toast(L.publishBusy);
          else if (!res.ok) toast(L.publishError, 6000);
          if (data.state) setPublishState(data.state);
        } catch {
          toast(L.publishError, 6000);
        }
        action.disabled = false;
        renderPublishCard();
      });
      row.append(close, action);
      publishCard.append(row);
    };

    // The run this page saw going, remembered across reloads (a publish often changes files, which reloads the page).
    const FOLLOW_KEY = 'claude-review:publishing';
    const following = () => {
      try {
        return Number(sessionStorage.getItem(FOLLOW_KEY) ?? 0);
      } catch {
        return 0;
      }
    };
    const follow = (id) => {
      try {
        if (id) sessionStorage.setItem(FOLLOW_KEY, String(id));
        else sessionStorage.removeItem(FOLLOW_KEY);
      } catch {
        /* private mode */
      }
    };
    function setPublishState(next) {
      const before = publishState;
      publishState = next ?? null;
      publishTab?.classList.toggle('running', running());
      if (next?.status === 'running') follow(next.id);
      else if (next && ((before?.status === 'running' && before.id === next.id) || following() === next.id)) {
        follow(0);
        toast(L.publishEnded(publishLabel, next.line || L.publishStatus[next.status] || next.status), 12_000);
      }
      renderPublishCard();
    }

    publishTab?.addEventListener('click', () => {
      if (publishCard) return closePublishCard();
      card?.remove();
      publishCard = el('div', 'cr-card');
      publishCard.setAttribute('role', 'dialog');
      publishCard.setAttribute('aria-label', publishLabel);
      document.body.append(publishCard);
      renderPublishCard();
    });

    // ── Live state: reload generation and publish progress ──
    let generation = typeof CONFIG.generation === 'number' ? CONFIG.generation : null;
    const live = async () => {
      try {
        const res = await fetch(`${ENDPOINT}/live`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.publish) setPublishState(data.publish.state);
        if (typeof data.reload === 'number') {
          if (generation === null) generation = data.reload;
          else if (data.reload > generation) {
            generation = data.reload;
            if (box) reloadPending = true; // never lose a comment being typed
            else reloadNow();
          }
        }
      } catch {
        /* proxy or dev server restarting */
      }
    };
    if (CONFIG.reload || CONFIG.publish) {
      void live();
      setInterval(() => void live(), 1500);
    }

    // ── Claude's replies ──
    let last = Number(saved.get(KEYS.reply) ?? '-1');
    const poll = async () => {
      try {
        const res = await fetch(`${ENDPOINT}/replies?after=${last}`, { cache: 'no-store' });
        if (!res.ok) return;
        const { replies } = await res.json();
        const silent = last < 0; // first visit: catch up without replaying old replies
        for (const r of replies) {
          if (!silent) toast(L.reply(r.to, r.text), 10_000);
          last = Math.max(last, r.n);
        }
        if (last < 0) last = 0;
        saved.set(KEYS.reply, String(last));
        if (replies.length) void loadPins(true);
      } catch {
        /* proxy restarting */
      }
    };
    void poll();
    setInterval(() => void poll(), 3000);
  }

  announceToFrame();
  void keepViteAlive();
  if (document.body) install();
  else addEventListener('DOMContentLoaded', install, { once: true });
})();
