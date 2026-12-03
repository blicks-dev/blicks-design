# Blicks Design

Build WordPress pages by chatting. You talk to Claude on the left and watch a live
[Blicks](https://wordpress.org/plugins/blicks/) draft change on the right.

The agent never writes HTML. It sends block JSON to the site's Blicks MCP server, Blicks checks
it and writes the markup, and every change can be undone.

It comes with its own WordPress (Playground: PHP and SQLite running in WebAssembly), so you can
start without Docker, a local server or a live site.

## What you need

- **macOS**, because site passwords are kept in the Keychain
- **Node.js 22** or newer, and **pnpm**
- **Claude Code**, installed and signed in. The app runs on your Claude Code login, so it needs
  no API key.
- **Google Chrome** (optional). The agent uses it to screenshot and check its own work.
- **Blicks 2**, which provides the MCP server (see step 3 below)

## Get started

1. Install:

   ```bash
   pnpm install
   ```

2. Start the app:

   ```bash
   pnpm start
   ```

3. Open <http://127.0.0.1:4319>. The built-in WordPress takes about 20 seconds the first time
   and about 4 seconds after that.

   Until Blicks 2 is on WordPress.org, point the app at a built copy of the plugin:

   ```bash
   BLICKS_DESIGN_PLUGIN=/path/to/blicks pnpm start
   ```

4. Press **+** in the sessions menu, choose **Built-in sandbox**, and start a new page.
5. Describe what you want, for example *"a landing page for a coffee roaster with a hero,
   three features and a signup form."*

## What you can do

- **Paste a screenshot or mock-up** and say "build this". The agent rebuilds it with your
  site's own colours, fonts and spacing.
- **Point at a block** in the preview and say "make this bigger".
- **Edit text in place**: double-click a heading or button label.
- **Try 2 or 3 variants** side by side and keep the one you like.
- **Undo any turn.** Each change is saved as a WordPress revision.
- **Edit headers, footers and templates**, not only pages.
- **Send a page to another site** as a new draft.
- **Publish** when you are ready. The app asks first, and the agent cannot publish by itself.

After each save, the agent screenshots the page at desktop and phone widths, checks that the
block editor accepts every block, and fixes what it finds.

## Connect your own site

1. Open the site picker at the top of the chat and choose **Add a site**.
2. Enter the site's address and press **Connect**.
3. Approve "Blicks Design" on WordPress's own sign-in screen.

You never type or copy a password. The app saves an application password in your Keychain. To
cut the app off, revoke it under **Users → Profile → Application Passwords** on your site.

The site needs Blicks 2 with MCP access turned on. Some features need a small file copied into
the site's `wp-content/mu-plugins/` folder:

| Feature | File |
|---|---|
| Point at a block, edit text in place | `wp/mu-plugins/blicks-design-picker.php` |
| Edit headers, footers and templates | `wp/mu-plugins/blicks-design-templates.php` |

The built-in sandbox already has both.

## What the agent is allowed to do

- It can read and write the one page or part you opened, using the Blicks MCP tools.
- It can read and write files in that session's own folder.
- It **cannot** create pages, publish, run shell commands or browse the web freely.
- It does not use your Claude Code settings, hooks, plugins or other MCP servers.

## Development

```bash
pnpm dev          # rebuild on change and restart
pnpm test         # unit tests
pnpm typecheck
```

| Where | What |
|---|---|
| `src/daemon/` | Local server, agent driver, sandbox, site connections |
| `src/ui/` | The interface (Preact) |
| `agent/` | The agent's instructions |
| `wp/mu-plugins/` | Helper files for the sandbox and connected sites |
| `~/Library/Application Support/Blicks Design/` | Sandbox site, saved sites and sessions |

To start with a fresh sandbox site, delete the `sandbox/` folder there.

For how each part works and what has been measured, read
[docs/how-it-works.md](docs/how-it-works.md).

## Licence

GPL-2.0-or-later, the same as Blicks. See [LICENSE](LICENSE).
