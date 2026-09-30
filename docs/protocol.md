# The `.review/` protocol

All parts of claude-review — the proxy, the CLI, the MCP server, the monitor — talk only through files in one
directory, `.review/` by default. Any other tool can read or write them the same way.

| Path | Written by | Content |
| :- | :- | :- |
| `inbox/<n>.json` | proxy | One comment (below). `n` starts at 1 and grows; files are created exclusively, so concurrent writers never share a number |
| `inbox/<n>.html` | proxy | Exact copy of the page when the comment was sent: field values, `data-cr-scroll="x,y"` on scrolled elements, `data-cr-target` on the tapped element, no scripts, a `<base>` pointing to the original route |
| `inbox/<n>.png` | proxy (Playwright) | Screenshot of that copy at the reviewer's viewport: pink ring at the tapped point, dashed outline around the element |
| `inbox.log` | proxy | One line per comment, appended **after** its screenshot is ready: `#<n> [<author>]  <route> on <tag> “<text>” (<Comp> ‹ <Parent>)  “<comment>” + <n>.png  → <path to json>` |
| `replies.jsonl` | Claude (MCP / CLI) | `{"n": 1, "to": <comment n>, "text": "…", "at": "<ISO date>"}` per line; `n` grows. A comment with a reply is *done* |
| `journal.jsonl` | Claude (MCP / CLI) | `{"at": "<ISO date>", "text": "…"}` per line: changes made without a comment |
| `config.json` | you | Settings of `start` (see the README): `target`, `port`, `listen`, `lang`, `phone`, `public`, `local`, `screenshots`, `reload`, `attempts`, `devices`, `publish` |
| `gate.env` | `start` / `password` | `REVIEW_PASSWORD=…` and optionally `REVIEW_HOST=…` (mode 600) |
| `gate-secret` | proxy | Random key that signs the device cookies (mode 600) |
| `devices.json` | proxy / `devices` | `{"devices": [{"n": 1, "id": "<24 hex>", "label": "iPhone · Safari", "firstSeen": "…", "lastSeen": "…"}]}` (mode 600). Removing an entry signs that device out |
| `lockouts.json` | proxy / `unlock` | `{"<address>": [<ms>, …]}`: wrong-password times, kept for an hour (mode 600) |
| `publish/<n>.json` | proxy | One run of the publish button: `{ "id", "status": "running"\|"done"\|"failed"\|"cancelled"\|"interrupted", "line", "by", "startedAt", "endedAt", "exitCode" }` |
| `publish/<n>.log` | proxy | Everything that run printed |
| `tunnel.env` | you | `TUNNEL_TOKEN=…`, `TUNNEL_HOST=…` for a named Cloudflare tunnel (mode 600) |
| `server.json` | `start` | `{ "proxy", "lan", "target", "publicUrl", "pid", "startedAt" }` of the running proxy |
| `pages/` | Claude | Free-form files served at `/__review/pages/…` (proposals, comparisons) |

## A comment

```json
{
  "id": 12,
  "receivedAt": "2026-09-30T14:09:31.000Z",
  "comment": "Centre the logo",
  "author": "Ana",
  "route": "/welcome",
  "title": "My app",
  "viewport": { "width": 390, "height": 844, "dpr": 3, "touch": true },
  "colorScheme": "dark",
  "theme": null,
  "scroll": { "x": 0, "y": 0 },
  "click": { "x": 196, "y": 214 },
  "target": {
    "tag": "span",
    "path": "div.app > main.page > section.welcome > span.logo",
    "rect": { "x": 120, "y": 190, "width": 150, "height": 60 },
    "classes": "logo",
    "text": "jim"
  },
  "components": ["Logo", "Welcome"],
  "screen": "step-1",
  "dialog": null,
  "userAgent": "…"
}
```

`target` may also carry `id`, `role`, `label` (aria-label), `testId` (data-testid), `alt`, `href`. `components` are
the React (development builds) or Vue 3 components around the element, nearest first.

A failed publish is filed as a comment too, with `"author": "claude-review"`, `"kind": "publish"`, `"publish": <run n>`,
`"target": null` and the end of the log in `comment`. It has no screenshot and no marker on the page.

`screen` and `dialog` say which view of the page the comment was made on, so its marker only shows there:
`screen` is the value of the last visible `data-review-screen` attribute (apps put it on wizard steps, tabs or states
that share one URL), `dialog` the accessible name of the dialog open on top (`role="dialog"`, `dialog[open]`), or
`null`.

## HTTP endpoints (proxy)

| | |
| :- | :- |
| `POST /__review` | New comment: the JSON above without `id`/`receivedAt`, plus `html` (the DOM copy). Answers `{ "id": n }`. Refused (`403`) from another origin |
| `GET /__review/replies?after=<n>` | Replies newer than `n` |
| `GET /__review/live` | `{ "reload": <generation or null>, "publish": { "label", "state" } or null }`, polled by the overlay |
| `POST /__review/publish`, `POST /__review/publish/cancel` | Start or stop the publish command. Need the `X-Claude-Review: 1` header and a same-origin request; `409` while a run is going, `404` without a publish command |
| `GET /__review/pins?route=<path>` | Comments of a page with status and replies (the markers) |
| `GET /__review/comments?status=open\|done` | All comments |
| `GET /__review/<n>.html`, `/__review/<n>.png` | DOM copy, screenshot |
| `GET /__review/journal` | Change log page |
| `GET /__review/overlay.js` | The overlay script (injected into every page) |
| `GET /__phone/<route>` | The site inside a phone frame |
| `POST /__gate`, `GET /__gate/logout` | Password form, sign-out |
