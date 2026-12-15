import type { SandboxState, Site } from '../shared/types';
/** A title for a new draft, from the first words of what was asked. */
export function titleFrom( text: string ): string {
	const words = text.replace( /\s+/g, ' ' ).trim().split( ' ' ).slice( 0, 6 ).join( ' ' ).replace( /[.,;:!?]+$/, '' );
	if ( ! words ) {
		return 'Untitled page';
	}
	return words.charAt( 0 ).toUpperCase() + words.slice( 1 ) + ( text.trim().split( /\s+/ ).length > 6 ? '…' : '' );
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
export const boxLabel = ( status: SandboxState[ 'status' ] ): string => ( { stopped: 'Not started', starting: 'Starting', ready: 'Ready', error: 'Failed' } )[ status ];
