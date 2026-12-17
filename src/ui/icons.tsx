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
 * The Blicks Design mark, as on design.blicks.dev and the Mac app's icon: a blue tile with a
 * block and a pointer. Its colours are its own, the same in light and dark.
 */
export function Logo() {
	return (
		<svg class="bd-logo" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
			<defs><linearGradient id="bd-logo-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b4dff" /><stop offset="1" stop-color="#0020c4" /></linearGradient></defs>
			<rect width="64" height="64" rx="16" fill="url(#bd-logo-g)" />
			<rect x="14" y="14" width="22" height="22" rx="5" fill="#fff" opacity=".35" />
			<path d="M27 24l22 13-9.5 2.2L35 48z" fill="#fff" stroke="#0020c4" stroke-width="2" stroke-linejoin="round" />
		</svg>
	);
}
