import type { SandboxState, Site } from '../shared/types';
/** Words a request opens with that say nothing about what the page is. */
const FILLER = /^(?:(?:please|can you|could you|i want|i need|we need|make|build|create|design|add|write|me|us|a|an|the|new|short|simple|small|quick|basic|clean|nice|modern|single|one)\s+)+/i;

/**
 * A title for a new draft: what the page is, as WordPress will show it above the page. "A short
 * Opening hours page for a small café: …" reads "Opening hours"; "a landing page for a coffee
 * roaster" reads "Landing page". Never cut mid-phrase with an ellipsis.
 */
export function titleFrom( text: string ): string {
	// The first clause: before a colon, comma, full stop, dash or new line.
	const clause = text.replace( /\s+/g, ' ' ).trim().split( /[:.;,!?\n]| - | — /u )[ 0 ].trim().replace( FILLER, '' );
	// What comes before "page"/"section" names it ("Opening hours page" → "Opening hours"); a lone
	// kind of page keeps the word ("landing page" → "Landing page").
	const named = clause.match( /^(.+?)\s+(page|section|site|website)\b/i );
	let title = named ? ( named[ 1 ].trim().split( ' ' ).length > 1 ? named[ 1 ] : `${ named[ 1 ] } ${ named[ 2 ].toLowerCase() }` ) : clause.split( /\s+(?:for|with|that|which|to)\s+/i )[ 0 ];
	title = title.split( ' ' ).filter( Boolean ).slice( 0, 5 ).join( ' ' ).replace( /[.,;:!?'"]+$/, '' ).trim();
	if ( ! title ) {
		return 'Untitled page';
	}
	return title.charAt( 0 ).toUpperCase() + title.slice( 1 );
}

/** A title as WordPress sends it (`Ember &amp; Oak`), as text to show. Parsed inert: nothing in it runs. */
export function plainTitle( title: string ): string {
	if ( ! title.includes( '&' ) ) {
		return title;
	}
	return new DOMParser().parseFromString( title, 'text/html' ).documentElement.textContent ?? title;
}

/** How a site is named in a sentence: "the sandbox" for the built-in one, else its own name. */
export const placeName = ( site: Pick<Site, 'id' | 'name'> ): string => ( 'sandbox' === site.id ? 'the sandbox' : site.name );

/** A sandbox the author added, which can be removed, unlike the built-in one. */
export const isAddedSandbox = ( site: Pick<Site, 'id' | 'builtin'> ): boolean => !! site.builtin && 'sandbox' !== site.id;

/** A sandbox's state, in a badge. */
export const boxLabel = ( status: SandboxState[ 'status' ], installed = true ): string => ( { stopped: installed ? 'Not started' : 'Not set up', starting: installed ? 'Starting' : 'Setting up', ready: 'Ready', error: 'Failed' } )[ status ];

/** What a sandbox's badge says on hover. */
export const boxHint = ( box: SandboxState ): string => box.error || ( 'stopped' === box.status
	? ( false === box.installed ? 'Not set up yet. Start sets up its WordPress, which takes about a minute the first time.' : 'Stopped. Start it to build on it.' )
	: 'starting' === box.status ? 'Starting WordPress…' : '' );
