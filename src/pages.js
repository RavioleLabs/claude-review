// HTML pages served by the proxy: password form, phone frame for desktop reviewers, change log.
// Self-contained (inline CSS, no external requests) and neutral-looking so they fit any project.

export const FRAME_NAME = 'claude-review-phone';
const PHONE = { width: 390, height: 844, status: 44, home: 34 };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const BASE_CSS = `
  :root { color-scheme: light dark; --bg: #f6f6f4; --ink: #17191c; --muted: #6a6f76; --line: #dcdcd7; --card: #fff; --accent: #2458d3; --accent-ink: #fff;
    --ok: #15803d; --ok-soft: #dcfce7; --todo: #b45309; --todo-soft: #fef3c7; --danger: #c2410c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #15171a; --ink: #eceae6; --muted: #9aa0a6; --line: #2c3035; --card: #1d2024; --accent: #8fb3ff; --accent-ink: #0d1422;
    --ok: #4ade80; --ok-soft: #173424; --todo: #fbbf24; --todo-soft: #3a2c0c; --danger: #fb923c; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
  .kicker { font: 600 11px/1.3 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
`;

export function loginPage({ L, next, error }) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex">
<title>${escapeHtml(L.loginKicker)}</title>
<style>${BASE_CSS}
  body { min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; }
  form { width: min(100%, 360px); display: grid; gap: 14px; }
  h1 { margin: 0; font-size: 26px; line-height: 1.15; font-weight: 650; letter-spacing: -0.01em; }
  p { margin: 0; color: var(--muted); }
  input { width: 100%; height: 48px; padding: 0 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: var(--ink);
    font: 500 17px ui-monospace, "SF Mono", Menlo, monospace; }
  input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { height: 48px; border: 0; border-radius: 10px; background: var(--accent); color: var(--accent-ink); font: 600 15px system-ui, sans-serif; cursor: pointer; }
  .error { color: var(--danger); font-weight: 600; }
</style></head>
<body>
<form method="post" action="/__gate" autocomplete="off">
  <div class="kicker">${escapeHtml(L.loginKicker)}</div>
  <h1>${escapeHtml(L.loginTitle)}</h1>
  <p>${escapeHtml(L.loginLead)}</p>
  <input type="password" name="password" autofocus required autocapitalize="off" autocorrect="off" aria-label="${escapeHtml(L.loginTitle)}">
  ${error ? `<div class="error" role="alert">${escapeHtml(error)}</div>` : ''}
  <input type="hidden" name="next" value="${escapeHtml(next)}">
  <button type="submit">${escapeHtml(L.loginButton)}</button>
</form>
</body></html>`;
}

/** Phones and tablets, by user agent. iPadOS asks for desktop sites: the pages also check for a touch screen. */
const HANDHELD_UA = /Mobi|Android|iPhone|iPad|iPod|Silk|Kindle|IEMobile|Opera Mini/i;

/** A phone or tablet: it gets the site itself, never the phone frame (that one is a stand-in for computers). */
export function isHandheld(headers = {}) {
  return headers['sec-ch-ua-mobile'] === '?1' || HANDHELD_UA.test(String(headers['user-agent'] ?? ''));
}

/** Same test in the browser, which also catches iPadOS (a “Macintosh” with a touch screen) and touch-only screens. */
const HANDHELD_CHECK = `(${HANDHELD_UA}.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)) || matchMedia('(hover: none) and (pointer: coarse)').matches)`;

/** A route of the reviewed site: a path with a single leading slash, never `//another.host`. */
export function siteRoute(raw) {
  return `/${String(raw ?? '').replace(/^[/\\]+/, '')}`;
}

/** A computer with room for the frame. The site sends it into the frame and the frame sends everything else back: one
 * test for both pages, read after the viewport meta on both, so a tab can't be wanted by both. */
const WANTS_FRAME = `(matchMedia('(min-width: 700px) and (hover: hover)').matches && !${HANDHELD_CHECK})`;

/** Set by the site before it sends a tab into the frame, cleared by the frame when it keeps the tab. Found again by the
 * site, it means the frame (or the server) sent the tab back: the site then stays, so a tab never bounces twice. */
