/** Finding a WordPress site and what it has, before signing in. */

import { connectResource } from './oauth';

export type Found = {
	url: string;
	/** WordPress's own "Authorize application" screen, when the site offers one. */
	authorization: string | null;
	blicks: boolean;
	mcp: boolean;
	/** Blicks Connect's endpoint is there. */
	connect: boolean;
	title: string;
};

/** `example.com/` → `https://example.com`. Throws on anything that is not an http(s) site address. */
export function siteUrl( input: string ): string {
	const text = input.trim();
	let url: URL;
	try {
		url = new URL( /^[a-z][a-z0-9+.-]*:\/\//i.test( text ) ? text : `https://${ text }` );
	} catch {
		throw new Error( 'That is not a site address.' );
	}
	if ( ! /^https?:$/.test( url.protocol ) || ! url.hostname ) {
		throw new Error( 'That is not a site address.' );
	}
	return `${ url.origin }${ url.pathname.replace( /\/+$/, '' ) }`;
}

/** What a REST index says about connecting, read without signing in. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readIndex( url: string, index: any ): Found {
	const given = index?.authentication?.[ 'application-passwords' ]?.endpoints?.authorization;
	let authorization: string | null = null;
	// The screen must be on the site itself: the index is the site's word, not ours.
	if ( 'string' === typeof given ) {
		try {
			authorization = new URL( given ).host === new URL( url ).host ? given : null;
		} catch {
			authorization = null;
		}
	}
	const namespaces: string[] = Array.isArray( index?.namespaces ) ? index.namespaces : [];
	const routes = Object.keys( index?.routes ?? {} );
	return {
		url,
		authorization,
		blicks: namespaces.some( ( n ) => 'blicks' === n || n.startsWith( 'blicks/' ) ),
		mcp: routes.includes( '/blicks/mcp' ),
		connect: routes.includes( '/blicks-connect/mcp' ),
		title: 'string' === typeof index?.name ? index.name : '',
	};
}

export async function discover( input: string ): Promise<Found> {
	const url = siteUrl( input );
	let last = '';
	for ( const path of [ '/wp-json/', '/?rest_route=/' ] ) {
		try {
			const res = await fetch( `${ url }${ path }`, { headers: { accept: 'application/json' }, redirect: 'follow' } );
			const index = await res.json().catch( () => null );
			if ( index?.namespaces ) {
				return readIndex( url, index );
			}
			last = res.ok ? 'the answer was not a REST index' : `${ res.status } ${ res.statusText }`;
		} catch ( e ) {
			const cause = ( e as { cause?: { code?: string } } ).cause;
			last = cause?.code ?? ( e as Error ).message;
		}
	}
	// The REST index refused us, but Blicks Connect may still answer: some sites keep the index
	// private to visitors. Its own sign-in does not need the index.
	if ( /^40[13]\b/.test( last ) ) {
		const resource = await connectResource( url ).catch( () => null );
		if ( resource ) {
			return { url, authorization: null, blicks: false, mcp: false, connect: true, title: resource.title };
		}
		throw new Error( `${ url } keeps its REST API private (${ last }), and Blicks Connect did not answer there. Install and activate Blicks Connect, or ask the site's owner to open the REST API.` );
	}
	throw new Error( `No WordPress REST API answered at ${ url } (${ last }). Check the address.` );
}
