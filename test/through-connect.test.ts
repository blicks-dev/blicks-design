import { describe, expect, it } from 'vitest';
import { buildsBlicks } from '../src/shared/types';
import { connectName } from '../src/daemon/catalog';
import { decide } from '../src/daemon/agent';

describe( 'Blicks through Blicks Connect', () => {
	it( 'builds with Blicks on a Blicks site, and on a Connect site\'s pages when Blicks is active', () => {
		const page = { restBase: 'pages' };
		const header = { restBase: 'template-parts' };
		expect( buildsBlicks( { kind: 'blicks' }, header ) ).toBe( true );
		expect( buildsBlicks( {}, page ) ).toBe( true );
		expect( buildsBlicks( { kind: 'connect' }, page ) ).toBe( false );
		expect( buildsBlicks( { kind: 'connect', blicks: true }, page ) ).toBe( true );
		// Connect drafts headers, footers and templates as core markup.
		expect( buildsBlicks( { kind: 'connect', blicks: true }, header ) ).toBe( false );
		expect( buildsBlicks( { kind: 'connect', blicks: true } ) ).toBe( true );
	} );

	it( 'names Blicks tools as Connect offers them, and leaves Connect\'s own alone', () => {
		expect( connectName( 'blicks-get-post-layout' ) ).toBe( 'blicks-connect-blicks-get-post-layout' );
		expect( connectName( 'blicks-connect-content-get' ) ).toBe( 'blicks-connect-content-get' );
		expect( connectName( 'other' ) ).toBe( 'other' );
	} );

	it( 'lets the agent write the session\'s page only, and never publish or make pages', () => {
		const page = { postId: 81 };
		const tool = ( n: string ) => `mcp__site__blicks-connect-blicks-${ n }`;
		expect( decide( tool( 'update-post-layout' ), { id: 81 }, '/w', page ).allow ).toBe( true );
		expect( decide( tool( 'update-post-layout' ), { id: 82 }, '/w', page ).allow ).toBe( false );
		expect( decide( tool( 'update-post-layout' ), { id: 81 }, '/w', { postId: 81, restId: 'tt5//header' } ).allow ).toBe( false );
		expect( decide( tool( 'set-post-status' ), { id: 81, status: 'publish' }, '/w', page ).allow ).toBe( false );
		expect( decide( tool( 'create-page' ), { title: 'x' }, '/w', page ).allow ).toBe( false );
		expect( decide( tool( 'get-post-layout' ), { id: 5 }, '/w', page ).allow ).toBe( true );
	} );
} );
