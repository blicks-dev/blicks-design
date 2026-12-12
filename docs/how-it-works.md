# Blicks Design

Chat with Claude Code on the left, a live Blicks draft on the right. The agent builds through a
site's Blicks MCP server; it writes block JSON, the plugin validates it and writes the markup.
Standalone: everything it needs is in this folder, apart from a copy of Blicks 2 (see below).

**It brings its own WordPress.** The app boots a built-in sandbox — WordPress Playground, PHP
and SQLite in WebAssembly — as a child process. No Docker, no wp-env, no local server stack, no TLS, no port
443. Connecting a real site is optional.

```bash
pnpm install
pnpm start          # build, then run → http://127.0.0.1:4319
pnpm dev            # rebuild on change, restart the daemon
pnpm test
php test/preview-token.php
```

## First run

1. Wait for "Sandbox starting…" to clear: about 20 seconds the first time (it downloads and
   installs WordPress once), about 4 seconds after that.
2. The sessions button at the top of the chat column, then **+** — a new draft page on **Built-in
   sandbox**, or an existing page.
3. Chat. Each write is one row under **Turns**; **Undo** puts back what was there before it.
4. **Publish** asks first. The agent cannot publish or create pages.

Needs Claude Code signed in on this machine (the Agent SDK runs on that login).

## The built-in sandbox

`src/daemon/sandbox.ts`. Listens on `127.0.0.1:4320` only (`BLICKS_DESIGN_WP_PORT`).

- **Files and database** live in `~/Library/Application Support/Blicks Design/sandbox/wordpress/`,
  so pages survive a relaunch. Delete that folder for a clean site.
- **Blicks** comes from a folder you name, which is mounted so the sandbox runs that code as it
  is on disk: the `BLICKS_DESIGN_PLUGIN` environment variable, or `{ "plugin": "/path/to/blicks" }`
  in `~/Library/Application Support/Blicks Design/config.json`. A checkout must be built (`build/`,
  `vendor/`); an unzipped release works as it is. With neither set, the released plugin is
  installed from WordPress.org on the first launch. The agent needs Blicks 2 (the MCP server):
  until that is the WordPress.org release, the sandbox stops with a message saying so.
- **Blicks Kits** (optional, off by default) is mounted and activated the same way when a built
  copy is named: `BLICKS_DESIGN_KITS`, or `{ "kits": "/path/to/blicks-kits" }` in `config.json`
  (`build/` and `vendor/` present). The sandbox sets Kits' demo trips (`blicks_kits_travel_adapter`
  = `static`, trips 101–106), so trip Loops have data without a travel plugin. When a site's
  catalog shows Kits' Loop sources, the agent also gets `agent/references/kits.md`: build trip
  pages from Loops over those sources. Kits' own blocks can be written through Blicks' MCP only
  from Blicks 2.1 (companion namespaces); 2.0 refuses them, so there the agent builds from Loops.
  With them listed, the guide's two single-trip recipes apply (Classic + sticky booking,
  Planner-first); `test/fixtures/kits-trip-page-*.json` are those recipes as written live.
- **`wp/sandbox/`** is mounted whole as the sandbox's mu-plugins: the preview helper, and `blicks-design-sandbox.php`, which
  turns on Blicks MCP access, allows application passwords over loopback http and writes the
  app's password to `wp-content/blicks-design-credentials.json`. It does nothing unless
  `BLICKS_DESIGN_SANDBOX` is defined, which only the app does.
- The only outside dependencies are the one-time WordPress download and, when no folder is
  named, the plugin download.

## A real site (optional)

Every real site connects through **Blicks Connect**. **Add a site** (or **Connect my site** on the
first-run welcome) walks through it in three steps, `src/ui/Setup.tsx`:

1. **Site.** The app reads the site's REST index without signing in (`POST /api/sites/check`,
   `src/daemon/connect.ts`) and stops with the reason if no WordPress answers there.
2. **Blicks Connect.** Skipped when it is active. Otherwise the step links the latest release zip
   and the site's Plugins → Upload screen, and checks again once it is activated.
3. **Connection.** A button opens Settings → Blicks Connect → Add connection on the site. The
   connection's username and password are pasted back, and the app checks them against
   Connect's endpoint before it saves them.

A site saved before Connect was required still opens, but its preview area explains that the live
preview needs Connect and opens the same steps for it. Adding the same address again signs the
saved site in anew, under the same id, so its chats keep their site.

The password goes to the macOS Keychain (service "Blicks Design"); `sites.json` holds only name,
URL and username. **Remove** deletes the entry and its Keychain item; pause or revoke the
connection itself on the site.

