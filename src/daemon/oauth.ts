import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, writeJson } from './sessions';

/**
 * Signing in to a site by approval instead of a pasted password: Blicks Connect's OAuth 2.1 with
 * PKCE. The app registers itself with the site once, opens the site's own approval screen in the
 * browser, and takes the code the site sends back to this computer for an access token and a
 * refresh token. The pair lives in the Keychain in place of a password (see `CREDENTIAL`), and the
 * access token is renewed before each use when it is close to running out.
 */

/** A credential that is a token pair, not a password, starts with this. */
const CREDENTIAL = 'oauth:';
/** Renewed when less than this is left: an agent's turn keeps the token it started with, and can run a while. */
const MARGIN_MS = 40 * 60 * 1000;
/** How long the author has to approve in the browser. */
const WAIT_MS = 10 * 60 * 1000;

type Server = { issuer: string; authorize: string; token: string; register: string; resource: string };
export type Tokens = { access: string; refresh: string; expires: number; client: string; token: string; resource: string };
export type ApproveStatus = { status: 'waiting' } | { status: 'done'; siteId: string } | { status: 'error'; error: string };
type Pending = { url: string; name: string; verifier: string; server: Server; client: string; redirect: string; expires: number; result: ApproveStatus };

export const isTokens = ( credential: string ): boolean => credential.startsWith( CREDENTIAL );
export const packTokens = ( tokens: Tokens ): string => CREDENTIAL + JSON.stringify( tokens );
export function unpackTokens( credential: string ): Tokens {
	return JSON.parse( credential.slice( CREDENTIAL.length ) ) as Tokens;
}

/** The Authorization header for a saved credential: a bearer token, or a username and password. */
export function authHeader( username: string, credential: string ): string {
	return isTokens( credential )
		? `Bearer ${ unpackTokens( credential ).access }`
		: 'Basic ' + Buffer.from( `${ username }:${ credential }` ).toString( 'base64' );
}

const b64url = ( buf: Buffer ) => buf.toString( 'base64' ).replace( /\+/g, '-' ).replace( /\//g, '_' ).replace( /=+$/, '' );

async function getJson( url: string ): Promise<Record<string, unknown>> {
	const res = await fetch( url, { headers: { accept: 'application/json' } } );
	if ( ! res.ok ) {
		throw new Error( `${ res.status } ${ res.statusText }` );
	}
	return await res.json() as Record<string, unknown>;
}

const trim = ( u: string ) => u.replace( /\/+$/, '' );

/** Is this address the site itself, or under it? `example.com/shop` is not `example.com/blog`. */
const within = ( at: string, site: string ) => trim( at ) === trim( site ) || trim( at ).startsWith( trim( site ) + '/' );

/**
 * The first discovery document that describes this site. On a subdirectory multisite the domain
 * root belongs to the main site, so ask under the site's own path first, and refuse an answer
 * that describes another site of the network.
 */
async function discover( base: string, name: string, ok: ( doc: Record<string, unknown> ) => boolean ): Promise<Record<string, unknown>> {
	const { origin, pathname } = new URL( base );
	const path = trim( pathname );
	const tries = [ ...( path ? [ `${ origin }${ path }/.well-known/${ name }`, `${ origin }/.well-known/${ name }${ path }` ] : [] ), `${ origin }/.well-known/${ name }` ];
	for ( const at of tries ) {
		const doc = await getJson( at ).catch( () => null );
		if ( doc && ok( doc ) ) {
			return doc;
		}
	}
	throw new Error( 'This site does not offer sign-in by approval. Use a username and password instead.' );
}

/**
 * Blicks Connect's own description of the site, read without the REST API. A site can keep its
 * REST index private (a login-only demo, a security plugin) while Blicks Connect still answers here.
 */
export async function connectResource( url: string ): Promise<{ title: string }> {
	const doc = await discover( url, 'oauth-protected-resource', ( d ) => within( String( d.resource ?? '' ), url ) && /\/blicks-connect\/mcp\/?$/.test( String( d.resource ?? '' ) ) );
	return { title: 'string' === typeof doc.resource_name ? doc.resource_name : '' };
}

/** Where the site signs apps in, read from its published metadata. */
export async function serverOf( url: string ): Promise<Server> {
	const resource = await discover( url, 'oauth-protected-resource', ( d ) => within( String( d.resource ?? '' ), url ) );
	const issuer = trim( String( ( resource.authorization_servers as string[] | undefined )?.[ 0 ] ?? url ) );
	if ( ! within( issuer, url ) && ! within( url, issuer ) ) {
		throw new Error( 'This site does not offer sign-in by approval. Use a username and password instead.' );
	}
	const meta = await discover( issuer, 'oauth-authorization-server', ( d ) => trim( String( d.issuer ?? '' ) ) === issuer );
	const server = {
		issuer,
		authorize: String( meta.authorization_endpoint ?? '' ),
		token: String( meta.token_endpoint ?? '' ),
		register: String( meta.registration_endpoint ?? '' ),
		resource: String( resource.resource ?? '' ),
	};
	// Every address must be on the site itself: the metadata is the site's word, not ours.
	for ( const at of [ server.authorize, server.token, server.register, server.resource ] ) {
		if ( ! at || new URL( at ).host !== new URL( url ).host ) {
			throw new Error( 'This site does not offer sign-in by approval. Use a username and password instead.' );
		}
	}
	return server;
}

/** The app's registration with each site, reused so the site does not collect copies of it. */
class Clients {
	private file = join( dataDir(), 'oauth-clients.json' );

	private all(): Record<string, string> {
		return existsSync( this.file ) ? JSON.parse( readFileSync( this.file, 'utf8' ) ) : {};
	}

	async idFor( server: Server, redirect: string, fresh = false ): Promise<string> {
		const key = `${ server.register } ${ redirect }`;
		const known = this.all()[ key ];
		if ( known && ! fresh ) {
			return known;
		}
		const res = await fetch( server.register, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify( {
				client_name: 'Blicks Design',
				redirect_uris: [ redirect ],
				grant_types: [ 'authorization_code', 'refresh_token' ],
				response_types: [ 'code' ],
				token_endpoint_auth_method: 'none',
			} ),
		} );
		const body = await res.json().catch( () => ( {} ) ) as Record<string, unknown>;
		if ( ! res.ok || 'string' !== typeof body.client_id ) {
			throw new Error( String( body.error_description ?? body.message ?? `The site refused to register the app (${ res.status }).` ) );
		}
		writeJson( this.file, { ...this.all(), [ key ]: body.client_id } );
		return body.client_id;
	}
}

