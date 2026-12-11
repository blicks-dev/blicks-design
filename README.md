<h1 align="center">Blicks Design: Build web pages by chatting</h1>

<p align="center">
  <img src="docs/images/app.png" alt="Blicks Design: chat on the left, the live page on the right" width="100%">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-do">Features</a> ·
  <a href="#use-your-own-site">Your own site</a> ·
  <a href="docs/how-it-works.md">How it works</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0">
  <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="Platform: macOS">
  <img src="https://img.shields.io/badge/node-%E2%89%A522-brightgreen" alt="Node 22 or newer">
  <img src="https://img.shields.io/badge/quickstart-2%20commands-orange" alt="Quick start: 2 commands">
</p>

---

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

### 🧑‍💻 Run from source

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

The sandbox is enough to try everything. To build on a real site:

1. Open the site picker at the top of the chat and choose **Add a site**.
2. Enter the site's address and press **Connect**.
3. Approve the app on the site's own sign-in screen.

You never type a password into the app. Its access is stored in your macOS Keychain, and you can
revoke it from your site at any time.

### What the site needs

| Requirement | Why |
|---|---|
| **WordPress** with the REST API reachable | The app talks to the site through it. |
| **[Blicks](https://wordpress.org/plugins/blicks/) 2** active | It builds and checks the pages the agent writes. |
| **MCP access on**, under **Blicks → Settings** | It lets the app's agent connect. |
| **HTTPS**, with application passwords allowed | They power the one-click approval. Without them, you can enter an application password by hand instead. |
| **An account that can edit pages** | The app works as that account. |
| **A block theme**, and an account that can edit it | Only for headers, footers and templates. |

The app checks each of these when you press **Connect** and tells you which one is missing.

Two features need one small file copied into the site's `wp-content/mu-plugins/` folder. The
sandbox already has both.

| Feature | File to copy |
|---|---|
| Point at a block, edit text in place | [`wp/mu-plugins/blicks-design-picker.php`](wp/mu-plugins/blicks-design-picker.php) |
| Edit headers, footers and templates | [`wp/mu-plugins/blicks-design-templates.php`](wp/mu-plugins/blicks-design-templates.php) |

If the preview pane shows only an **Open draft in browser** link, your site's Blicks is too old
to hand out preview links. Copy
[`wp/mu-plugins/blicks-design-preview.php`](wp/mu-plugins/blicks-design-preview.php).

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
| `~/Library/Application Support/Blicks Design/` | Your sessions, saved sites and the sandbox |

To reset the sandbox, delete the `sandbox/` folder in that last location.

How each part works, with measured timings → [docs/how-it-works.md](docs/how-it-works.md)

## Roadmap

- [ ] Show the reference picture beside the result
- [ ] Screenshot a web address for you to build from
- [ ] Carry images along when sending a page to another site
- [ ] Build from an Open Design template

## License

Apache-2.0. See [LICENSE](LICENSE). The WordPress files in [`wp/mu-plugins/`](wp/mu-plugins) run inside WordPress and are GPL-2.0-or-later, like WordPress itself.