const PHONE_TRY = 'cr-phone-try';

/** Script injected in pages when the phone frame is on: computers are sent into the frame, phones and tablets never. */
export function phoneRedirectScript() {
  return `(() => {
  if (window.top !== window || location.pathname.startsWith('/__phone') || !${WANTS_FRAME}) return;
  try {
    if (sessionStorage.getItem('${PHONE_TRY}')) return;
    sessionStorage.setItem('${PHONE_TRY}', '1');
  } catch {
    return; // without a way to notice a bounce, the site as is beats a possible loop
  }
  location.replace('/__phone' + location.pathname + location.search + location.hash);
})();`;
}

/** An iPhone-sized frame around the site, for reviewers on a computer. The status and home bars sit outside the site.
 * Phones and tablets never see it: the route sends them to the site (and this page too, for iPadOS). */
export function phonePage({ L, route }) {
  const inner = PHONE.height - PHONE.status - PHONE.home;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(L.phoneTitle)}</title>
<script>/* On a phone or a tablet (or a window too narrow for the frame), show the site itself. */
if (!${WANTS_FRAME}) location.replace(${JSON.stringify(route).replace(/</g, '\\u003c')});
else try { sessionStorage.removeItem('${PHONE_TRY}'); } catch {}</script>
<style>${BASE_CSS}
  body { display: flex; flex-direction: column; align-items: center; padding: 24px 12px 48px; }
  .label { width: ${PHONE.width}px; display: flex; justify-content: space-between; margin: 0 6px 10px; }
  .device { --site: #fff; --glyph: #000; position: relative; width: ${PHONE.width}px; height: ${PHONE.height}px; flex: none; border-radius: 48px; overflow: hidden;
    background: var(--site); box-shadow: 0 40px 80px rgb(0 0 0 / 0.18), 0 0 0 1px rgb(0 0 0 / 0.12);
    display: grid; grid-template-rows: ${PHONE.status}px ${inner}px ${PHONE.home}px; }
  .device.dark { --glyph: #fff; }
  .status { position: relative; display: flex; align-items: center; justify-content: space-between; padding: 12px 34px 0; color: var(--glyph);
    font: 600 16px/20px -apple-system, system-ui, sans-serif; }
  .island { position: absolute; top: 7px; left: 50%; transform: translateX(-50%); width: 120px; height: 32px; border-radius: 24px; background: #000; }
  .icons { display: flex; gap: 6px; align-items: center; }
  iframe { display: block; width: ${PHONE.width}px; height: ${inner}px; border: 0; background: transparent; }
  .home { display: flex; justify-content: center; align-items: flex-end; padding-bottom: 8px; }
  .home div { width: 139px; height: 5px; border-radius: 100px; background: var(--glyph); opacity: 0.3; }
</style></head>
<body>
<div class="label kicker"><span id="route">${escapeHtml(route)}</span><span id="theme"></span></div>
<div class="device" id="device">
  <div class="status"><span>9:41</span><div class="island"></div>
    <span class="icons">
      <svg width="18" height="11" viewBox="0 0 18 11" fill="currentColor"><rect x="0" y="7" width="3" height="4" rx="0.7"/><rect x="5" y="4.7" width="3" height="6.3" rx="0.7"/><rect x="10" y="2.3" width="3" height="8.7" rx="0.7"/><rect x="15" y="0" width="3" height="11" rx="0.7"/></svg>
      <svg width="25" height="12" viewBox="0 0 25 12"><rect x="0.5" y="0.5" width="21" height="11" rx="3.5" stroke="currentColor" stroke-opacity="0.35" fill="none"/><rect x="2" y="2" width="18" height="8" rx="2" fill="currentColor"/><path d="M23 4v4c.8-.3 1.5-1.2 1.5-2S23.8 4.3 23 4z" fill="currentColor" fill-opacity="0.4"/></svg>
    </span>
  </div>
  <iframe name="${FRAME_NAME}" src="${escapeHtml(route)}" title="site"></iframe>
  <div class="home"><div></div></div>
</div>
<script>
  // The overlay inside the frame announces its route, theme and background colour.
  addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== '${FRAME_NAME}' || e.source !== document.querySelector('iframe').contentWindow) return;
    document.getElementById('route').textContent = m.route;
    document.getElementById('theme').textContent = m.dark ? ${JSON.stringify(L.dark)} : ${JSON.stringify(L.light)};
    const device = document.getElementById('device');
    device.classList.toggle('dark', Boolean(m.dark));
    if (m.bg) device.style.setProperty('--site', m.bg);
    const wanted = '/__phone' + m.route;
    if (location.pathname + location.search + location.hash !== wanted) history.replaceState(null, '', wanted);
  });
