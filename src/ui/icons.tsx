import { SYMBOLS, type SymbolName } from './symbols.gen';

/** A Material Symbols Rounded glyph, inline. Decorative unless the button around it has no text. */
export function Icon( { name, small, spin }: { name: SymbolName; small?: boolean; spin?: boolean } ) {
	const [ box, path ] = SYMBOLS[ name ];
	return (
		<svg class={ `bd-ms${ small ? ' is-sm' : '' }${ spin ? ' is-spin' : '' }` } viewBox={ box } aria-hidden="true" focusable="false">
			<path d={ path } />
		</svg>
	);
}

/**
 * The Blicks symbol, as drawn in the Blicks design system (`blicks-symbol-color.svg` and its
 * reversed twin). The geometry is theirs, unchanged; the two fills switch with the theme in CSS.
 */
export function Logo() {
	return (
		<svg class="bd-logo" viewBox="0 0 180 180" aria-hidden="true" focusable="false">
			<rect x="20" y="20" width="100" height="40" />
			<rect x="20" y="70" width="80" height="40" />
			<rect x="20" y="120" width="110" height="40" />
			<rect class="bd-logo-dot" x="135" y="120" width="20" height="40" />
		</svg>
	);
}
