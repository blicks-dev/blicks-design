/** The longest side a picture is sent at: beyond it the agent's view of it is shrunk anyway. */
export const MAX_SIDE = 1568;
export const MAX_SLICES = 8;

export type Slice = { y: number; h: number };

/**
 * Where to cut a tall picture so each piece can be read at full size. A full-page screenshot sent
 * whole is shrunk until its text is a blur; cut into screen-height pieces, each section is legible.
 * Pieces overlap a little, so nothing sitting on a cut is lost. Empty for a picture that is not tall.
 */
export function slicePlan( width: number, height: number ): Slice[] {
	if ( ! ( width > 0 && height > 0 ) || height <= width * 1.6 ) {
		return [];
	}
	let size = Math.round( width * 1.2 );
	const overlap = Math.round( size * 0.08 );
	let step = size - overlap;
	let count = Math.ceil( ( height - overlap ) / step );
	if ( count > MAX_SLICES ) {
		count = MAX_SLICES;
		step = Math.ceil( ( height - overlap ) / count );
		size = step + overlap;
	}
	return Array.from( { length: count }, ( _, i ) => ( { y: i * step, h: Math.min( size, height - i * step ) } ) );
}

/** `home.png`, piece 2 of 5 → `home-part-2-of-5.jpg`. */
export function sliceName( name: string, n: number, of: number ): string {
	return `${ name.replace( /\.[^.]+$/, '' ) }-part-${ n }-of-${ of }.jpg`;
}

export const isSlice = ( name: string ): boolean => /-part-\d+-of-\d+\.jpg$/.test( name );

/** A pasted picture arrives as `image.png` every time; two of them must not overwrite each other. */
export function uniqueName( name: string, taken: string[] ): string {
	if ( ! taken.includes( name ) ) {
		return name;
	}
	const dot = name.lastIndexOf( '.' );
	const [ stem, ext ] = dot > 0 ? [ name.slice( 0, dot ), name.slice( dot ) ] : [ name, '' ];
	let n = 2;
	while ( taken.includes( `${ stem }-${ n }${ ext }` ) ) {
		n++;
	}
	return `${ stem }-${ n }${ ext }`;
}
