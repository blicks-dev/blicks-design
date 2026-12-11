import { describe, expect, it } from 'vitest';
import { readIndex, siteUrl } from '../src/daemon/connect';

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