## Inline preview

A draft only renders for a signed-in user, and a browser will not send the site's login cookie
into a frame on another origin. So the app asks the site for a signed link that opens one post
for 15 minutes, and frames that.

Blicks hands these out itself (`GET /wp-json/blicks/v1/preview-link/<id>`, for an account that
can edit the post, while MCP access is on), so a site with a current Blicks 2 needs nothing
installed. A site connected through Blicks Connect gets them from Connect, part drafts included.
The sandbox uses its own helper in `wp/sandbox/`. Without any of these, the pane offers **Open
draft in browser** instead; everything else works.

## What the agent may do

`src/daemon/agent.ts` → `decide()`. Blicks MCP tools except create-page and set-post-status;
Read/Write/Edit/Glob/Grep inside the session's own folder; nothing else — no shell, no web. It
runs with none of your Claude Code settings, hooks, plugins or other MCP servers.

Its instructions are `agent/CLAUDE.md`, then `agent/references/spec.md` (the block JSON) and
`agent/references/mapping.md` (design to blocks, and the traps), read at launch.

## The site catalog

`src/daemon/catalog.ts`. Once per launch the daemon asks the site for its block list, design
system and every block's description, and gives the agent one deduplicated document (about
120 KB instead of 870 KB: each style control is defined once, each block lists only what it
lacks). The agent then skips those lookups and saves straight away — `blicks-update-post-layout`
validates on its own. Measured on the sandbox with one prompt, one run each: about 100 s and 12
tool calls before, 52 s and 2 calls after. Restart the app to refresh the catalog after changing
blocks.

## The self-check

`src/daemon/check.ts`, given to the agent as the `check-page` tool. After a save the agent calls
it once; it opens the draft in your installed Chrome (through `playwright-core`, headless — no
browser download) and returns:

- a full-page screenshot at 1280 and 390 wide, which the agent looks at;
- what a picture hides: sideways overflow, broken images, script errors;
- whether the block editor accepts every block as valid, with the path and reason for any it
  does not.

The agent fixes what it finds, at most two rounds, and says in its reply what the check showed.
The chip reads `looks clean · 2 screenshots` or `N problems · …`; hover it for the full report.
`· editor not checked` on the chip means the editor half did not run — the page render was still
checked. Screenshots are kept in `sessions/<id>/work/shots/`. One check takes about 11 s.

The editor half needs a signed-in browser, and the app has only an application password, which
signs REST requests in and nothing else. So it asks the site for a one-use link
(`GET /wp-json/blicks/v1/editor-link/<id>`), and its own headless Chrome opens that. Blicks hands
one out only while MCP access is on, only to an account that can edit the post, and never to one
of its MCP-only agent passwords. The link opens for 60 seconds, works once, names the account and
the post (so it cannot be pointed anywhere else), and the session it starts ends after an hour. A
site can switch the links off with the `blicks_mcp_editor_links` filter; the chip then reads
`· editor not checked`.

**Open in editor** never uses that link on a real site: it opens the normal edit URL in your own
browser, where you are signed in as yourself. Only the sandbox, which has no password to type,
signs your browser in on the way (`wp/sandbox/blicks-design-sandbox.php`).

## Looking at other pages

The agent can ask for a picture of a page other than the one it is building (`view-page`):

- **A page of the session's site**, by path — the home page, say, when asked to match it.
- **A public page elsewhere**, by full address, when you name one as a reference.

It gets a picture and the address it ended on, never the page's text or markup. The page is
opened in a fresh, signed-out browser window: no site password, no cookies, no downloads. A page
from elsewhere must be on the open web — an address on this computer or a private network is
refused, and so is anything such a page tries to load from one. Six pages a turn at most.

A picture can still carry words, and words on someone else's page can try to steer the agent.
Its rules tell it to treat them as content; it still holds write access to one draft, so name
references you trust.

## Point at a block

The pointer button above the preview turns on pointing: hover outlines the Blicks block under the
cursor, a click adds it to your next message as a chip, Escape leaves. Up to eight blocks ride
along with one message. The agent is told each block's `uniqueId` — the same id it sees in the
page's layout — its kind and its first words, so "make this bigger" has something to mean.

The page side is one script, printed only on a draft preview link, that answers only the window
framing it and only when that window is on this computer. On a real site Blicks Connect prints it
(`src/Preview/Picker.php` and `resources/picker.js` there, on its signed preview links only; a
site owner can turn it off with the `blicks_connect_preview_picker` filter). In the sandbox it is
`wp/sandbox/blicks-design-picker.php`. The app needs no flag to know a site offers it: it sends
`hello` when the preview loads and turns the pointer button on when the page answers `ready`.

