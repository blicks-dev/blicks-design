# Blicks Design

A local app for building web pages by chatting.

Chat with Claude on the left and watch the page change live on the right. Ask for a whole
landing page, paste a screenshot to rebuild, or point at one part of the page and say what to
change. Every change can be undone.

The app runs on your computer at <http://127.0.0.1:4319> and comes with its own sandbox site, so
you can start building straight away.

## What you need

- macOS
- Node.js 22 or newer, and pnpm
- Claude Code, installed and signed in. The app uses your Claude Code login, so no API key is
  needed.
- Google Chrome (optional), so the app can screenshot and check each page it builds

## Get started

1. Install:

   ```bash
   pnpm install
   ```

2. Start the app:

   ```bash
   pnpm start
   ```

3. Open <http://127.0.0.1:4319> and wait for the sandbox to start. It takes about 20 seconds
   the first time and about 4 seconds after that.
4. Open the sessions menu, press **+**, and start a new page.
5. Describe the page you want, for example: *"a landing page for a coffee roaster with a hero,
   three features and a signup form."*

## What you can do

- **Chat to build.** Ask for a page, a section or a small change.
- **Build from a picture.** Paste or drop a screenshot or mock-up and say "build this".
- **Point and ask.** Click a part of the preview, then say "make this bigger".
- **Edit text yourself.** Double-click a heading or button label and type.
- **Compare variants.** Build 2 or 3 versions side by side and keep one.
- **Undo any turn** from the turns menu.
- **Preview at different widths:** desktop, tablet and phone.
- **Publish** when you are ready. The app always asks first.

After each change, the app screenshots the page at desktop and phone widths and fixes any
problems it finds before it replies.

## Use your own site

The sandbox is enough to try the app. To build on a real site:

1. Open the site picker at the top of the chat and choose **Add a site**.
2. Enter the site's address and press **Connect**.
3. Approve the app on the site's sign-in screen.

You never type a password into the app. It saves its access in your macOS Keychain, and you can
revoke it from your site at any time.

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

How each part works, in detail: [docs/how-it-works.md](docs/how-it-works.md).

## Licence

GPL-2.0-or-later. See [LICENSE](LICENSE).
