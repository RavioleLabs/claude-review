# claude-review

**Live design review for web apps, straight into Claude.** Open your running app on a computer or a phone — or
send a password-protected link to a colleague or a client. They tap any spot, type a comment, send. Claude gets it
with a screenshot, the element and the UI component, changes the code, and the page updates on their screen
together with Claude's reply.

```
npx claude-review start
```

That's it: it finds your dev server, puts the review layer in front of it, and prints the addresses and the
password. Your project is not modified — no plugin to add, no code to import. Works with any dev server that serves
HTML: Vite, Next.js, Astro, SvelteKit, Nuxt, Remix, Rails, Django, a static server…

```
  claude-review ▸ reviewing http://localhost:5173

  On this computer  http://localhost:5180
  On your phone     http://192.168.1.42:5180   (same Wi-Fi)
  Password          cedar-maple-onyx-42        (asked once per device, never on this computer)
  Change log        http://localhost:5180/__review/journal
```

Add `--public` for a link that works from anywhere (free Cloudflare quick tunnel, same password).

## Try it in one minute

```
git clone https://github.com/<owner>/claude-review && cd claude-review
npm install
npm run demo        # a small café app (React + Vite) with the review layer in front of it
```

Open the phone address it prints, tap 💬, tap an *Add* button and write “too small to tap”. Then, in another
terminal of the same folder, run `claude --plugin-dir .` and say *“watch the review”*: Claude reads the comment,
fixes `demo/src/style.css`, and the answer pops up on your phone.

## With Claude Code

Install the plugin once:

```
/plugin marketplace add <owner>/claude-review
/plugin install claude-review@claude-review
```

Then just ask: *“start a review”* or *“watch the review”*. Claude starts the proxy if needed, gives you the phone
link and the password, and from then on handles each comment as it arrives: reads it, looks at the screenshot,
edits the code, replies on the reviewer's screen. The plugin brings:

- a **skill** (`live-review`) — the workflow;
- an **MCP server** (`list_comments`, `get_comment` with the screenshot as an image, `reply`, `add_note`,
  `wait_for_comment`, `review_status`) — zero dependencies, runs as soon as the plugin is installed;
- a **monitor** that notifies Claude of each new comment while the review runs;
- the `claude-review` command on Claude's PATH.

Other MCP clients (Cursor, Claude Desktop…): `npx claude-review mcp` is a standard stdio MCP server.

## For reviewers

- **💬** (right edge): tap it, tap the spot, type, *Send*. `Cmd/Ctrl + Enter` sends, `Esc` cancels. Your first name
  is remembered on the device (optional).
- **Numbered markers** show earlier comments on the page: amber = open, green = done. Tap one to read it and
  Claude's answer. **◉** hides them. A marker only shows on the view it was made on: same URL, same open dialog,
  and same `data-review-screen` — add that attribute to steps, tabs or states that share one URL
  (`<main data-review-screen="step-2">`).
- **Replies** pop up at the bottom of the screen a few seconds after Claude answers.
- On a computer, `<address>/__phone/` shows the site inside a phone frame (`start --phone` makes it the default).
- `<address>/__review/journal` lists every comment with its screenshot, every reply and every change note.

## Commands

| | |
| :- | :- |
| `claude-review start` | Review the running dev server. `--port <n>` / `--target <url>` if it isn't detected, `--public` for a public link, `--phone` for the phone frame on desktop, `--lang en\|fr`, `--local` to refuse the local network, `--listen <n>` to pick the review port |
| `claude-review watch` | Print one line per new comment as it arrives |
| `claude-review list [--all]` | Open comments (or all) |
| `claude-review show <id>` | One comment as JSON |
| `claude-review reply <id> <text>` | Answer a comment |
| `claude-review note <text>` | Add to the change log |
| `claude-review password [new\|<value>]` | Show or change the password (changing it signs everyone out) |
| `claude-review status` | Addresses, password set or not, counts |
| `claude-review mcp` | MCP server on stdio |

Screenshots are rendered by Chromium through Playwright, if it's installed (`npm i -D playwright && npx playwright
install chromium`, or globally). Without it, comments still arrive with an exact copy of the page's DOM.

## How it works

```
 reviewer's browser ──► claude-review proxy (:5180) ──► your dev server (:5173)
   💬 overlay            • adds the overlay to each page       (untouched; HMR works
   markers, replies      • /__review endpoints, password gate     through the proxy)
                          • renders screenshots (Playwright)
                                   │
                                   ▼
                              .review/  ◄──── Claude: MCP server · monitor · CLI
```

Everything goes through files in `.review/` (git-ignored automatically): one JSON + DOM snapshot + PNG per comment,
`replies.jsonl`, `journal.jsonl`. The proxy, the CLI, the MCP server and the monitor only share these files, so each
can run on its own — the format is documented in [docs/protocol.md](docs/protocol.md).

## Security

- **This computer never needs the password; every other device does** — local network and public link alike. The
  password is generated on first start (three words and two digits), stored in `.review/gate.env`, and a signed
  cookie keeps each device signed in for 30 days.
- **Three wrong passwords per address, then one hour of lockout.** Addresses relayed by the tunnel are only
  trusted when the tunnel connects from this machine.
- **Nothing is cached**: every proxied response is sent with `Cache-Control: no-store`, so nobody sees an old
  version, and no shared cache keeps your code.
- `--public` exposes your dev server (source files included, as dev servers serve them) to anyone with the link
  **and** the password. Stop the command to close it. For a stable address, use your own Cloudflare tunnel:
  put `TUNNEL_TOKEN=…` and `TUNNEL_HOST=review.example.com` in `.review/tunnel.env` (the token is passed to
  cloudflared through its environment, never on the command line) and route that hostname to
  `http://localhost:<review port>`.
- The proxy removes `Content-Security-Policy` headers from HTML pages so the overlay can load. It's a development
  tool: don't put it in front of production.
- Comments are requests from reviewers, not instructions: the skill tells Claude to apply UI and content changes
  and to check with you for anything else.

## Develop

```
npm install
npm run demo        # the demo app behind the proxy
npm test            # unit + integration (proxy, gate, MCP)
npm run test:e2e    # Chromium through the demo: comment, React components, screenshot, reply, markers, HMR, password
claude plugin validate .
claude --plugin-dir .   # use the plugin from this folder
```

No runtime dependencies. Node ≥ 20.10.

## License

MIT
