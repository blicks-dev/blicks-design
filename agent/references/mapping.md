# Design → blocks

## The usual mapping

| In the design | In Blicks |
|---|---|
| `<section>` band, full width, inner container | `blicks/section` with `sectionSpace: "none"`, `contentMaxWidth` = the design's **content** width + 32px, and `spacing.padding` top/bottom = the design's section padding, left/right = its gutter − 16px. The Section's inner box adds `1rem` each side (`--blicks-content-padding`). Example (container 1320 incl. a `clamp(16px, 4vw, 40px)` gutter, so 1240 content): `contentMaxWidth: "1272px"`, left/right `clamp(0px, 4vw - 16px, 24px)` |
| `display: grid; grid-template-columns: …` | `blicks/box` + `layout.display: grid`, `layout.gridColumns`, `layout.gapRow`/`gapColumn`, `layout.alignItems`; phones: `gridColumns` `tablet`/`mobile` = `1fr` |
| `display: flex` row, wrapping | `blicks/box` + `layout.display: flex`, `layout.flexWrap: wrap`, gaps |
| a vertical stack with a gap | `blicks/box` + `layout.display: grid` + `layout.gapRow` |
| card / panel / tile | `blicks/box` `kind: card` (or `panel`) + `colors.background`, `border.*`, `border.radius`, `spacing.padding`, `effects.boxShadow` |
| a whole card is a link | the card Box's `href` (not an `<a>` wrapper) |
| chip / tag / pill / badge | `blicks/box` `kind: badge`, `text` |
| `<hr>` | `blicks/box` `kind: divider` |
| big display headline | `blicks/heading` `level: 1` + `typography.role: display` (role values come from the kit) |
| eyebrow / kicker above a heading | `blicks/text` `tag: span` (or `p`) + `typography.textTransform`, `letterSpacing`, `fontSize: xs`, `colors.text` |
| a coloured word inside a heading | inline in `content`: `<mark style="background-color:rgba(0, 0, 0, 0);color:#B83119" class="has-inline-color">word</mark>` |
| lead paragraph | `blicks/text` `variant: lead` (+ `layout.maxWidth: 64ch`) |
| `<ul>` of features with icons | `blicks/list` `kind: icons`, item `icon` per row, `markerColour` |
| a row of facts ("12 travellers max · …") | `blicks/list` `kind: icons`, `arrange: row`, `gap: roomy` |
| buttons | `blicks/buttons` holding `blicks/button`s; the design's primary = `variant: default`, secondary = `outline` or `secondary`, text link = `link` |
| `<img>` | `blicks/image` with `aspectRatio` + `objectFit: cover` + `border.radius` |
| horizontal scroll rail of cards (common on phones) | an outer Box with `layout.overflowX: auto` (and `layout.scrollSnapType`), the Loop inside with `columns` the same at every size and a `layout.minWidth` per breakpoint so the cards keep their width; a negative right margin on the Box bleeds it to the screen edge |
| photo collage (one tall, two stacked) | grid Box `gridColumns: "1.25fr 1fr"`, gap; tall image `gridChild.rowSpan: "2"` **and** an `aspectRatio` that matches the column (see Traps) |
| image with text over it | `blicks/box` `kind: cover` (or `layers: true`) holding the image and a Box of text |
| full-bleed photo band (a hero) | Section `contentMaxWidth: "100%"`, `spacing.padding: 0`; the cover Box inside gets `spacing.margin` left/right `-1rem` to cancel the Section's inner padding, and its own inner Box carries the page's content width so the text lines up with the sections below |
| numbered steps / timeline / stepper | Over MCP: a grid Box of numbered cards, and say it is simplified — `blicks/steps` is refused there. In the editor: `blicks/steps` holding `blicks/step`s (each a Heading and a Text, or any blocks): `layout` `across`/`down`, `marker` `numbers`/`icons`/`dots`, `markerShape`, `join`, `line`, `gap`, `markerColour`. For progress, set `current` (and `status: true` for the "Done / Step 2 of 4 / Upcoming" line) **on Steps**; each Step's `state` and `status` follow from it, whatever you write on the Step |
| FAQ accordion | Box per question (no accordion block yet): question as Heading, answer as Text — say it is simplified |
| tabs, carousels, globes, split-flap boards, calculators, live finders with JS | no block: build the static state that reads best, and list it as simplified |
| contact / newsletter form | `blicks/form` with `blicks/field`s |

## Read the design's CSS, not just its look

When the author attaches a design as HTML, its sizes are in its CSS: the token file (spacing,
radius and type variables) and the section's own `<style>` block. Use those numbers: a gap of
`var(--s-8)` that resolves to `64px` is `64px`, not "about 60". From a screenshot, measure.

## Traps

- **The Section's inner padding.** See the first row above: without the +32px / −16px the content
  is 32px narrower than the design, and phone gutters double.
- **The theme styles plain text.** A `blicks/text` with no type set takes the theme's paragraph
  style (Twenty Twenty-Five: 22px, weight 300). Set `typography.fontSize`, `fontWeight` and
  `lineHeight` on the Text — or once on a Box around them; children inherit.
- **Type roles from a kit may not reach the page.** `display`, `lead`, `small` come from the kit;
  `h1`–`h6` and `body` are written into the theme's global styles only when Blicks' theme.json
  sync is on (off by default). Check a heading's computed size; if the theme's wins, use
  `typography.role: display` (or set the type on the block).
- **Theme margins inside layouts.** A Heading, Text or List inside a grid/row Box keeps the
  theme's margins (an h1 gets ~0.67em top and bottom) on top of the gap. Set `spacing.margin`
  `{ "top": "0", "bottom": "0" }` on each.
- **An image can't fill its grid cell's height.** `layout.height: 100%` sizes the figure, not the
  picture. Give the tall image an `aspectRatio` that matches: in a `1.25fr 1fr` collage with two
  `4/5` images stacked on the right, the left one is about `1/2`.
- **Two breakpoints only.** `tablet` (≤782px) and `mobile` (≤600px). A design that stacks at
  1023px stays two columns between 783 and 1023px; pick the closer breakpoint and say so.
- **A badge can't sit inside a sentence.** A Box is a block; inline chips become their own line.
- **WordPress curls quotes** (`you'd` → `you’d`) on the front end. Expected.
- **Fonts are not loaded by the kit.** A kit can name `"Bricolage Grotesque"`, but nothing installs
  it; the page falls back. Say so in your reply (fonts are installed separately, through the
  WordPress Font Library).
- **A save refuses a block it cannot write** (`reason: unsupported`), e.g. an image with a
  duotone filter. Leave it out or build it from other blocks.
- **A Blicks block can't be sent as `markup`.** Only another plugin's block.
- **Values replace the whole control.** `{"default":{"base":"64px","tablet":"48px"}}` — repeat
  `base` when you add `tablet`.
- **Check the catalog before guessing.** An option outside a block's `enum`, a control it doesn't list,
  an icon name that doesn't exist: all refused, with the right list in the message.
