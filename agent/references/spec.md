# The block JSON

What `blicks-update-post-layout` and `blicks-validate-layout` take. The site's own Blicks
validates it and writes the markup; you never write markup for a Blicks block.

## A layout

```json
{ "blocks": [ Block, Block, … ] }
```

The top-level blocks are the page, in order. One block:

```json
{
  "name": "blicks/box",
  "attributes": { "kind": "card", "tag": "article" },
  "blicks": { "<control id>": { "<slot>": { "<breakpoint>": value } } },
  "innerBlocks": [ … ]
}
```

- `attributes`: the block's own settings and wording (`content`, `level`, `kind`, `url`, `alt`…),
  as the site catalog lists them, with their allowed values (`enum`). Omit what you leave at default
  (a value equal to the default is dropped from the saved markup anyway).
- `blicks`: its style. Only controls the site catalog lists for that block. It may also sit inside
  `attributes` (as stored blocks have it); both are read the same.
- `innerBlocks`: children. Leave out `uniqueId` on a new block; the plugin assigns it. Keep the
  `uniqueId` of a block that is already on the page.
- **Another plugin's block** (core, or any other plugin) that is already on the page:
  `{ "name": "core/gallery", "markup": "<!-- wp:gallery … -->…<!-- /wp:gallery -->" }`, with the
  markup exactly as `blicks-get-post-layout` returned it. It can be kept, moved or left out, not
  created or edited.

## Value trees

`{ "<control>": { "<slot>": { "<breakpoint>": value } } }`

- **Slot**: `default`, or a state the block lists (`hover`, `focus`, `active`, `group` = its card
  hovered, `on`, `groupOn`, `play`, `reduced`), or a part (`before`, `after`, `after:hover`).
- **Breakpoint**: `base` (all widths), `tablet` (≤ 782px), `mobile` (≤ 600px). Maximum widths:
  `base` is the desktop value and the others override it downward.
- Most values: `{ "default": { "base": value } }`; responsive:
  `{ "default": { "base": "minmax(0, 6fr) minmax(0, 5fr)", "tablet": "1fr" } }`.
- **Sides** (`spacing.padding`, `spacing.margin`, `border.width/style/color`, `position.inset`):
  one value for all four, or `{ "top", "right", "bottom", "left" }` (missing sides are unset).
- **Corners** (`border.radius`): one value, or `{ "topLeft", "topRight", "bottomRight", "bottomLeft" }`.

## Tokens

The design system in the site catalog has two lists, both usable bare in a value:

- `engine`: the style engine's own slugs — colour `background foreground primary secondary muted
  accent card popover destructive border input ring` (+ `-foreground` pairs), spacing `0 px xs sm
  md lg xl 2xl 3xl 4xl`, radius `none sm md lg xl full`, fontSize `xs sm base lg xl 2xl 3xl 4xl`,
  shadow, leading `tight snug body loose`, width `prose content wide full`, transition, transform…
- `site`: this site's own (the theme's) — e.g. fontSize `small medium large`, spacing `20`–`80`,
  colour `base contrast accent-1`. The writer stores these as `var(--blicks-<category>-<slug>)`, as
  the editor does.

The values listed are this site's: pick by value, not by name (`4xl` may be only 2.25rem).

A literal is any CSS value the engine keeps: `24px`, `1.5rem`, `clamp(2.75rem, 1.5rem + 5.2vw,
5.75rem)`, `#B83119`, `minmax(0, 6fr) minmax(0, 5fr)`. A save or `blicks-validate-layout` says when one is dropped.

## Controls you will use most

| Control | Value |
|---|---|
| `layout.display` | `grid`, `flex`, `block`, `none` |
| `layout.gridColumns` | `repeat(3, minmax(0, 1fr))`, `1.25fr 1fr`, `1fr` |
| `layout.flexDirection` / `.flexWrap` / `.alignItems` / `.justifyContent` | CSS keywords |
| `layout.gapRow`, `layout.gapColumn` | spacing slug or length |
| `layout.maxWidth`, `layout.width`, `layout.minHeight` | width slug or length (`64ch`) |
| `layout.aspectRatio` | `4 / 3` (Image has its own `aspectRatio` attribute: `4/5`) |
| `gridChild.columnSpan`, `gridChild.rowSpan` | `"2"` |
| `spacing.padding`, `spacing.margin` | sides |
| `colors.background`, `colors.text` | colour slug or CSS colour |
| `border.width` / `.style` / `.color` / `.radius` | sides / corners |
| `typography.role` | `display h1 h2 h3 h4 h5 h6 body lead small caption code mono` |
| `typography.fontSize` / `.fontWeight` / `.lineHeight` / `.letterSpacing` / `.textWrap` | slug or CSS |
| `effects.boxShadow` | slug, `{ x, y, blur, spread, color }`, or layers |
| `effects.transform`, `effects.transition`, `effects.opacity` | slug or CSS |
| `background.layers` | list, top first: gradient / tint / image layers |
| `animation.name` + `.duration` / `.delay` / `.easing` | a keyframe from the design system |

The site catalog defines each control once, with its JSON Schema and examples, and says per block
which controls that block does not take. `blicks-describe-block` with a control id returns one
control's schema if the catalog is missing.

## Blocks

| Block | For | Key attributes |
|---|---|---|
| `blicks/section` | a full-width page band | `contentMaxWidth` (`1320px`), `sectionSpace` (`none sm md lg`), `surface` |
| `blicks/box` | every container | `kind` (`plain card panel cover badge divider spacer`), `tag`, `href`, `layers` |
| `blicks/heading` | h1–h6 | `level`, `content` (inline HTML allowed) |
| `blicks/text` | a paragraph or inline text | `content`, `tag` (`p span div blockquote pre`), `variant` (`lead`) |
| `blicks/list` + `blicks/list-item` | bullets, numbers, icon lists, feature rows | `kind`, `icon`, `arrange` (`stack row cols`), `gap`, `markerColour`, `look`; item `content`, `icon`, `state`, `desc` |
| `blicks/buttons` + `blicks/button` | actions | `text`, `url`, `variant` (`default secondary outline ghost link destructive`), `size`, `icon`, `iconPosition` |
| `blicks/image` | a picture | `url`, `alt`, `aspectRatio` (`4/5`), `objectFit`, `caption`, `eager` |
| `blicks/icon` | an icon | `icon` (Lucide name; the catalog lists them), `size` |
| `blicks/loop` | a repeated card over data | `source`, `sourceArgs`, `limit`, `layout`, `columns` |
| `blicks/steps` + `blicks/step` | how-it-works, timelines, steppers (the editor only: a save over MCP refuses them) | Steps: `layout`, `marker`, `current`, `status`, `markerShape`, `gap`; Step: `label`, `icon` (state follows Steps' `current`) |
| `blicks/form` + `blicks/field` | contact / sign-up forms | see the catalog |
| `blicks/dialog` | a modal, drawer or sheet | see the catalog |
