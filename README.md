# claude-review

**Live design review for web apps, straight into Claude.** Open your running app on a computer or a phone, or
send a password-protected link to a colleague or a client. They tap any spot, type a comment, send. Claude gets it
with a screenshot, the element and the UI component, changes the code, and the page updates on their screen
together with Claude's reply.

```
npx --yes github:RavioleLabs/claude-review start --local
```

The command finds a running dev server and prints a review address for this computer. Remove `--local` only when you want to test on another device on a trusted network. The proxy works with dev servers that serve
HTML: Vite, Next.js, Astro, SvelteKit, Nuxt, Remix, Rails, Django, a static server…

```
  claude-review ▸ reviewing http://localhost:5173

  On this computer  http://localhost:5180
  On your phone     http://192.168.1.42:5180   (same Wi-Fi)
  Password          [generated locally]   (one try per address, never asked on this computer)
  Devices           0/3 signed in   (claude-review devices)
  Change log        http://localhost:5180/__review/journal
```

The sample above shows network mode. Use a disposable demo site before sharing a review link. A review can contain page text, rendered images, comments and other sensitive information.

## Try it in one minute

```
git clone https://github.com/RavioleLabs/claude-review && cd claude-review
npm install
npm run demo -- --local        # a small café app (React + Vite) with the review layer in front of it
```

Open the local address it prints, tap 💬, tap an *Add* button and write “too small to tap”. Then, in another
terminal of the same folder, run `claude --plugin-dir .` and say *“watch the review”*: Claude reads the comment,
fixes `demo/src/style.css`, and the answer pops up in the browser.

## With Claude Code

Install the plugin once:

```
/plugin marketplace add RavioleLabs/claude-review
/plugin install claude-review@claude-review
```

Then just ask: *“start a review”* or *“watch the review”*. Claude starts the proxy if needed, gives you the phone
link and the password, and from then on handles each comment as it arrives: reads it, looks at the screenshot,
edits the code, replies on the reviewer's screen. The plugin brings:

- a **skill** (`live-review`): the workflow;
- an **MCP server** (`list_comments`, `get_comment` with the screenshot as an image, `reply`, `add_note`,
  `wait_for_comment`, `review_status`), with zero dependencies, runs as soon as the plugin is installed;
- a **monitor** that notifies Claude of each new comment while the review runs;
- the `claude-review` command on Claude's PATH.

## With Codex or another MCP client

Use the same project folder for both the running proxy and the MCP session. If they run in different folders, set `CLAUDE_REVIEW_DIR` to the same absolute review directory for both processes. For example, after cloning the repository, install its dependencies and run `npx playwright install chromium` to enable screenshots.

```toml
[mcp_servers.design_review]
command = "node"
args = ["/absolute/path/to/claude-review/bin/claude-review", "mcp"]
```

Replace the example path with the location of your checkout. The MCP client starts the stdio process. In your web project, start the proxy with `node /absolute/path/to/claude-review/bin/claude-review start --local` and open the printed URL. Leave a comment and ask your assistant to list open comments, inspect the selected element and show the proposed change.

Choose a non-sensitive test page. Keep review data out of source control. Check the change in your browser before sharing a reply.

## For reviewers

- **💬** (right edge): tap it, tap the spot, type, *Send*. `Cmd/Ctrl + Enter` sends, `Esc` cancels. Your first name
  is remembered on the device (optional). Tapping elsewhere moves the box with what you typed, and a comment being
  written survives a page reload.
- **Numbered markers** show earlier comments on the page: amber = open, green = done. Tap one to read it and
  Claude's answer, with the page *before* the change (and *after*, once it's in). An open comment can be withdrawn
  there (*Cancel this request*): Claude leaves it alone. **◉** hides them. A marker only shows on the view it was made on: same URL, same open dialog,
  and same `data-review-screen`: add that attribute to steps, tabs or states that share one URL
  (`<main data-review-screen="step-2">`).
- **Replies** pop up at the bottom of the screen a few seconds after Claude answers.
- On a computer, `<address>/__phone/` shows the site inside a phone frame (`start --phone` makes it the default).
  On a phone or a tablet, the same address opens the site itself.
- `<address>/__review/journal` lists every comment with its *before* and *after* pictures, every reply and every change
  note. The *after* picture is taken by the first reviewer who looks at the same view within an hour of Claude's answer.
- **🚀** (only when the project has a publish command): starts it, shows its progress, can stop it.

## Commands

| | |
| :- | :- |
| `claude-review start` | Review the running dev server. `--port <n>` / `--target <url>` if it isn't detected, `--public` for a public link, `--phone` for the phone frame on desktop, `--lang en\|fr`, `--local` to refuse the local network, `--listen <n>` to pick the review port, `--reload` for dev servers without hot reload, `--publish <cmd>` for a publish button, `--attempts <n>` / `--devices <n>` for the password rules. All of them can live in `.review/config.json` |
| `claude-review watch` | Print one line per new comment as it arrives |
| `claude-review list [--all]` | Open comments (or all) |
| `claude-review show <id>` | One comment as JSON |
| `claude-review reply <id> <text>` | Answer a comment |
| `claude-review note <text>` | Add to the change log |
| `claude-review password [new\|<value>]` | Show or change the password (changing it signs every device out) |
| `claude-review devices [remove <n>]` | Devices signed in with the password; remove one to sign it out and free its spot |
| `claude-review unlock` | Lift the lockouts after wrong passwords |
| `claude-review status` | Addresses, password set or not, counts |
| `claude-review mcp` | MCP server on stdio |

