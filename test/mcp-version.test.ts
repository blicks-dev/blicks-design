import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mcp } from '../src/daemon/catalog';

afterEach( () => vi.unstubAllGlobals() );

describe( 'the MCP client', () => {
	it( 'sends the protocol version the server agreed to on every call after initialize', async () => {
		const seen: Record<string, string>[] = [];
		vi.stubGlobal( 'fetch', vi.fn( async ( _url: string, init: RequestInit ) => {
			seen.push( init.headers as Record<string, string> );
			const { method } = JSON.parse( String( init.body ) );
			const result = 'initialize' === method ? { protocolVersion: '2025-11-25' } : { tools: [ { name: 'a' } ] };
			return new Response( JSON.stringify( { jsonrpc: '2.0', id: 1, result } ), { headers: { 'mcp-session-id': 's1' } } );
		} ) );
		const mcp = new Mcp( 'https://site.test/mcp', 'Bearer t' );
		await mcp.open();
		expect( await mcp.tools() ).toEqual( [ 'a' ] );
		expect( seen[ 0 ][ 'mcp-protocol-version' ] ).toBeUndefined();
		expect( seen[ 1 ] ).toMatchObject( { 'mcp-protocol-version': '2025-11-25', 'mcp-session-id': 's1' } );
	} );
} );
