import { afterEach, describe, expect, it, vi } from 'vitest';
import { authHeader, fresh, isTokens, packTokens, unpackTokens, type Tokens } from '../src/daemon/oauth';

const tokens = ( expiresIn: number ): Tokens => ( {
	access: 'acc', refresh: 'ref', expires: Date.now() + expiresIn, client: 'cl', token: 'https://site.test/wp-json/blicks-connect/oauth/token', resource: 'https://site.test/wp-json/blicks-connect/mcp',
} );

afterEach( () => vi.unstubAllGlobals() );

describe( 'a saved credential', () => {
	it( 'signs in with a password as Basic, and with approval tokens as Bearer', () => {
		expect( authHeader( 'ann', 'pw' ) ).toBe( `Basic ${ Buffer.from( 'ann:pw' ).toString( 'base64' ) }` );
		const packed = packTokens( tokens( 3_600_000 ) );
		expect( isTokens( packed ) ).toBe( true );
		expect( isTokens( 'pw' ) ).toBe( false );
		expect( unpackTokens( packed ).refresh ).toBe( 'ref' );
		expect( authHeader( '', packed ) ).toBe( 'Bearer acc' );
	} );

	it( 'is used as it is while the token has a while to run, and passwords never change', async () => {
		const save = vi.fn();
		const packed = packTokens( tokens( 3_600_000 ) );
		expect( await fresh( packed, save ) ).toBe( packed );
		expect( await fresh( 'pw', save ) ).toBe( 'pw' );
		expect( save ).not.toHaveBeenCalled();
	} );

	it( 'is renewed and saved when the token is close to running out', async () => {
		const fetch = vi.fn( async () => new Response( JSON.stringify( { access_token: 'new', refresh_token: 'ref2', expires_in: 3600 } ), { status: 200 } ) );
		vi.stubGlobal( 'fetch', fetch );
		const save = vi.fn();
		const next = unpackTokens( await fresh( packTokens( tokens( 60_000 ) ), save ) );
		expect( next ).toMatchObject( { access: 'new', refresh: 'ref2', client: 'cl' } );
		expect( save ).toHaveBeenCalledOnce();
		const sent = new URLSearchParams( String( ( fetch.mock.calls[ 0 ] as unknown[] )[ 1 ] && ( ( fetch.mock.calls[ 0 ] as unknown[] )[ 1 ] as RequestInit ).body ) );
		expect( Object.fromEntries( sent ) ).toMatchObject( { grant_type: 'refresh_token', refresh_token: 'ref', client_id: 'cl', resource: 'https://site.test/wp-json/blicks-connect/mcp' } );
	} );

	it( 'asks for a new approval when the renewal is refused', async () => {
		vi.stubGlobal( 'fetch', vi.fn( async () => new Response( JSON.stringify( { error: 'invalid_grant' } ), { status: 400 } ) ) );
		await expect( fresh( packTokens( tokens( 60_000 ) ), () => {} ) ).rejects.toThrow( /Connect it again/ );
	} );
} );

describe( 'finding where a site signs apps in', () => {
	const main = { resource: 'https://net.test/wp-json/blicks-connect/mcp', authorization_servers: [ 'https://net.test' ] };
	const shop = { resource: 'https://net.test/shop/wp-json/blicks-connect/mcp', authorization_servers: [ 'https://net.test/shop' ] };
	const meta = ( issuer: string ) => ( { issuer, authorization_endpoint: `${ issuer }/wp-json/blicks-connect/oauth/authorize`, token_endpoint: `${ issuer }/wp-json/blicks-connect/oauth/token`, registration_endpoint: `${ issuer }/wp-json/blicks-connect/oauth/register` } );
	const site = ( routes: Record<string, unknown> ) => vi.fn( async ( at: string ) => at in routes ? new Response( JSON.stringify( routes[ at ] ) ) : new Response( 'no', { status: 404 } ) );

	it( 'connects a subdirectory site, not the main site that answers at the domain root', async () => {
		vi.stubGlobal( 'fetch', site( {
			'https://net.test/.well-known/oauth-protected-resource': main,
			'https://net.test/.well-known/oauth-protected-resource/shop': main,
			'https://net.test/.well-known/oauth-authorization-server': meta( 'https://net.test' ),
			'https://net.test/shop/.well-known/oauth-protected-resource': shop,
			'https://net.test/shop/.well-known/oauth-authorization-server': meta( 'https://net.test/shop' ),
		} ) );
		const { serverOf } = await import( '../src/daemon/oauth' );
		const server = await serverOf( 'https://net.test/shop/' );
		expect( server.issuer ).toBe( 'https://net.test/shop' );
		expect( server.authorize ).toBe( 'https://net.test/shop/wp-json/blicks-connect/oauth/authorize' );
		expect( server.resource ).toBe( shop.resource );
	} );

	it( 'refuses when only the main site answers', async () => {
		vi.stubGlobal( 'fetch', site( {
			'https://net.test/.well-known/oauth-protected-resource': main,
			'https://net.test/.well-known/oauth-authorization-server': meta( 'https://net.test' ),
		} ) );
		const { serverOf } = await import( '../src/daemon/oauth' );
		await expect( serverOf( 'https://net.test/shop' ) ).rejects.toThrow( /does not offer sign-in by approval/ );
	} );

	it( 'still connects a site at a domain root', async () => {
		vi.stubGlobal( 'fetch', site( {
			'https://net.test/.well-known/oauth-protected-resource': main,
			'https://net.test/.well-known/oauth-authorization-server': meta( 'https://net.test' ),
		} ) );
		const { serverOf } = await import( '../src/daemon/oauth' );
		expect( ( await serverOf( 'https://net.test' ) ).issuer ).toBe( 'https://net.test' );
	} );
} );