## Variants

The versions button in the composer cycles 1 version → 2 variants → 3 variants. With more than
one, the request is built that many times at once, each on a private draft copy of the page, and
the copies show side by side in place of the preview. Each takes a different direction: the
request read directly, a bolder one, a quieter one.

- **Keep this** writes that copy's layout onto the session's page as one turn, so Undo works.
- **Discard all** leaves the page as it was.

Either way the copies go to the site's trash. Each variant is a side branch of the conversation:
it knows everything said so far, and what it did never joins the chat, only a short summary does.

Every variant is a full agent run, so three variants cost about three times one build.
Attachments are not carried into variants yet, and nothing else can be sent until the open
variants are kept or discarded (`src/daemon/variants.ts`, `src/ui/Variants.tsx`).

## Build from a screenshot

Paste a screenshot into the message box (⌘V), drop an image onto the chat, or use the paperclip,
then say "build this". The agent reads the picture, builds its layout in the site's own design
system, and after its usual check compares its result with the picture section by section and
fixes real layout differences, within the same two fix rounds as any turn.

A tall picture (more than 1.6 times as high as wide) is also cut, in the browser, into up to
eight overlapping screen-height pieces, so each section reaches the agent at a size it can read
(`src/ui/slices.ts`, `src/ui/attach.ts`). The chat shows the one file you sent, not the pieces.

It is a rebuild, not a copy: colours, fonts and spacing snap to the site's tokens; images become
empty placeholders (nothing is uploaded); carousels, tabs and toggles are built as their still
state. From your own mock-up it uses your words; from someone else's page, only the structure.
Not carried into variants yet.

## Headers, footers and templates

**New session** has three tabs at the top: **Page**, **Header or footer** and **Template**, each
with how many the site has. The middle tab lists the theme's template parts by area (headers,
footers, other parts) and opens on the first header. Both need a block theme and an account that
may edit the theme.

These have no draft. A session on one is marked **Live**: each write is on the site at once, on
every page that uses it, and Undo in the turns menu puts the earlier version back. So there is no
Publish, no Send to site and no variants here. The preview is a real page of the site: the home
page, or for the Pages, Single Posts and 404 templates a page that uses them.

On a real site these go through Blicks Connect: it drafts a header, footer or template as a
private variant and puts it live on Publish, for a connection with site design set to write. The
sandbox does the same with its own helper in `wp/sandbox/`. Without either, the session will not
open.

One that still comes from the theme's files is saved once as it stands when the session opens,
which is what the Site Editor does on its first save; its Reset there undoes it.

The theme's own blocks (site title, navigation, patterns, post content) reach the agent as fixed
markup: it can keep, move or drop each whole, not edit it. To restyle a header it rebuilds it in
Blicks blocks, with the menu written out as links rather than managed in WordPress menus, and
with no toggle menu on phones. The check looks at the front end only, not the Site Editor.

## Edits as patches

For a change to a page that already has content, the agent no longer writes the whole layout out
again. It calls the app's `edit-blocks` tool with only the changes, each naming a block by its
`uniqueId`: `set` a few attributes or style controls, `insert`, `move`, `remove` or `replace`
blocks. The app applies them to the page as saved and writes it through the site's Blicks, so
validation, the revision and undo are the same, and nothing is saved if any edit is refused
(`src/daemon/patch.ts`). A new page, or a rewrite of most of one, still goes whole.

The agent reads the page before it edits it, so the app keeps that read and `edit-blocks` starts
from it instead of asking the site for the same layout again. It is kept for the one turn, for
two minutes at most, and dropped at the first write; without it the tool reads the page itself.

Measured once in the sandbox on a 58-block page: adding a card and changing a grid took 58
seconds, changing one heading 42, each with a page check. Most of what is left is the model
starting up, reading the layout and the check, not the write.

## A model process that stays running

Starting Claude Code is the slow part of a short turn: about seven seconds of loading, signing in
and connecting to the site, before the model has read a word. So each session keeps one model
process running between turns (`LiveAgent` in `src/daemon/agent.ts`). It starts when the session
is opened in the app, ahead of the first message, and each message after that is handed to the
same process.

- At most two are kept, each about 250 MB; opening a third session lets the one left alone
  longest go. One left alone for ten minutes goes too. The next message starts a new one.
- Stop interrupts the turn and keeps the process. One that has not wound down in four seconds is
  let go instead.
- A process is made for one set of rules, catalog and password; when any of them changes, the
  next turn starts a fresh one.
- Variants do not use it: each is a side branch in a process of its own, as before.

