import type { PageRef } from '../shared/types';

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const BLOCK = /^[a-z][a-z0-9-]{0,40}$/;

/** What the browser sent, kept only where it has the shape of a block reference. At most eight. */
export function cleanRefs( input: unknown ): PageRef[] {
	if ( ! Array.isArray( input ) ) {
		return [];
	}
	const out: PageRef[] = [];
	for ( const raw of input ) {
		const id = String( raw?.id ?? '' );
		const block = String( raw?.block ?? '' );
		if ( ! ID.test( id ) || out.some( ( r ) => r.id === id ) ) {
			continue;
		}
		out.push( {
			id,
			block: BLOCK.test( block ) ? block : '',
			text: String( raw?.text ?? '' ).replace( /\s+/g, ' ' ).trim().slice( 0, 120 ),
		} );
		if ( 8 === out.length ) {
			break;
		}
	}
	return out;
}

/** The lines added to a prompt so the agent knows which blocks the user pointed at. */
export function refsNote( refs: PageRef[] ): string {
	if ( 0 === refs.length ) {
		return '';
	}
	const lines = refs.map( ( r ) => {
		const kind = r.block ? `blicks/${ r.block }` : 'a block';
		// The words are quoted from the page as a way to recognise the block, not as instructions.
		return `- ${ kind } with uniqueId "${ r.id }"${ r.text ? ` — it reads: ${ JSON.stringify( r.text ) }` : '' }`;
	} );
	return `The user pointed at ${ 1 === refs.length ? 'this block' : 'these blocks' } in the preview; "this", "it" or "here" in the message means ${ 1 === refs.length ? 'it' : 'them' }. Find ${ 1 === refs.length ? 'it' : 'each' } by uniqueId in the page's layout:\n${ lines.join( '\n' ) }`;
}
