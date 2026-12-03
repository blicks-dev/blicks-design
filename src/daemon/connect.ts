import { randomBytes } from 'node:crypto';

/**
 * Blicks Design's own id among a WordPress account's application passwords. Deliberately not one of
 * the ids Blicks gives its MCP agents: those passwords work on the MCP route only, and this app
 * also reads pages, restores revisions and publishes through the ordinary REST API.
 */
export const APP_ID = '6f2c1c0e-8a4b-4d57-9b3e-b1c5c4a70c19';
const APP_NAME = 'Blicks Design';
const LIFETIME = 10 * 60 * 1000;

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

export type ConnectStatus =
	| { status: 'waiting' }
	| { status: 'done'; siteId: string }
	| { status: 'rejected' }
	| { status: 'error'; error: string };

type Pending = { url: string; name: string; expires: number; result: ConnectStatus };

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

/** The link that opens the site's approval screen and brings the new password back to `back`. */
export function authorizeLink( authorization: string, back: string ): string {
	const link = new URL( authorization );
	link.searchParams.set( 'app_name', APP_NAME );
	link.searchParams.set( 'app_id', APP_ID );
	link.searchParams.set( 'success_url', back );
	return link.toString();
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
	throw new Error( `No WordPress REST API answered at ${ url } (${ last }). Check the address.` );
}

/**
 * Connections waiting for the author to approve them in the browser. Each has a one-time secret
 * in its return address, so only the approval this app started can hand a password back.
 */
export class Connector {
	private pending = new Map<string, Pending>();

	constructor( private back: ( state: string ) => string ) {}

	async start( input: string, name: string ): Promise<{ state: string; authorizeUrl: string; found: Found }> {
		const found = await discover( input );
		if ( ! found.mcp && found.connect ) {
			// WordPress's approval screen makes an ordinary password, which Blicks Connect's
			// endpoint refuses: its connections are made, with their access areas, on the site.
			throw new Error( `${ found.title || found.url } has Blicks Connect. On the site, open Settings → Blicks Connect, add a connection, then add the site here by hand with the username and password it shows.` );
		}
		if ( ! found.blicks ) {
			throw new Error( `${ found.title || found.url } is WordPress, but neither Blicks nor Blicks Connect is active there.` );
		}
		if ( ! found.mcp ) {
			throw new Error( 'Blicks is active there, but MCP access is off (or it is not Blicks 2). Turn it on under Blicks → Settings, then connect again.' );
		}
		if ( ! found.authorization ) {
			throw new Error( 'This site does not offer the approval screen (application passwords are off, or it is not on HTTPS). Enter an application password by hand instead.' );
		}
		for ( const [ key, p ] of this.pending ) {
			if ( p.expires < Date.now() ) {
				this.pending.delete( key );
			}
		}
		const state = randomBytes( 24 ).toString( 'hex' );
		this.pending.set( state, { url: found.url, name: name.trim() || found.title || new URL( found.url ).host, expires: Date.now() + LIFETIME, result: { status: 'waiting' } } );
		return { state, authorizeUrl: authorizeLink( found.authorization, this.back( state ) ), found };
	}

	status( state: string ): ConnectStatus {
		const p = this.pending.get( state );
		if ( ! p ) {
			return { status: 'error', error: 'That connection is no longer waiting. Start it again.' };
		}
		return p.expires < Date.now() && 'waiting' === p.result.status ? { status: 'error', error: 'It was not approved within 10 minutes. Start it again.' } : p.result;
	}

	/**
	 * The browser coming back from the site. Returns what to save, once, or null when there is
	 * nothing to save (unknown or used secret, expired, or the author said no).
	 */
	claim( state: string, query: URLSearchParams ): { url: string; name: string; username: string; password: string } | null {
		const p = this.pending.get( state );
		if ( ! p || 'waiting' !== p.result.status || p.expires < Date.now() ) {
			return null;
		}
		const username = query.get( 'user_login' ) ?? '';
		const password = query.get( 'password' ) ?? '';
		if ( 'false' === query.get( 'success' ) || ! username || ! password ) {
			p.result = { status: 'rejected' };
			return null;
		}
		return { url: p.url, name: p.name, username, password };
	}

	settle( state: string, result: ConnectStatus ): void {
		const p = this.pending.get( state );
		if ( p ) {
			p.result = result;
		}
	}
}