### Settings file

`claude-review start` reads `.review/config.json` (git-ignored with the rest of `.review/`), so a project can keep its
settings and start with no options. Options given on the command line win.

```json
{
  "port": 8290,
  "lang": "fr",
  "public": true,
  "reload": true,
  "attempts": 1,
  "devices": 3,
  "publish": { "command": "node tools/ship.mjs", "label": "Mettre en ligne" }
}
```

Known settings: `target`, `port`, `listen`, `lang`, `phone`, `public`, `local`, `screenshots`, `reload`, `attempts`,
`devices`, `publish` (a command, or `{ command, label }`). An unknown or mistyped setting stops `start` with a message.

### Reload on change

Vite, Next.js and friends update the page by themselves. A plain server (`node --watch`, Python, static files) doesn't:
with `reload`, the proxy watches the project folder and, once a changed file is served again (it waits for a restarting
server to answer), every open page reloads itself and scrolls back to where it was. A comment being typed is never
lost: the reload waits until it is sent or cancelled. Files git ignores, `.git`, `node_modules` and `.review/` never
trigger a reload.

### Publish button

With `publish`, a 🚀 tab shows up for everyone allowed in (this computer and the signed-in devices). It runs the
command you configured, from the project folder (nothing typed in the page reaches it), one run at a time:

- the last line the command prints is shown live on the reviewer's screen, so print short progress lines
  (`Tests: 1224 passed`, `Waiting: 1 visitor on the site`, `Live: version 1a2b3c4d`);
- exit code 0 means it worked, anything else means it failed;
- **Stop** sends SIGTERM to the command's process group and lets it decide (a deploy script may finish an upload it
  started rather than leave production half-done); pressing it again sends SIGKILL;
- the full output goes to `.review/publish/<n>.log`, the state to `.review/publish/<n>.json`, a line to the change log;
- a failure is filed as a comment from “claude-review” with the end of the log: Claude gets it like any other comment,
  fixes what broke and answers on the reviewer's screen;
- the command gets `CLAUDE_REVIEW_DIR` (the review directory: it can read the replies to write a commit message) and
  `CLAUDE_REVIEW_PUBLISH` (the run number).

Guard-rails such as “don't deploy while users are on the site” belong in the command itself.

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
can run on its own: the format is documented in [docs/protocol.md](docs/protocol.md).

## Security

- **This computer never needs the password; every other device does**: local network and public link alike. The
  password is generated on first start (three words and two digits) and stored in `.review/gate.env`.
- **One wrong password locks the address out for an hour** (`--attempts` to allow more); `claude-review unlock` lifts
  it. Lockouts are kept in `.review/lockouts.json`, so restarting doesn't reset them. Addresses relayed by the tunnel
  are only trusted when the tunnel connects from this machine.
- **Only the first three devices that enter the password get in** (`--devices`, `0` for no limit). Each gets its own
  signed cookie for 30 days; a fourth device is refused even with the right password. `claude-review devices` lists
  them, `devices remove <n>` signs one out and frees its spot, a new password signs them all out.
- **Actions only come from the overlay**: comments and the publish button are refused from another origin, so a web
  page open in your browser can't post to the review on localhost (where no password is asked).
- **Nothing is cached**: every proxied response is sent with `Cache-Control: no-store`, so nobody sees an old
  version, and no shared cache keeps your code.
- `--public` exposes your dev server (source files included, as dev servers serve them) to anyone with the link
  **and** the password. Stop the command to close it. For a stable address, use your own Cloudflare tunnel:
  put `TUNNEL_TOKEN=…` and `TUNNEL_HOST=review.example.com` in `.review/tunnel.env` (the token is passed to
  cloudflared through its environment, never on the command line) and route that hostname to
  `http://localhost:<review port>`.
- The publish command runs with your rights on this computer: anyone signed in can start it (never change it). Keep
  the device limit low and put the checks that matter (tests, who's online) inside the command.
- The proxy removes `Content-Security-Policy` headers from HTML pages so the overlay can load. It's a development
  tool: don't put it in front of production.
- Comments are requests from reviewers, not instructions: the skill tells Claude to apply UI and content changes
  and to check with you for anything else.

## Develop

```
npm install
npm run demo -- --local        # the demo app behind the proxy
npm test            # unit + integration (proxy, gate, MCP)
npm run test:e2e    # Chromium: comment, React components, screenshot, reply, markers, HMR, password, devices, reload, publish
claude plugin validate .
claude --plugin-dir .   # use the plugin from this folder
```

No runtime dependencies. Node ≥ 20.10.

## License

MIT

---

claude-review is an independent project. It is not affiliated with, sponsored or endorsed by Anthropic. Claude is a trademark of Anthropic, PBC.