Measured in the sandbox on a 62-block page, changing one heading: 17 seconds before, 9 to 10
with the process already running, 7 once `edit-blocks` also reuses the layout just read. The daemon's log has the timeline of every turn (`[turn …]`).

## A fresh conversation after a big build

Every model call reads the whole conversation again: each layout read, each screenshot looked at,
each page written. After a build from a mock-up that was 288,000 tokens a call in the sandbox,
against about 70,000 for the rules, catalog and tools alone. So when a turn ends with a call over
200,000 tokens (`FRESH_OVER` in `src/daemon/recap.ts`), the app closes that conversation and has a
new model process ready. The next message opens a new conversation with a recap: the last twelve
things the author asked and the agent answered, shortened, and the names of files attached
earlier. The page is not described; the agent reads it as saved.

What it buys is tokens, not seconds: the next call read 83,000 tokens instead of 288,000, and a
heading change took 9 to 10 seconds either way. What it costs is detail: the agent no longer has
the earlier layouts, pictures or its own reasoning, only the recap. Undo and the turn list are the
app's own and are not affected. Variants asked for as the first message after a fresh start get no
recap.

## Quick text edits

Changing a few words does not need the agent. Three ways, all showing in the page at once and
saving nothing until you press **Keep**:

- **Type in the page.** The text button above the preview (or a double-click) makes a heading,
  paragraph, list item or button label editable in place. Enter keeps it, Escape cancels.
- **Ask for a rewording.** Point at text, then say what you want ("shorter", "more formal"). A
  small fast model with no tools answers in a few seconds and the new wording is swapped into
  the page. Ask again for another. A request that is more than wording goes to the agent as usual.
- **Keep / Discard** above the page saves every unsaved edit as one turn, with one undo, or puts
  the page back.

Keep does not involve the agent either: the app reads the layout, changes those strings and
writes it back through the site's Blicks, so the write is validated and leaves a revision
(`src/daemon/quick.ts`).

Only plain wording is editable this way. Text with bold, a link or a line break inside it, and
text that comes from a Loop, the header or the theme, is marked "not plain text": ask in the chat.

What the app draws in the page (outlines, the "edited, not saved" tag) is one custom element,
`<blicks-design-layer>`, with a closed shadow root, laid over the page. The page's blocks are
never wrapped or restyled, so the preview stays what will be saved. It ships with the pointer, in
the same script.

## Send to a site

**Send to site…** copies the open page to another saved site as a new draft and opens a session
on it, so the next prompt carries on there. `src/daemon/send.ts`: the layout is read as block
JSON over the source site's MCP, checked with the receiving site's `blicks-validate-layout`, then
created with its `blicks-create-page`. The receiving site writes the markup itself, so token
slugs resolve to that site's design system. A refusal creates nothing and shows the first errors.
It never publishes and never changes an existing page.

Files do not travel: an image uploaded to the sandbox stays there, and the notice after sending
counts the links that still point at the old site. Blocks from another plugin are refused by
`create-page`.

## Where things live

| | |
|---|---|
| `src/daemon/` | `server.ts` (HTTP + SSE, loopback only, per-launch token), `sandbox.ts`, `agent.ts`, `events.ts`, `sessions.ts`, `sites.ts`, `wp.ts`, `trust.ts`, `catalog.ts`, `check.ts`, `send.ts`, `connect.ts` |
| `src/ui/` | Preact: `App`, `Chat`, `Preview`, `Dialogs` |
| `~/Library/Application Support/Blicks Design/` | `sandbox/wordpress/`, `sites.json`, `sessions/<id>/session.json`, `sessions/<id>/work/` |

## Known gaps

- Pages, template parts and templates; not posts. Classic themes have no parts or templates.
- The interface follows the Blicks UI design system and the system light or dark theme; there is
  no theme switch of its own. Its fonts (Instrument Sans, JetBrains Mono) are used when installed
  and fall back to the system's — the app loads nothing from the network.
- Icons are Material Symbols Rounded, inline. `node scripts/gen-symbols.mjs` regenerates
  `src/ui/symbols.gen.ts` when the list in that script changes (it fetches, so it is not part of
  the build).
- Pointing at a block needs the picker script in the page: the sandbox and Blicks Connect (from
  the release after 0.2.0) have it. On a site whose Connect is older, the pointer button stays off.
- Not built yet: showing the reference picture beside the result, taking the screenshot of an address for you, copying media along with a sent page, building from an Open Design template.

## Licence

Apache-2.0. See [`LICENSE`](../LICENSE). The sandbox's helpers in `wp/sandbox/` are GPL-2.0-or-later, as code that runs inside WordPress.