</script>
</body></html>`;
}

/** Everything that happened, newest first: comments (with screenshot), Claude's replies, change notes. */
export function journalPage({ L, store }) {
  const fmt = (iso) => new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const comments = store.comments();
  const entries = [
    ...comments.map((c) => ({ kind: 'comment', at: c.receivedAt, c })),
    ...store.replies().map((r) => ({ kind: 'reply', at: r.at, r })),
    ...store.notes().map((n) => ({ kind: 'note', at: n.at, n })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  const items = entries
    .map((e) => {
      if (e.kind === 'comment') {
        const { c } = e;
        const target = c.target?.label ?? c.target?.text;
        // Before: the page when the comment was sent. After: the same view once Claude's change was in (when a reviewer saw it).
        const shots = [
          `<figure><figcaption class="kicker">${escapeHtml(L.before)}</figcaption><a href="/__review/${c.id}.png" target="_blank"><img src="/__review/${c.id}.png" alt="" loading="lazy" onerror="this.closest('figure').remove()"></a></figure>`,
          c.after ? `<figure><figcaption class="kicker">${escapeHtml(L.after)}</figcaption><a href="/__review/${c.id}.after.png" target="_blank"><img src="/__review/${c.id}.after.png" alt="" loading="lazy" onerror="this.closest('figure').remove()"></a></figure>` : '',
        ].join('');
        return `<article><header><span class="kicker">${escapeHtml(L.comment(c.id))}${c.author ? ` · ${escapeHtml(c.author)}` : ''}
            <b class="${c.status}">${escapeHtml(c.status === 'done' ? L.journalDone : c.status === 'cancelled' ? L.journalCancelled : L.journalOpen)}</b></span><time class="kicker">${fmt(e.at)}</time></header>
          <p class="where">${escapeHtml(c.route ?? '/')}${target ? ` · “${escapeHtml(String(target).slice(0, 60))}”` : ''}</p>
          <p class="what">${escapeHtml(c.comment)}</p>
          <div class="shots">${shots}</div></article>`;
      }
      if (e.kind === 'reply')
        return `<article class="reply"><header><span class="kicker">${escapeHtml(L.claude)} → ${escapeHtml(L.comment(e.r.to))}</span><time class="kicker">${fmt(e.at)}</time></header>
          <p class="what">${escapeHtml(e.r.text)}</p></article>`;
      return `<article class="note"><header><span class="kicker">${escapeHtml(L.journalChange)}</span><time class="kicker">${fmt(e.at)}</time></header>
        <p class="what">${escapeHtml(e.n.text)}</p></article>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(L.journalTitle)}</title>
