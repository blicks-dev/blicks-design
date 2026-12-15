import { afterEach, describe, expect, it, vi } from 'vitest';
import { discover } from '../src/daemon/connect';

afterEach( () => vi.unstubAllGlobals() );

const site = ( routes: Record<string, [ number, unknown ]> ) => vi.fn( async ( at: string ) => {
	const [ status, body ] = routes[ at ] ?? [ 404, { code: 'rest_no_route' } ];
	return new Response( JSON.stringify( body ), { status } );
} );
const gate: [ number, unknown ] = [ 401, { code: 'blicks_demo_gate', message: 'This demo is not public yet.' } ];

describe( 'a site that keeps its REST index private', () => {
	it( 'is found through Blicks Connect when Blicks Connect answers', async () => {
		vi.stubGlobal( 'fetch', site( {
			'https://demo.test/wp-json/': gate,
			'https://demo.test/?rest_route=/': gate,
			'https://demo.test/.well-known/oauth-protected-resource': [ 200, { resource: 'https://demo.test/wp-json/blicks-connect/mcp', authorization_servers: [ 'https://demo.test' ], resource_name: 'Saltroad' } ],
		} ) );
		expect( await discover( 'https://demo.test' ) ).toMatchObject( { url: 'https://demo.test', connect: true, title: 'Saltroad' } );
	} );

	it( 'says the REST API is private, not that the address is wrong, when it does not', async () => {
		vi.stubGlobal( 'fetch', site( { 'https://demo.test/wp-json/': gate, 'https://demo.test/?rest_route=/': gate } ) );
		await expect( discover( 'https://demo.test' ) ).rejects.toThrow( /keeps its REST API private/ );
	} );
} );
