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
