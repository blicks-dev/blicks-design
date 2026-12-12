# Blicks Kits: trip pages

This site has Blicks Kits: travel data (trips, their facts, dates, prices, itinerary) that Blicks
Loops can show. The catalog's `blicks/loop` lists Kits' sources (`blicks-kits/trips` and others).

**A trip page shows a real trip, never typed-in trip data.** Even when asked for "dummy", "sample" or
"placeholder" content, pick a trip from `kits-list-trips` (or the Trips source) and build from the
Kits blocks and Trips Loop below, so dates, prices, itinerary and photos are the site's own and stay
bookable. Write your own words only where the trip has none (the intro, highlights, section
headings). Hand-written trip facts, dates or prices only when the site has no trips at all, and
say so. **Never promise for the operator**: no cancellation terms, refunds, "no hidden fees",
guarantees, group sizes or guide claims unless the trip's own data says them; leave trust points
out, or ask the author for theirs.

## Kits' own blocks: only when the catalog lists them

Kits registers blocks: the interactive and drawn parts. In a trip: `trip-info` (Trip info),
`trip-dates` (Check availability), `book-trip`, `price`, `gallery`, `itinerary`, `whats-included`,
`trip-map`. On a page: `trip-sections` (Trip section bar), and for an archive `trip-search`,
`trip-filters`, `trips-heading`. To give one an id to jump to, set `htmlAttributes [{"name":"id","value":"…"}]` — never `anchor` (the MCP refuses it). **When the site catalog lists
`blicks-kits/*` blocks** (Blicks 2.1 or later), write them like Blicks blocks and build a single trip
page from the recipes below. **When it does not** (Blicks 2.0), they are not Blicks blocks to the MCP:
you cannot create them, and a page that holds one cannot be written (`contains Blicks blocks`).
Build the same content from Loops as below, say the interactive part needs the Kits block, which
the author adds in the editor; when the page already holds Kits blocks, say you cannot change it
and stop.

## Combining Kits blocks: one job each

- **One price headline, one calendar, one booking per view.** `book-trip` card layouts already show
  the From price, a date step and the total: never put `price` or `trip-dates` in the same column
  or card. Use `price` where there is no booking card (a hero, a trip card); use `trip-dates` with
  the button layout of `book-trip`, or further down the page.
- **Don't restyle a Kits block's insides.** Their colours come from the design system; set the
  block's own options (layout, units, phone) and the box around it, not colours inside it.
- **No card around a card.** Trip info, Book this trip (card layouts), Price, Check availability
  and the Itinerary's side panel draw their own surface: put them straight on the section, never
  inside a `card` or `panel` Box.
- **Give the booking card room:** at least 340px wide; on phones it sits in the page flow.

## The trip-context rule

Everything about one trip sits inside **one Trips Loop that picks it**:

```json
{ "name": "blicks/loop", "attributes": { "source": "blicks-kits/trips", "sourceArgs": { "which": "pick", "trip": 101 }, "limit": 1, "layout": "list" }, "innerBlocks": [ … ] }
```

- `trip` is a trip id or slug: the trip the author names, else one from the list below.
- Inside its card, a block shows a trip field with a binding in `attributes.metadata`:
  `{ "bindings": { "content": { "source": "blicks/item", "args": { "key": "title" } } } }` (an
  Image binds `url` and `alt` the same way).
- A trip's lists are **Loops inside that card with `"source": "item"` and `"path"`**: `facts`,
  `departures`, `itinerary`, `includes`, `excludes`, `faq`, `reviews`, `gallery`. Any other
  source inside a card is refused (`nested-loop`), except a Trips Loop (`which: "related"`).
- Several sections of one trip (key facts, dates, days) go in that one card, one after another.

## Sources and their fields

