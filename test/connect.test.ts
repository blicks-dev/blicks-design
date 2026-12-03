import { describe, expect, it } from 'vitest';
import { APP_ID, authorizeLink, Connector, readIndex, siteUrl } from '../src/daemon/connect';

describe( 'siteUrl', () => {
	it( 'adds https and drops the trailing slash', () => {
		expect( siteUrl( ' example.com/ ' ) ).toBe( 'https://example.com' );
		expect( siteUrl( 'http://127.0.0.1:4320' ) ).toBe( 'http://127.0.0.1:4320' );
		expect( siteUrl( 'https://example.com/blog/' ) ).toBe( 'https://example.com/blog' );
	} );
	it( 'refuses what is not a site', () => {
		expect( () => siteUrl( 'javascript://x' ) ).toThrow();
		expect( () => siteUrl( '' ) ).toThrow();
	} );
} );

describe( 'readIndex', () => {
	const index = {
		name: 'Demo',
		namespaces: [ 'wp/v2', 'blicks/v1', 'blicks' ],
		routes: { '/blicks/mcp': {}, '/wp/v2/pages': {} },
		authentication: { 'application-passwords': { endpoints: { authorization: 'https://example.com/wp-admin/authorize-application.php' } } },
	};
	it( 'reads what a ready site says', () => {
		expect( readIndex( 'https://example.com', index ) ).toEqual( {
			url: 'https://example.com', authorization: 'https://example.com/wp-admin/authorize-application.php', blicks: true, mcp: true, connect: false, title: 'Demo',
		} );
	} );
	it( 'sees Blicks Connect without Blicks', () => {
		expect( readIndex( 'https://example.com', { namespaces: [ 'wp/v2', 'blicks-connect' ], routes: { '/blicks-connect/mcp': {} } } ) ).toMatchObject( { blicks: false, mcp: false, connect: true } );
	} );
	it( 'sees Blicks with MCP off, and a site without Blicks', () => {
		expect( readIndex( 'https://example.com', { ...index, routes: {} } ) ).toMatchObject( { blicks: true, mcp: false } );
		expect( readIndex( 'https://example.com', { namespaces: [ 'wp/v2' ], routes: {} } ) ).toMatchObject( { blicks: false, mcp: false, authorization: null } );
	} );
	it( 'ignores an approval screen on another host', () => {
		const elsewhere = { ...index, authentication: { 'application-passwords': { endpoints: { authorization: 'https://evil.example/authorize' } } } };
		expect( readIndex( 'https://example.com', elsewhere ).authorization ).toBeNull();
	} );
} );

describe( 'authorizeLink', () => {
	it( 'names the app and the way back', () => {
		const link = new URL( authorizeLink( 'https://example.com/wp-admin/authorize-application.php', 'http://127.0.0.1:4319/connect/done?state=abc' ) );
		expect( link.searchParams.get( 'app_name' ) ).toBe( 'Blicks Design' );
		expect( link.searchParams.get( 'app_id' ) ).toBe( APP_ID );
		expect( link.searchParams.get( 'success_url' ) ).toBe( 'http://127.0.0.1:4319/connect/done?state=abc' );
	} );
} );

describe( 'Connector.claim', () => {
	// Reaches past `start()`, which needs a live site, to seed one waiting connection.
	const waiting = ( expires = Date.now() + 1000 ) => {
		const c = new Connector( ( s ) => `http://127.0.0.1:4319/connect/done?state=${ s }` );
		( c as unknown as { pending: Map<string, unknown> } ).pending.set( 'good', { url: 'https://example.com', name: 'Demo', expires, result: { status: 'waiting' } } );
		return c;
	};
	const back = ( q: string ) => new URLSearchParams( q );

	it( 'hands back the password for the connection it started', () => {
		expect( waiting().claim( 'good', back( 'site_url=https%3A%2F%2Fother.example&user_login=ana&password=abcd+efgh' ) ) )
			.toEqual( { url: 'https://example.com', name: 'Demo', username: 'ana', password: 'abcd efgh' } );
	} );
	it( 'gives nothing for an unknown secret', () => {
		expect( waiting().claim( 'guess', back( 'user_login=ana&password=x' ) ) ).toBeNull();
	} );
	it( 'gives nothing twice', () => {
		const c = waiting();
		c.claim( 'good', back( 'user_login=ana&password=x' ) );
		c.settle( 'good', { status: 'done', siteId: 's1' } );
		expect( c.claim( 'good', back( 'user_login=eve&password=y' ) ) ).toBeNull();
		expect( c.status( 'good' ) ).toEqual( { status: 'done', siteId: 's1' } );
	} );
	it( 'records a refusal', () => {
		const c = waiting();
		expect( c.claim( 'good', back( 'success=false' ) ) ).toBeNull();
		expect( c.status( 'good' ) ).toEqual( { status: 'rejected' } );
	} );
	it( 'gives nothing after it expired', () => {
		const c = waiting( Date.now() - 1 );
		expect( c.claim( 'good', back( 'user_login=ana&password=x' ) ) ).toBeNull();
		expect( c.status( 'good' ).status ).toBe( 'error' );
	} );
} );