async function tokenCall( server: Pick<Server, 'token' | 'resource'>, form: Record<string, string> ): Promise<Omit<Tokens, 'client' | 'token' | 'resource'>> {
	const res = await fetch( server.token, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
		body: new URLSearchParams( { ...form, resource: server.resource } ).toString(),
	} );
	const body = await res.json().catch( () => ( {} ) ) as Record<string, unknown>;
	if ( ! res.ok || 'string' !== typeof body.access_token ) {
		throw new Error( String( body.error_description ?? body.error ?? `The site refused the sign-in (${ res.status }).` ) );
	}
	return {
		access: body.access_token,
		refresh: String( body.refresh_token ?? form.refresh_token ?? '' ),
		expires: Date.now() + Number( body.expires_in ?? 3600 ) * 1000,
	};
}

/**
 * A credential that is good for a while yet: the same one, or one renewed with its refresh token.
 * `save` stores a renewed one, since the site may hand out a new refresh token each time.
 */
export async function fresh( credential: string, save: ( next: string ) => void ): Promise<string> {
	if ( ! isTokens( credential ) ) {
		return credential;
	}
	const now = unpackTokens( credential );
	if ( now.expires - Date.now() > MARGIN_MS ) {
		return credential;
	}
	const renewed = await tokenCall( { token: now.token, resource: now.resource }, { grant_type: 'refresh_token', refresh_token: now.refresh, client_id: now.client } )
		.catch( ( e ) => {
			throw new Error( `The approval for this site ran out (${ ( e as Error ).message }). Connect it again to approve the app once more.` );
		} );
	const next = packTokens( { ...now, ...renewed } );
	save( next );
	return next;
}

/** Approvals waiting in the browser. Each carries a one-time state, so only this app's own can finish. */
export class Approvals {
	private pending = new Map<string, Pending>();
	private clients = new Clients();

	constructor( private redirect: string ) {}

	/** Registers with the site when needed and returns the address of its approval screen. */
	async start( url: string, name: string ): Promise<{ state: string; authorizeUrl: string }> {
		this.sweep();
		const server = await serverOf( url );
		const client = await this.clients.idFor( server, this.redirect );
		const state = randomBytes( 24 ).toString( 'hex' );
		const verifier = b64url( randomBytes( 32 ) );
		const link = new URL( server.authorize );
		link.search = new URLSearchParams( {
			response_type: 'code',
			client_id: client,
			redirect_uri: this.redirect,
			state,
			code_challenge: b64url( createHash( 'sha256' ).update( verifier ).digest() ),
			code_challenge_method: 'S256',
			resource: server.resource,
		} ).toString();
		this.pending.set( state, { url, name, verifier, server, client, redirect: this.redirect, expires: Date.now() + WAIT_MS, result: { status: 'waiting' } } );
		return { state, authorizeUrl: link.toString() };
	}

	status( state: string ): ApproveStatus {
		const p = this.pending.get( state );
		return p ? p.result : { status: 'error', error: 'That approval is no longer waiting. Start again.' };
	}

	/**
	 * The site sending the browser back: the code is swapped for tokens. Null when the state is not
	 * one this app is waiting on, so a link from anywhere else does nothing.
	 */
	async finish( params: URLSearchParams ): Promise<{ url: string; name: string; credential: string; state: string } | null> {
		const state = params.get( 'state' ) ?? '';
		const p = this.pending.get( state );
		if ( ! p || 'waiting' !== p.result.status || Date.now() > p.expires ) {
			return null;
		}
		if ( params.get( 'error' ) ) {
			p.result = { status: 'error', error: 'access_denied' === params.get( 'error' ) ? 'The request was declined on the site.' : String( params.get( 'error_description' ) ?? params.get( 'error' ) ) };
			return null;
		}
		try {
			const got = await tokenCall( p.server, { grant_type: 'authorization_code', code: params.get( 'code' ) ?? '', redirect_uri: p.redirect, client_id: p.client, code_verifier: p.verifier } );
			return { url: p.url, name: p.name, state, credential: packTokens( { ...got, client: p.client, token: p.server.token, resource: p.server.resource } ) };
		} catch ( e ) {
			p.result = { status: 'error', error: ( e as Error ).message };
			return null;
		}
	}

	settle( state: string, result: ApproveStatus ): void {
		const p = this.pending.get( state );
		if ( p ) {
			p.result = result;
		}
	}

	private sweep(): void {
		for ( const [ state, p ] of this.pending ) {
			// Kept a while after it settles, so the app's next check still hears the answer.
			if ( Date.now() > p.expires + WAIT_MS ) {
				this.pending.delete( state );
			}
		}
	}
}