| Source / list | What | Fields a card binds |
|---|---|---|
| `blicks-kits/trips` | trips; `sourceArgs.which`: `list` (default), `pick` (+ `trip`), `these`, `this` (on a trip page), `related` (trips sharing a destination or activity with the trip around it, or the page's) | `title`, `url`, `excerpt`, `overview`, `featured_image`, `featured_image_alt`, `price_label`, `was_price`, `discount_label`, `per_label`, `duration_label`, `group_label`, `destination`, `reviews_label`, `departure_label`, `seats_label` |
| list filters (`which: list`) | `show` all/featured/sale, `orderBy` featured/price/price-desc/next/rating/duration, `destination`, `activity`, `tripType` (slugs) | |
| `facts` (path) | key facts | `label`, `value`, `icon` |
| `departures` (path) | departure dates | `date_label`, `date_short`, `weekday`, `seats_label`, `status` (`few`, `full`), `price_label` |
| `includes`, `excludes`, `highlights` (path) | what the price covers, and not; the trip's highlights | `value` |
| `itinerary` (path) | days | `day`, `day_label`, `title`, `content`, `meals_label`, `accommodation`, `altitude_label`, `image`, `image_alt` |
| `faq` (path) | questions | `question`, `answer` |
| `reviews` (path), `blicks-kits/reviews` | reviews | `author`, `title`, `content`, `stars_label`, `date_label` |
| `gallery` (path) | photos | `url`, `thumb`, `alt` |
| `blicks-kits/places` | destinations, activities, trip types (`kind`) | `name`, `url`, `description`, `image`, `image_alt`, `trips_label` |

**`*_label` fields are finished phrases** ("From $1,899 / person", "10 Days / 9 Nights", "12
reviews"): never write words of your own before or after them ("From", "per person"). The
exception is `departure_label`, a bare date ("Sat, Dec 12"): give it a small label such as
"Next departure" so the reader knows what the date is. Many are
**empty** when the trip has nothing to say (`reviews_label`, `discount_label`, `was_price`,
`seats_label`, `group_label`): never give those an icon or separator of their own beside them,
or the icon shows alone; use them only as bare text, or leave them out.

A list of trips (cards) is a Trips Loop with `which: list` (or nothing) and a card that binds
`featured_image`, `title`, `duration_label`, `price_label` and links its Button to `url`. For a
**photo-strip card**, put `blicks-kits/gallery {layout film, aspect "4/3", captions false, open
none}` in place of the Image: the trip's photos as a swipe strip.

**Archive** (all trips): `trips-heading` (the count and what is filtered), `trip-filters` (`filters`
from `where what price days month within sale`; `look` `select`/`chips`/`list`; on a phone a sticky
Filters bar opens them in a drawer) beside a Trips Loop with `sourceArgs.follow: true`, which shows
what they choose; `trip-search` is a search box that leads there.

## Trips

In the app's sandbox the trips are Kits' demo trips: **101** Everest Base Camp Trek, **102**
Annapurna Circuit, **103** Kathmandu Food Walk, **104** Bhutan Cultural Tour, **105** Upper Mustang
Jeep Safari, **106** Chitwan Wildlife Safari. On a real site use the trip the author names; through
Blicks Connect, `blicks-connect-kits-list-trips` lists the site's trips with their ids.

## Single trip page

Two recipes; build one only when the catalog lists `blicks-kits/*` blocks. If the author has not
said, ask **which trip** and **which recipe**: **1 Classic + sticky booking** is the default (a
content-rich trip, read top to bottom, booking always in view); **3 Planner-first** suits a
date-driven trip with many fixed departures (the calendar and the booking open the page).

- **Trip context.** Everything sits in one Trips Loop (`limit 1`, `layout list`): `sourceArgs`
  `{"which":"this"}` in a trip template or on a trip, `{"which":"pick","trip":<id>}` on a normal
  page. A Kits block outside it has no trip and shows nothing. Wrap that Loop in a full-bleed
  `blicks/section` (`contentMaxWidth "100%"`, `sectionSpace "none"`) and give each band below it
  `contentMaxWidth "var(--wp--style--global--wide-size, 1200px)"`: a theme's content size is often
  ~650px. A Section takes no `layout.*` style; put a Box inside for columns and gaps.
- **Kits layouts.** Trip info: `passport` (default), `bento`, `effort`, `season`, `deck`,
  `classic`; each draws its facts with its own card, so write the inner blocks for that layout too
  (below). Options: `units` m/ft, `visuals` (bars, dials), `compact`, `seasons` (12 months of
  `best`/`monsoon`/`cold`/""), `questions` (strings for `effort`). Check availability: `show list`
  (Date list) or `month` (Calendar), `count`, `months`; its Date cards, Compact strip
  (`arrange strip`) and Table (`arrange table`) use other cards: leave those to the editor's
  variations. Gallery: `stage` (hero + rail), `mosaic`, `film`, `days` (by itinerary day), `video`
  (video first); `open` `inline`/`dialog` (full screen)/`none`; `tiles`, `aspect`. Price: `from`
  (From line: sale, was price, each traveller) or `table` (per traveller, totals the group); it
  follows the picked date. Itinerary, What's included, Trip map: the attribute alone (drawn on the
  server). Book this trip holds only its Button; `layout` `button`/`panel`/`accordion`/`form`/
  `summary`. Gallery, Price, Trip map and Trip section bar have no inner blocks.
- **Phones.** Grids drop to one column at `tablet`; recipe 1 puts the booking box first in the DOM
  with `gridChild.order` `2` → `0` at `tablet`, so on a phone it comes right after the key facts,
  and `position.type` `sticky` → `static`. `book-trip` `phone: "stick"` keeps a price bar at the
  bottom on phones while the button or card is off screen.
- **Blicks for the rest.** Kits for facts, dates, booking, price, gallery, itinerary, included,
  map and the section bar. FAQ, reviews and highlights are item Loops (`faq`: Loop
  `layout "accordion"` with `blicks/accordion-title` › heading + `blicks/accordion-panel` › text;
  `reviews`: grid of cards; `highlights`: icon + text bound to `value`). Badges (`blicks/box`
  `kind badge`, `text` bound), trust points (`blicks/list` `kind icons`), Buttons as CTAs. A jump
  target is a Section with `htmlAttributes [{"name":"id","value":"dates"}]` or a Kits block with the
  same `htmlAttributes` id. **Trip section bar** (`trip-sections`): `links [{label, target}]` (target = that id;
  empty = every Section with an id and an h2/h3), `sticky` (default true); use it, not a Box of
  ghost Buttons. Related trips: a Trips Loop `which related`, limit 3, inside the trip's card, its
  Section `htmlAttributes [{"name":"data-bk-needs-items","value":"1"}]` (leaves the page when
  empty; never `metadata.blicksKits`). Scroll reveal on a Box:
  `animation.name bl-rise`, `animation.timeline view()`, `animation.range entry 0% cover 25%`,
  `animation.fillMode both` (Blicks plays motion only when the visitor allows it). There is no Tabs
  block.

**In a trip template** (Trip template mode: "This session" names a template and a preview trip),
the recipes are the template's body: composition 1 is `kits-single-trip-classic`, composition 3
`kits-single-trip-planner`. The Trips Loop is `{"which":"this"}`, never `pick` with the preview
trip; it sits inside the template's `blicks/box` `tag: main`, between the header and footer parts.
Follow "Trip templates".

**The recipes are a skeleton, not a look.** They fix what must be on the page and the mechanics
(trip context, one booking, phone order). Section order after the hero, widths, backgrounds, image
treatment, type scale and each Kits block's layout are yours, chosen from the art direction
(CLAUDE.md, "Design direction"). Two trips built from the same recipe should not look alike. Reach
for the bolder Kits layouts when they suit the direction: Gallery `mosaic`/`film`/`days`, Trip info
`bento`/`deck`/`effort`, Itinerary `ascent`.

### Recipe 1: Classic + sticky booking

```
section (full bleed) › loop blicks-kits/trips
  section › box column
    box row › badge×3 (destination, duration_label, discount_label)
    heading h1 = title (4xl, 3xl on mobile) · text = reviews_label
    blicks-kits/gallery {layout stage, open dialog} (or mosaic)  [Kits]
    blicks-kits/trip-info {layout passport}                       [Kits]
  section › box grid "minmax(0, 1fr) 380px" → 1 column at tablet
    box aside card · sticky top 24px · order 2 (0 at tablet)
      blicks-kits/book-trip {layout panel, phone stick}          [Kits]
      (the panel already shows the From price and its own Date step: no price or trip-dates block beside it)
      list icons shield-check: trust points
    box main column · order 1
      box (reveal) › heading "About this trip" + text = overview
      box panel muted (reveal) › heading "Highlights" + loop item highlights (2 cols) › icon sunrise + text = value
      blicks-kits/itinerary {layout classic}                      [Kits]
      blicks-kits/whats-included {layout cols}                    [Kits]
      blicks-kits/trip-map (transit)                              [Kits]
      box (reveal) › heading "Before you book" + loop faq accordion
      box › heading "Reviews" + text = reviews_label + loop reviews (reveal)
  section (needs items) › heading "You might also like" + loop trips {which related} limit 3 › photo-strip card
```

### Recipe 3: Planner-first

```
section (full bleed) › loop blicks-kits/trips
  section › box grid 6fr 5fr → 1 column at tablet
    box column › badge×3 · h1 = title · text = excerpt · buttons: "Pick a date" #dates, "Day by day" #itinerary (outline)
    image = featured_image (4/3, radius xl, animation bl-zoom-in)
  section #dates, muted › box column
    heading "Pick your date"
    box grid 2 columns → 1 at tablet
      box card › blicks-kits/trip-dates {show month, months 4}  [Kits]
      box card › blicks-kits/book-trip {layout form, noDate ask} [Kits]
    steps across, labels: pick a date / pay the deposit / we confirm
  section › blicks-kits/trip-info {layout classic}               [Kits]
  blicks-kits/trip-sections {links: dates itinerary included map reviews} [Kits]
  section #itinerary › blicks-kits/itinerary {layout ascent}     [Kits]
  section #included, muted › blicks-kits/whats-included {layout value} [Kits]
  section #map › heading (reveal) + blicks-kits/trip-map {layout dates} [Kits]
  section #reviews › heading + text = reviews_label + loop reviews + heading "Questions" + loop faq accordion
  section (needs items) › heading "You might also like" + loop trips {which related} limit 3 › card
```

### Kits blocks' inner blocks

Write each Kits block with these `innerBlocks` (change a heading's `content` freely). A key lists
the layouts that share a tree. Check availability's Date list and Calendar keep the same Loop;
Itinerary and What's included keep theirs whatever the layout.

```json
{
	"trip-info passport|bento|effort|season|deck": [{"name":"blicks/heading","attributes":{"level":2,"content":"Trip info"}},{"name":"blicks/loop","attributes":{"source":"blicks-kits/facts","limit":50,"layout":"grid","columns":{"desktop":3,"tablet":2,"phone":2},"gap":"sm"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"column"}},"layout.alignItems":{"default":{"base":"start"}},"layout.gapRow":{"default":{"base":"2px"}},"spacing.padding":{"default":{"base":{"top":"9px","right":"0","bottom":"9px","left":"0"}}},"border.width":{"default":{"base":{"top":"1px","right":"0","bottom":"0","left":"0"}}},"border.style":{"default":{"base":"solid"}},"border.color":{"default":{"base":"border"}}},"attributes":{"kind":"plain","tag":"div"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"row"}},"layout.alignItems":{"default":{"base":"center"}},"layout.gapColumn":{"default":{"base":"6px"}}},"attributes":{"kind":"plain","tag":"div"},"innerBlocks":[{"name":"blicks/icon","blicks":{"colors.text":{"default":{"base":"muted-foreground"}},"flexChild.shrink":{"default":{"base":"0"}}},"attributes":{"icon":"circle-check","size":"14px"}},{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"12.5px"}},"colors.text":{"default":{"base":"muted-foreground"}}},"attributes":{"content":"Label","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"label"}}}}}}]},{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"15px"}},"typography.fontWeight":{"default":{"base":"600"}}},"attributes":{"content":"Value","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"value"}}}}}}]}]}],
	"trip-info classic": [{"name":"blicks/heading","attributes":{"level":2,"content":"Trip info"}},{"name":"blicks/loop","attributes":{"source":"blicks-kits/facts","limit":50,"layout":"list","gap":"sm"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"row"}},"layout.alignItems":{"default":{"base":"start"}},"layout.justifyContent":{"default":{"base":"space-between"}},"layout.gapColumn":{"default":{"base":"24px"}},"spacing.padding":{"default":{"base":{"top":"11px","right":"2px","bottom":"11px","left":"2px"}}},"border.width":{"default":{"base":{"top":"0","right":"0","bottom":"1px","left":"0"}}},"border.style":{"default":{"base":"solid"}},"border.color":{"default":{"base":"border"}}},"attributes":{"kind":"plain","tag":"div"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"row"}},"layout.alignItems":{"default":{"base":"center"}},"layout.gapColumn":{"default":{"base":"8px"}}},"attributes":{"kind":"plain","tag":"div"},"innerBlocks":[{"name":"blicks/icon","blicks":{"colors.text":{"default":{"base":"muted-foreground"}},"flexChild.shrink":{"default":{"base":"0"}}},"attributes":{"icon":"circle-check","size":"17px"}},{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"14px"}},"colors.text":{"default":{"base":"muted-foreground"}}},"attributes":{"content":"Label","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"label"}}}}}}]},{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"15px"}},"typography.fontWeight":{"default":{"base":"600"}},"typography.textAlign":{"default":{"base":"right"}}},"attributes":{"content":"Value","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"value"}}}}}}]}]}],
	"trip-dates": [{"name":"blicks/loop","attributes":{"source":"blicks-kits/departures","limit":24,"layout":"list","rules":[{"by":"blicks-kits/trip-dates","when":{"field":"seats_left","op":"lt","value":"6"},"then":[{"badge":"warn"}]},{"by":"blicks-kits/trip-dates","when":{"field":"status","op":"is","value":"full"},"then":[{"card":"muted"},{"badge":"danger"}]}],"emptyText":"Dates on request"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.group":{"default":{"base":"card"}},"colors.background":{"default":{"base":"muted"},"on":{"base":"background"}},"border.width":{"default":{"base":{"top":"2px","right":"2px","bottom":"2px","left":"2px"}}},"border.style":{"default":{"base":"solid"}},"border.color":{"default":{"base":"muted"},"on":{"base":"primary"}},"effects.cursor":{"default":{"base":"pointer"}},"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"row"}},"layout.alignItems":{"default":{"base":"center"}},"layout.justifyContent":{"default":{"base":"space-between"}},"layout.gapColumn":{"default":{"base":"sm"}},"spacing.padding":{"default":{"base":{"top":"10px","right":"14px","bottom":"10px","left":"14px"}}},"border.radius":{"default":{"base":{"topLeft":"12px","topRight":"12px","bottomRight":"12px","bottomLeft":"12px"}}},"colors.text":{"default":{"base":"foreground"},"on":{"base":"foreground"}}},"attributes":{"kind":"card","tag":"div"},"innerBlocks":[{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"15px"}},"typography.fontWeight":{"default":{"base":"700"}}},"attributes":{"content":"Date","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"date_label"}}}}}},{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"14px"}},"typography.fontWeight":{"default":{"base":"600"}},"colors.text":{"default":{"base":"primary"},"groupOn":{"base":"primary"}}},"attributes":{"content":"Price","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"price_label"}}}}}},{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"inline-flex"}},"layout.alignItems":{"default":{"base":"center"}},"border.radius":{"default":{"base":{"topLeft":"full","topRight":"full","bottomRight":"full","bottomLeft":"full"}}},"spacing.padding":{"default":{"base":{"top":"3px","right":"8px","bottom":"3px","left":"8px"}}},"typography.fontSize":{"default":{"base":"12px"}},"typography.fontWeight":{"default":{"base":"600"}}},"attributes":{"kind":"badge","text":"Seats","metadata":{"bindings":{"text":{"source":"blicks/item","args":{"key":"seats_label"}}}}}}]}]}],
	"book-trip": [{"name":"blicks/button","blicks":{"layout.width":{"default":{"base":"100%"}}},"attributes":{"text":"Book this trip","metadata":{"bindings":{"url":{"source":"blicks/item","args":{"key":"url"}}}}}}],
	"itinerary": [{"name":"blicks/heading","attributes":{"level":2,"content":"Itinerary"}},{"name":"blicks/loop","attributes":{"source":"blicks-kits/days","limit":50,"layout":"list"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"column"}},"layout.gapRow":{"default":{"base":"sm"}}},"attributes":{"kind":"plain","tag":"div"},"innerBlocks":[{"name":"blicks/text","blicks":{"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}},"typography.fontSize":{"default":{"base":"16px"}},"typography.lineHeight":{"default":{"base":"1.6"}},"layout.maxWidth":{"default":{"base":"68ch"}}},"attributes":{"content":"What the day holds.","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"content"}}}}}},{"name":"blicks/image","blicks":{"border.radius":{"default":{"base":{"topLeft":"md","topRight":"md","bottomRight":"md","bottomLeft":"md"}}},"layout.maxWidth":{"default":{"base":"420px"}}},"attributes":{"aspectRatio":"4/3","metadata":{"bindings":{"url":{"source":"blicks/item","args":{"key":"image"}},"alt":{"source":"blicks/item","args":{"key":"image_alt"}}}}}}]}]}],
	"whats-included": [{"name":"blicks/heading","attributes":{"level":2,"content":"What’s included"}},{"name":"blicks/loop","attributes":{"source":"blicks-kits/lines","limit":50,"layout":"list","gap":"sm"},"innerBlocks":[{"name":"blicks/box","blicks":{"layout.display":{"default":{"base":"flex"}},"layout.flexDirection":{"default":{"base":"row"}},"layout.alignItems":{"default":{"base":"start"}},"layout.gapColumn":{"default":{"base":"xs"}},"layout.gapRow":{"default":{"base":"xs"}},"spacing.padding":{"default":{"base":{"top":"4px","right":"0","bottom":"4px","left":"0"}}}},"attributes":{"kind":"plain","tag":"div"},"innerBlocks":[{"name":"blicks/icon","blicks":{"colors.text":{"default":{"base":"primary"}},"flexChild.shrink":{"default":{"base":"0"}}},"attributes":{"icon":"circle-check","size":"18px"}},{"name":"blicks/text","blicks":{"typography.fontSize":{"default":{"base":"15px"}},"spacing.margin":{"default":{"base":{"top":"0","right":"0","bottom":"0","left":"0"}}}},"attributes":{"content":"A line","metadata":{"bindings":{"content":{"source":"blicks/item","args":{"key":"text"}}}}}}]}]}]
}
```

(The full trees, checked on a live sandbox, are the app's test fixtures
`kits-trip-page-classic.json` and `kits-trip-page-planner.json`.)

## Example: one trip, its key facts and its dates

```json
{
	"blocks": [
		{
			"name": "blicks/loop",
			"attributes": { "source": "blicks-kits/trips", "sourceArgs": { "which": "pick", "trip": 101 }, "limit": 1, "layout": "list" },
			"innerBlocks": [
				{
					"name": "blicks/box",
					"blicks": { "layout.gapRow": { "default": { "base": "lg" } } },
					"innerBlocks": [
						{ "name": "blicks/heading", "attributes": { "level": 1, "content": "Trip name", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "title" } } } } } },
						{ "name": "blicks/text", "attributes": { "content": "Duration", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "duration_label" } } } } } },
						{ "name": "blicks/heading", "attributes": { "level": 2, "content": "Trip info" } },
						{
							"name": "blicks/loop",
							"attributes": { "source": "item", "path": "facts", "limit": 50, "columns": { "desktop": 3, "tablet": 2, "phone": 2 }, "gap": "sm" },
							"innerBlocks": [
								{
									"name": "blicks/box",
									"attributes": { "kind": "card" },
									"innerBlocks": [
										{ "name": "blicks/text", "attributes": { "content": "Label", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "label" } } } } }, "blicks": { "colors.text": { "default": { "base": "muted-foreground" } }, "spacing.margin": { "default": { "base": { "top": "0", "bottom": "0" } } } } },
										{ "name": "blicks/text", "attributes": { "content": "Value", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "value" } } } } }, "blicks": { "typography.fontWeight": { "default": { "base": "600" } }, "spacing.margin": { "default": { "base": { "top": "0", "bottom": "0" } } } } }
									]
								}
							]
						},
						{ "name": "blicks/heading", "attributes": { "level": 2, "content": "Check availability" } },
						{
							"name": "blicks/loop",
							"attributes": { "source": "item", "path": "departures", "limit": 6, "layout": "list", "emptyText": "Dates on request" },
							"innerBlocks": [
								{
									"name": "blicks/box",
									"attributes": { "kind": "card" },
									"blicks": { "layout.display": { "default": { "base": "flex" } }, "layout.flexDirection": { "default": { "base": "row" } }, "layout.justifyContent": { "default": { "base": "space-between" } }, "layout.gapColumn": { "default": { "base": "md" } } },
									"innerBlocks": [
										{ "name": "blicks/text", "attributes": { "content": "Date", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "date_label" } } } } }, "blicks": { "spacing.margin": { "default": { "base": { "top": "0", "bottom": "0" } } } } },
										{ "name": "blicks/text", "attributes": { "content": "Seats", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "seats_label" } } } } }, "blicks": { "spacing.margin": { "default": { "base": { "top": "0", "bottom": "0" } } } } },
										{ "name": "blicks/text", "attributes": { "content": "Price", "metadata": { "bindings": { "content": { "source": "blicks/item", "args": { "key": "price_label" } } } } }, "blicks": { "typography.fontWeight": { "default": { "base": "700" } }, "spacing.margin": { "default": { "base": { "top": "0", "bottom": "0" } } } } }
									]
								}
							]
						}
					]
				}
			]
		}
	]
}
```
