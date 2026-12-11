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
