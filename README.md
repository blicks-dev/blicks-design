<h1 align="center">Blicks Design: Build web pages by chatting</h1>

<p align="center">
  <a href="https://youtu.be/ZulMjdaz1nI"><img src="docs/images/app.png" alt="Blicks Design: chat on the left, the live page on the right. Click to watch the 45-second demo." width="100%"></a>
</p>

<p align="center">
  <a href="https://youtu.be/ZulMjdaz1nI">▶ Demo video</a> ·
  <a href="https://design.blicks.dev">Website</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-do">Features</a> ·
  <a href="#use-your-own-site">Your own site</a> ·
  <a href="docs/how-it-works.md">How it works</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-beta-yellow" alt="Status: beta">
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0">
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/node-%E2%89%A522-brightgreen" alt="Node 22 or newer">
  <img src="https://img.shields.io/badge/quickstart-2%20commands-orange" alt="Quick start: 2 commands">
</p>

---

> **Beta.** Blicks Design is early and has known issues. Expect rough edges.

## What is Blicks Design

Blicks Design is a local app where you chat with Claude on the left and watch the page change
live on the right. Ask for a whole landing page, paste a screenshot to rebuild, or click one part
of the page and say what to change.

It runs on your computer and comes with its own sandbox site. Start building in under a minute,
with no server to set up and no API key.

## Why Blicks Design

- 💬 **Chat, then look.** Every reply lands in the live preview a few seconds later.
- 🖼️ **Start from a picture.** Paste a screenshot or mock-up and say "build this".
- 👆 **Point at what you mean.** Click a part of the page, then say "make this bigger".
- ✅ **It checks its own work.** After each change it screenshots the page at desktop and phone
  widths and fixes what looks wrong.
- ↩️ **Nothing is final.** Undo any turn. Publishing always asks first.
- 🔒 **Runs locally.** The app listens only on your computer and uses your Claude Code login.

## Quick start

**Download:** [Blicks Design for Mac, latest release](https://github.com/blicks-dev/blicks-design/releases/latest)
(the `.dmg` file). It needs [Claude Code](https://claude.com/claude-code) installed and signed in.

To connect a real WordPress site, you also need
**[Blicks Connect, latest release](https://github.com/blicks-dev/blicks-connect/releases/latest/download/blicks-connect.zip)**
on that site. See [Use your own site](#use-your-own-site).

### Run from source

You need macOS, Node.js 22 or newer, pnpm, and [Claude Code](https://claude.com/claude-code)
installed and signed in.

```bash
pnpm install
pnpm start
```

Open <http://127.0.0.1:4319>. The sandbox site takes about 20 seconds to start the first time
and about 4 seconds after that.

Google Chrome is optional. With it installed, the app can screenshot and check each page it
builds.

### Your first page

1. Open the sessions menu and press **+**.
2. Choose **Page** and start a new draft.
3. Describe it: *"a landing page for a coffee roaster with a hero, three features and a signup
   form."*
4. Watch the preview update. Ask for changes in plain words.
5. Press **Publish** when you are happy with it.

## What you can do

| | |
|---|---|
| **Chat to build** | Ask for a page, a section or a small change. |
| **Build from a picture** | Paste, drop or attach a screenshot or mock-up. |
| **Point and ask** | Click a block in the preview to add it to your message. |
| **Edit text yourself** | Double-click a heading or button label and type. No AI needed. |
| **Compare variants** | Build 2 or 3 versions side by side and keep one. |
| **Undo any turn** | Every change is one step you can take back. |
| **Preview any width** | Switch between desktop, tablet and phone. |
| **Headers and footers** | Edit site-wide parts and templates, not only pages. |
| **Send to another site** | Copy a page to a connected site as a new draft. |

## Use your own site

The sandbox is enough to try everything. A real site connects through
**[Blicks Connect](https://github.com/blicks-dev/blicks-connect)**, a free WordPress plugin that
gives the app one connection to the site, limited to what you allow.

1. **[Download Blicks Connect](https://github.com/blicks-dev/blicks-connect/releases/latest/download/blicks-connect.zip)**
   (always the latest release).
2. In WordPress, go to **Plugins → Add New → Upload Plugin**, choose the zip and activate it.
   It updates itself from then on.
3. In Blicks Design, choose **Connect my site** or **Add a site**.

Blicks Connect is not on WordPress.org, so install it from the zip. The app walks you through
the rest: give it the site's address, then approve Blicks Design on the site's own screen in your
browser, choosing what it may do. Nothing to copy. On a site where that cannot work, make a
connection under **Settings → Blicks Connect** and paste its username and password instead.

The sign-in is stored in your macOS Keychain. Revoke the connection on the site at any time.

### What the site needs

| Requirement | Why |
|---|---|
| **WordPress 6.9+** on PHP 8.1+, with the REST API reachable | The app talks to the site through it. |
| **Blicks Connect** active, with a connection for the app | The app's one way in: one connection, limited to what you allowed. |
| **[Blicks](https://wordpress.org/plugins/blicks/) 2** active (optional) | With it, pages are built from Blicks blocks; without it, from WordPress's own blocks. |
| Content set to **drafts** or **live** | To change pages. At drafts, nothing goes live until you publish. |
| Site design set to **write**, and a block theme | Only for headers, footers and templates. |

The app checks the connection when you add the site and tells you what is missing.

## What the agent can and cannot do

- ✅ Read and change the one page you opened
- ✅ Read and write files in that session's own folder
- ✅ Take screenshots of pages to check its work
- ❌ Create new pages or publish
- ❌ Run shell commands or browse the web freely
- ❌ Use your Claude Code settings, hooks, plugins or other tools

## Development

```bash
pnpm dev          # rebuild on change and restart
pnpm test         # run the tests
pnpm typecheck    # check types
```

| Folder | What is in it |
|---|---|
| `src/daemon/` | The local server and the agent |
| `src/ui/` | The interface (Preact) |
| `agent/` | The agent's instructions |
| `wp/sandbox/` | WordPress helpers loaded into the bundled sandbox site only |
| `~/Library/Application Support/Blicks Design/` | Your sessions, saved sites and the sandbox |

To reset the sandbox, delete the `sandbox/` folder in that last location.

How each part works, with measured timings → [docs/how-it-works.md](docs/how-it-works.md)

## Roadmap

- [ ] Show the reference picture beside the result
- [ ] Screenshot a web address for you to build from
- [ ] Carry images along when sending a page to another site
- [ ] Build from an Open Design template

## License

Apache-2.0. See [LICENSE](LICENSE). The sandbox's WordPress files in [`wp/sandbox/`](wp/sandbox) run inside WordPress and are GPL-2.0-or-later, like WordPress itself.