<style>${BASE_CSS}
  body { max-width: 680px; margin-inline: auto; padding: 20px 16px 60px; }
  h1 { margin: 0 0 16px; }
  article { border: 1px solid var(--line); border-radius: 10px; background: var(--card); padding: 12px 14px; margin-bottom: 10px; }
  article.reply { border-left: 3px solid var(--accent); }
  article.note { border-style: dashed; }
  header { display: flex; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
  header b { padding: 1px 6px; border-radius: 4px; margin-left: 6px; }
  b.open { background: var(--todo-soft); color: var(--todo); } b.done { background: var(--ok-soft); color: var(--ok); } b.cancelled { background: var(--line); color: var(--muted); }
  .where { margin: 0 0 4px; font: 500 12px ui-monospace, "SF Mono", Menlo, monospace; color: var(--muted); }
  .what { margin: 0; white-space: pre-wrap; }
  .shots { display: flex; gap: 12px; margin-top: 10px; }
  .shots figure { margin: 0; flex: 0 1 240px; min-width: 0; display: grid; gap: 4px; }
  img { display: block; width: 100%; border-radius: 8px; border: 1px solid var(--line); }
  .empty { color: var(--muted); }
</style></head>
<body><h1 class="kicker">${escapeHtml(L.journalTitle)}</h1>
${items || `<p class="empty">${escapeHtml(L.journalEmpty)}</p>`}
</body></html>`;
}

/**
 * The screens board (/__review/board): every captured screen on a canvas you move and zoom like a whiteboard, or as a
 * list of texts screen by screen. It follows the capture: new pictures appear as soon as board.json changes.
 */
export function boardPage({ L, configured }) {
  const B = L.board;
  const strings = `{ ${Object.entries(B)
    .map(([k, v]) => `${JSON.stringify(k)}: ${typeof v === 'function' ? v.toString() : JSON.stringify(v)}`)
    .join(', ')} }`;
  return `<!doctype html>
<html lang="${escapeHtml(L.code ?? 'en')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex">
<title>${escapeHtml(B.title)}</title>
<style>${BASE_CSS}
  html, body { height: 100%; overflow: hidden; }
  body { display: grid; grid-template-rows: auto 1fr; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 14px; padding-top: calc(10px + env(safe-area-inset-top, 0px));
    background: var(--card); border-bottom: 1px solid var(--line); z-index: 2; }
  .bar strong { font-size: 16px; margin-right: 4px; }
  .bar .grow { flex: 1; }
  .bar button, .seg button { height: 34px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--ink);
    font: 600 13px system-ui, sans-serif; cursor: pointer; }
  .seg { display: inline-flex; }
  .seg button { border-radius: 0; }
  .seg button:first-child { border-radius: 8px 0 0 8px; }
  .seg button:last-child { border-radius: 0 8px 8px 0; border-left: 0; }
  .seg button[aria-pressed='true'] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
  #q { height: 34px; width: min(260px, 100%); padding: 0 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); font: 14px system-ui, sans-serif; }
  .muted { color: var(--muted); font-size: 13px; }
  #status.running { color: var(--todo); }
  #status.failed { color: var(--danger); }
  .canvas { position: relative; overflow: hidden; touch-action: none; cursor: grab; background:
    radial-gradient(circle, color-mix(in srgb, var(--muted) 35%, transparent) 1px, transparent 1.4px) 0 0 / 24px 24px; }
  .canvas.dragging { cursor: grabbing; }
  .world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
  .glabel { position: absolute; font: 700 40px/1 system-ui, sans-serif; letter-spacing: -0.02em; white-space: nowrap; }
  .frame { position: absolute; display: grid; gap: 10px; align-content: start; }
  .frame .ft { display: flex; gap: 10px; align-items: baseline; font: 600 17px/1.25 system-ui, sans-serif; }
  .frame .ft span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .frame .ft a { font-size: 14px; color: var(--accent); text-decoration: none; }
  .frame .shot { background: var(--card); border-radius: 18px; overflow: hidden; box-shadow: 0 10px 40px rgb(0 0 0 / 0.18); border: 1px solid var(--line); }
  .frame img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; user-select: none; -webkit-user-drag: none; }
  .frame .err { display: grid; place-items: center; height: 100%; padding: 24px; text-align: center; color: var(--danger); font-weight: 600; }
  .frame.hit .shot { outline: 6px solid var(--accent); outline-offset: 4px; }
  .frame.dim { opacity: 0.18; }
  .texts { overflow: auto; padding: 16px; }
  .texts section { max-width: 920px; margin: 0 auto 28px; }
  .texts h2 { font-size: 22px; margin: 18px 0 10px; }
  .texts article { display: grid; grid-template-columns: 110px 1fr; gap: 14px; padding: 14px; margin-bottom: 10px; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
  .texts article img { width: 110px; border-radius: 8px; border: 1px solid var(--line); cursor: zoom-in; }
  .texts h3 { margin: 0 0 6px; font-size: 16px; }
  .texts ol { margin: 0; padding-left: 20px; display: grid; gap: 3px; }
  .texts li { overflow-wrap: anywhere; }
  .texts .route { font: 12px ui-monospace, Menlo, monospace; color: var(--muted); margin-bottom: 6px; }
  mark { background: #fde047; color: #111; border-radius: 3px; }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center; color: var(--muted); }
  .empty[hidden] { display: none; }
  .help { position: absolute; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); padding: 6px 10px; border-radius: 999px; background: var(--card);
    border: 1px solid var(--line); font-size: 12px; color: var(--muted); pointer-events: none; }
  @media (max-width: 640px) { .bar strong { display: none; } #q { flex: 1 1 100%; width: auto; order: 9; } .help { display: none; } }
</style></head>
<body>
<header class="bar">
  <strong>${escapeHtml(B.title)}</strong>
  <div class="seg" role="group"><button type="button" data-view="canvas" aria-pressed="true">${escapeHtml(B.canvas)}</button><button type="button" data-view="texts" aria-pressed="false">${escapeHtml(B.texts)}</button></div>
  <input id="q" type="search" placeholder="${escapeHtml(B.search)}" aria-label="${escapeHtml(B.search)}" autocomplete="off">
  <span id="count" class="muted"></span>
  <span class="grow"></span>
  <span id="status" class="muted" role="status"></span>
  ${configured ? `<button type="button" id="refresh">${escapeHtml(B.refresh)}</button>` : ''}
  <button type="button" id="fit">${escapeHtml(B.fit)}</button>
</header>
<main id="canvas" class="canvas"><div id="world" class="world"></div><div class="help">${escapeHtml(B.help)}</div><div id="empty" class="empty" hidden></div></main>
<main id="texts" class="texts" hidden></main>
<script>
(() => {
  const S = ${strings};
  const CONFIGURED = ${configured ? 'true' : 'false'};
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas'), world = $('world'), textsView = $('texts'), q = $('q'), count = $('count'), status = $('status'), empty = $('empty');
  const GAP = 70, ROW_GAP = 160, LABEL = 90, FULL_AT = 0.55;
  const KEY = 'claude-review:board';
  let board = null, items = [], bounds = { width: 1, height: 1 }, stamp = null, view = 'canvas';
  let cam = { x: 40, y: 40, k: 0.25 };
  try { const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (saved) { cam = saved.cam || cam; view = saved.view || view; q.value = saved.q || ''; } } catch {}
  const remember = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ cam, view, q: q.value })); } catch {} };

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const src = (f, full) => 'shots/' + encodeURIComponent((full ? f.image : (f.thumb || f.image)).replace(/^shots\\//, '')) + (f.hash ? '?v=' + f.hash + (full ? '' : 't') : '');
  const route = (f) => '/__phone' + (f.route && f.route.startsWith('/') ? f.route : '/');
  const norm = (s) => String(s).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
  const matches = (f, needle) => !needle || norm(f.title + ' ' + (f.group || '') + ' ' + (f.texts || []).join(' ')).includes(needle);
  const marked = (text, needle) => {
    const frag = document.createDocumentFragment();
    if (!needle) { frag.append(text); return frag; }
    const plain = norm(text); let at = 0, i;
    while ((i = plain.indexOf(needle, at)) !== -1) { frag.append(text.slice(at, i), el('mark', '', text.slice(i, i + needle.length))); at = i + needle.length; }
    frag.append(text.slice(at));
    return frag;
  };

  // ── Canvas ──
  function layout() {
    world.replaceChildren();
    items = [];
    const frames = board ? board.frames || [] : [];
    const groups = (board && board.groups) || [...new Set(frames.map((f) => f.group || ''))];
    let y = 0, width = 0;
    for (const g of groups) {
      const fs = frames.filter((f) => (f.group || '') === g);
      if (!fs.length) continue;
      const label = el('div', 'glabel', g);
      label.style.left = '0px'; label.style.top = y + 'px';
      world.append(label);
      let x = 0, rowH = 0;
      for (const f of fs) {
        const w = f.width || 390, h = f.height || 844;
        const node = el('div', 'frame');
        node.style.left = x + 'px'; node.style.top = y + LABEL + 'px'; node.style.width = w + 'px';
        const title = el('div', 'ft'); title.append(el('span', '', f.title));
        if (f.route) { const a = el('a', '', S.open + ' ↗'); a.href = route(f); a.target = '_blank'; a.rel = 'noopener'; title.append(a); }
        const shot = el('div', 'shot'); shot.style.height = h + 'px';
        if (f.error && !f.image) shot.append(el('div', 'err', S.error + ' : ' + f.error));
        else { const img = el('img'); img.alt = f.title; img.decoding = 'async'; img.loading = 'lazy'; img.src = src(f, false); img.draggable = false; shot.append(img); }
        node.append(title, shot);
        node.addEventListener('dblclick', (e) => { e.preventDefault(); focusOn(item); });
        world.append(node);
        const item = { f, node, x, y: y + LABEL, w, h: h + 40, full: false };
        items.push(item);
        x += w + GAP; rowH = Math.max(rowH, h + 40);
      }
      width = Math.max(width, x - GAP);
      y += LABEL + rowH + ROW_GAP;
    }
    bounds = { width: Math.max(width, 1), height: Math.max(y - ROW_GAP, 1) };
    applySearch(false);
    apply();
  }

  let upgradeTimer = 0;
  function apply() {
    world.style.transform = 'translate(' + cam.x + 'px,' + cam.y + 'px) scale(' + cam.k + ')';
    clearTimeout(upgradeTimer);
    upgradeTimer = setTimeout(upgrade, 180);
    remember();
  }
  // Sharp pictures only for the screens in view once zoomed in; small ones otherwise.
  function upgrade() {
    if (cam.k < FULL_AT) return;
    const vw = canvas.clientWidth, vh = canvas.clientHeight;
    for (const it of items) {
      if (it.full || !it.f.thumb) continue;
      const left = cam.x + it.x * cam.k, top = cam.y + it.y * cam.k;
      if (left > vw || top > vh || left + it.w * cam.k < 0 || top + it.h * cam.k < 0) continue;
      const img = it.node.querySelector('img');
      if (img) { img.src = src(it.f, true); it.full = true; }
    }
  }
  function zoomAt(px, py, factor) {
    const k = Math.min(3, Math.max(0.02, cam.k * factor));
    cam.x = px - (px - cam.x) * (k / cam.k); cam.y = py - (py - cam.y) * (k / cam.k); cam.k = k;
    apply();
  }
  function fit() {
    const vw = canvas.clientWidth, vh = canvas.clientHeight;
    const k = Math.min(vw / bounds.width, vh / bounds.height) * 0.94;
    cam = { k, x: (vw - bounds.width * k) / 2, y: (vh - bounds.height * k) / 2 };
    apply();
  }
  function focusOn(it) {
    const vw = canvas.clientWidth, vh = canvas.clientHeight;
    const k = Math.min(vw * 0.9 / it.w, vh * 0.92 / it.h, 2);
    cam = { k, x: vw / 2 - (it.x + it.w / 2) * k, y: (vh - it.h * k) / 2 - it.y * k };
    apply();
  }

  const pointers = new Map();
  let last = null, lastTap = { t: 0, x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.target.closest('a')) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.classList.add('dragging');
    last = null;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.values()];
    const r = canvas.getBoundingClientRect();
    if (pts.length === 1) {
      if (last && last.n === 1) { cam.x += pts[0].x - last.x; cam.y += pts[0].y - last.y; apply(); }
      last = { n: 1, x: pts[0].x, y: pts[0].y };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (last && last.n === 2) { cam.x += mid.x - last.mid.x; cam.y += mid.y - last.mid.y; zoomAt(mid.x, mid.y, dist / last.dist); }
      last = { n: 2, mid, dist };
    }
  });
  const release = (e) => {
    const start = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (!pointers.size) canvas.classList.remove('dragging');
    last = null;
    // Double tap on a screen: zoom on it (touch screens have no double-click).
    if (e.pointerType === 'touch' && start) {
      const now = Date.now();
      if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        const node = document.elementFromPoint(e.clientX, e.clientY)?.closest('.frame');
        const it = items.find((i) => i.node === node);
        if (it) focusOn(it);
        lastTap = { t: 0, x: 0, y: 0 };
      } else lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mouse = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
    if (e.ctrlKey || e.metaKey || mouse) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    else { cam.x -= e.deltaX; cam.y -= e.deltaY; apply(); }
  }, { passive: false });
  addEventListener('resize', () => apply());

  // ── Texts ──
  function renderTexts() {
    textsView.replaceChildren();
    const needle = norm(q.value.trim());
    const frames = board ? board.frames || [] : [];
    const groups = (board && board.groups) || [...new Set(frames.map((f) => f.group || ''))];
    for (const g of groups) {
      const fs = frames.filter((f) => (f.group || '') === g && matches(f, needle));
      if (!fs.length) continue;
      const section = el('section'); section.append(el('h2', '', g));
      for (const f of fs) {
        const art = el('article');
        const img = el('img'); img.alt = ''; img.loading = 'lazy'; img.src = src(f, false);
        img.addEventListener('click', () => { setView('canvas'); const it = items.find((i) => i.f === f); if (it) focusOn(it); });
        const body = el('div'); const h = el('h3'); h.append(marked(f.title, needle)); body.append(h);
        if (f.route) body.append(el('div', 'route', f.route));
        const ol = el('ol');
        for (const line of f.texts || []) { const li = el('li'); li.append(marked(line, needle)); ol.append(li); }
        body.append(ol);
        art.append(img, body); section.append(art);
      }
      textsView.append(section);
    }
  }

  // ── Search ──
  let hitIndex = -1;
  function applySearch(fly) {
    const needle = norm(q.value.trim());
    const hits = items.filter((it) => matches(it.f, needle));
    for (const it of items) { it.node.classList.toggle('hit', Boolean(needle) && hits.includes(it)); it.node.classList.toggle('dim', Boolean(needle) && !hits.includes(it)); }
    count.textContent = needle ? S.matches(hits.length) : board ? S.screens(items.length) : '';
    if (fly && needle && hits.length) { hitIndex = (hitIndex + 1) % hits.length; focusOn(hits[hitIndex]); }
    if (view === 'texts') renderTexts();
    remember();
  }
  q.addEventListener('input', () => { hitIndex = -1; applySearch(false); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (view === 'texts') setView('canvas'); applySearch(true); } });

  function setView(v) {
    view = v;
    for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
    canvas.hidden = v !== 'canvas'; textsView.hidden = v !== 'texts';
    $('fit').hidden = v !== 'canvas';
    if (v === 'texts') renderTexts(); else apply();
    remember();
  }
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
  $('fit').addEventListener('click', fit);
  const refresh = $('refresh');
  if (refresh) refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    try { await fetch('/__review/board/refresh', { method: 'POST', headers: { 'X-Claude-Review': '1' } }); } catch {}
    setTimeout(() => (refresh.disabled = false), 1500);
    void poll();
  });

  // ── Live ──
  function showStatus(state) {
    status.className = 'muted';
    if (state && state.status === 'running') { status.textContent = S.running; status.classList.add('running'); }
    else if (state && state.status === 'failed') { status.textContent = S.failed + (state.line ? ' : ' + state.line : ''); status.classList.add('failed'); }
    else if (board && board.generatedAt) status.textContent = S.updated(new Date(board.generatedAt).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }));
    else status.textContent = '';
  }
  async function poll() {
    try {
      const res = await fetch('/__review/board/data', { cache: 'no-store' });
      const data = await res.json();
      const first = stamp === null;
      if (data.board && data.board.generatedAt !== stamp) {
        board = data.board; stamp = board.generatedAt;
        empty.hidden = true;
        layout();
        if (first && !sessionStorage.getItem(KEY)) fit();
        if (view === 'texts') renderTexts();
      } else if (!data.board) {
        empty.hidden = false;
        empty.textContent = CONFIGURED ? (data.state && data.state.status === 'running' ? S.running : S.empty) : S.notConfigured;
      }
      showStatus(data.state);
    } catch {}
  }
  setView(view);
  void poll();
  setInterval(poll, 4000);
})();
</script>
</body></html>`;
}
