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

/** Script injected in pages when the phone frame is on: desktop visitors are sent into the frame. */
export function phoneRedirectScript() {
  return `if (window.top === window && matchMedia('(min-width: 700px) and (hover: hover)').matches && !location.pathname.startsWith('/__phone')) location.replace('/__phone' + location.pathname + location.search + location.hash);`;
}

/** An iPhone-sized frame around the site, for reviewers on a computer. The status and home bars sit outside the site. */
export function phonePage({ L, route }) {
  const inner = PHONE.height - PHONE.status - PHONE.home;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(L.phoneTitle)}</title>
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
        const shot = `/__review/${c.id}.png`;
        return `<article><header><span class="kicker">${escapeHtml(L.comment(c.id))}${c.author ? ` · ${escapeHtml(c.author)}` : ''}
            <b class="${c.status}">${escapeHtml(c.status === 'done' ? L.journalDone : L.journalOpen)}</b></span><time class="kicker">${fmt(e.at)}</time></header>
          <p class="where">${escapeHtml(c.route ?? '/')}${target ? ` · “${escapeHtml(String(target).slice(0, 60))}”` : ''}</p>
          <p class="what">${escapeHtml(c.comment)}</p>
          <a href="${shot}" target="_blank"><img src="${shot}" alt="" loading="lazy" onerror="this.parentNode.remove()"></a></article>`;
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
  b.open { background: var(--todo-soft); color: var(--todo); } b.done { background: var(--ok-soft); color: var(--ok); }
  .where { margin: 0 0 4px; font: 500 12px ui-monospace, "SF Mono", Menlo, monospace; color: var(--muted); }
  .what { margin: 0; white-space: pre-wrap; }
  img { display: block; width: 100%; max-width: 240px; margin-top: 10px; border-radius: 8px; border: 1px solid var(--line); }
  .empty { color: var(--muted); }
</style></head>
<body><h1 class="kicker">${escapeHtml(L.journalTitle)}</h1>
${items || `<p class="empty">${escapeHtml(L.journalEmpty)}</p>`}
</body></html>`;
}
