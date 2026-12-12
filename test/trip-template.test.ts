import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildsBlicks, layoutArgs, siteWide, tripTemplate, type Session, type TripTemplates } from '../src/shared/types';
import { firstPicks, templateStart } from '../src/ui/trip-mode';
import { decide, newHands, noteLayout } from '../src/daemon/agent';
import { keepSnapshot, listTripTemplates, noTemplates, readSnapshot, writeTemplate } from '../src/daemon/trip-template';
import { ruleSets } from '../src/daemon/rules';
import { patchPost } from '../src/daemon/patch';
import { blicksMcp, type Mcp } from '../src/daemon/catalog';

const TEMPLATE = 'blicks-kits//kits-single-trip-classic';
const session = ( more: Partial<Session> = {} ): Session => ( {
	id: '00000000-0000-0000-0000-000000000000', siteId: 'sandbox', postId: 0, restBase: 'templates', restId: TEMPLATE, previewWith: 42,
	title: 'Single trip', items: [], turns: [], createdAt: '', updatedAt: '', ...more,
} );
const page = session( { postId: 7, restBase: 'pages', restId: undefined, previewWith: undefined } );
const KITS_CATALOG = '"blicks-kits/trips"';

describe( 'Trip template mode state', () => {
	const found: TripTemplates = { templates: [ { id: TEMPLATE, title: 'Single trip — Classic', slug: 'kits-single-trip-classic' } ], trips: [ { id: 42, title: 'Everest' }, { id: 43, title: 'Annapurna' } ] };

	it( 'picks the first template and trip, and starts a template session from the picks', () => {
		expect( firstPicks( found ) ).toEqual( { template: TEMPLATE, trip: '42' } );
		expect( templateStart( found, { template: TEMPLATE, trip: '43' } ) ).toEqual( { input: { restBase: 'templates', restId: TEMPLATE, title: 'Single trip — Classic', previewWith: 43 } } );
	} );

	it( 'does not start without templates, a trip, or an answer from the site', () => {
		expect( templateStart( null, { template: '', trip: '' } ) ).toHaveProperty( 'error' );
		const none = { templates: [], trips: [], error: noTemplates( null ) };
		expect( templateStart( none, firstPicks( none ) ) ).toEqual( { error: none.error } );
		expect( templateStart( { ...found, trips: [] }, { template: TEMPLATE, trip: '' } ) ).toHaveProperty( 'error' );
	} );

	it( 'says why there are no templates: none opened, or no permission', () => {
		expect( noTemplates( null ) ).toMatch( /Blicks 2\.1.*Blicks Kits/ );
		expect( noTemplates( false ) ).toMatch( /edit_theme_options/ );
	} );

	it( 'lists templates and the site\'s trips, and explains an empty list', async () => {
		const mcp = {
			call: async ( name: string, args: { postType: string } ) => 'template' === args.postType
				? { posts: [ { id: TEMPLATE, title: 'Classic', slug: 'kits-single-trip-classic' } ] }
				: { posts: [ { id: 42, title: 'Everest' } ] },
			tools: async () => [ 'blicks-list-posts' ],
		} as unknown as Mcp;
		expect( await listTripTemplates( mcp, async () => true ) ).toEqual( { templates: [ { id: TEMPLATE, title: 'Classic', slug: 'kits-single-trip-classic' } ], trips: [ { id: 42, title: 'Everest' } ] } );
		const refused = { call: async () => ( { error: '"template" is not a post type you can work on here.' } ) } as unknown as Mcp;
		expect( ( await listTripTemplates( refused, async () => false ) ).error ).toBe( noTemplates( false ) );
	} );
} );

describe( 'A trip template as the session target', () => {
	it( 'is live, built with Blicks, and named by template and preview trip', () => {
		expect( tripTemplate( session() ) && siteWide( session() ) ).toBe( true );
		expect( buildsBlicks( { kind: 'connect', blicks: true }, session() ) ).toBe( true );
		expect( layoutArgs( session() ) ).toEqual( { template: TEMPLATE, previewWith: 42 } );
		expect( layoutArgs( page ) ).toEqual( { id: 7 } );
	} );

	it( 'writes only to its template, never to a post id', () => {
		const target = { postId: 0, template: TEMPLATE };
		expect( decide( 'mcp__blicks__blicks-update-post-layout', { template: TEMPLATE, previewWith: 42, blocks: [] }, '/w', target ).allow ).toBe( true );
		expect( decide( 'mcp__blicks__blicks-update-post-layout', { id: 42, blocks: [] }, '/w', target ).allow ).toBe( false );
		expect( decide( 'mcp__site__blicks-connect-blicks-update-post-layout', { template: 'theme//other', blocks: [] }, '/w', target ).allow ).toBe( false );
		expect( decide( 'mcp__site__blicks-connect-blicks-update-post-layout', { template: TEMPLATE, blocks: [] }, '/w', target ).allow ).toBe( true );
	} );

	it( 'keeps the template layout the agent read, for edit-blocks', () => {
		const hands = newHands( { check: vi.fn(), view: vi.fn(), offer: vi.fn() } );
		const read = ( input: Record<string, unknown> ) => {
			noteLayout( { type: 'assistant', message: { content: [ { type: 'tool_use', id: 'r1', name: 'mcp__blicks__blicks-get-post-layout', input } ] } }, hands, session() );
			noteLayout( { type: 'user', message: { content: [ { type: 'tool_result', tool_use_id: 'r1', content: JSON.stringify( { blocks: [ { name: 'blicks/box' } ] } ) } ] } }, hands, session() );
		};
		read( { id: 42 } ); // The preview trip's own page is not the template.
		expect( hands.seen.blocks ).toBeNull();
		read( { template: TEMPLATE, previewWith: 42 } );
		expect( hands.seen.blocks ).toEqual( [ { name: 'blicks/box' } ] );
	} );

	it( 'keeps what the template held before a turn, for undo, outside the agent\'s folder', () => {
		const work = join( mkdtempSync( join( tmpdir(), 'bd-tt-' ) ), 'work' );
		mkdirSync( work );
		expect( readSnapshot( work, 1 ) ).toBeNull();
		keepSnapshot( work, 1, [ { name: 'blicks/box', attributes: { tag: 'main' } } ] );
		expect( readSnapshot( work, 1 ) ).toEqual( [ { name: 'blicks/box', attributes: { tag: 'main' } } ] );
	} );
} );

describe( 'Trip template instructions', () => {
	it( 'are read in Trip template mode only', () => {
		expect( ruleSets( { kind: 'blicks' }, KITS_CATALOG, session() ) ).toEqual( [ 'blicks', 'kits', 'template' ] );
		expect( ruleSets( { kind: 'blicks' }, KITS_CATALOG, page ) ).toEqual( [ 'blicks', 'kits' ] );
		expect( ruleSets( { kind: 'blicks' }, KITS_CATALOG, session( { previewWith: undefined } ) ) ).toEqual( [ 'blicks', 'kits' ] );
		expect( ruleSets( { kind: 'connect', blicks: true }, KITS_CATALOG, session() ) ).toEqual( [ 'blicks', 'kits', 'template' ] );
	} );
} );

describe( 'Template writes on the wire', () => {
	afterEach( () => vi.unstubAllGlobals() );

	/** Answers the JSON-RPC calls a Blicks MCP client makes, keeping each request's body. */
	const stubSite = () => {
		const sent: { method: string; params: { name?: string; arguments?: Record<string, unknown> } }[] = [];
		vi.stubGlobal( 'fetch', async ( _url: string, init: RequestInit ) => {
			const rpc = JSON.parse( String( init.body ) );
			sent.push( rpc );
			const result = 'initialize' === rpc.method ? { protocolVersion: '2025-03-26' } : { content: [ { type: 'text', text: JSON.stringify( { written: true, revisionId: 0, blockCount: 1 } ) } ] };
			return new Response( JSON.stringify( { jsonrpc: '2.0', id: rpc.id, result } ), { headers: { 'content-type': 'application/json' } } );
		} );
		return sent;
	};
	const classic = JSON.parse( readFileSync( join( __dirname, 'fixtures', 'kits-trip-page-classic.json' ), 'utf8' ) ).blocks;
	const site = { url: 'http://127.0.0.1:1', username: 'admin', kind: 'blicks' as const, id: 'sandbox', name: 'Sandbox' };

	it( 'edit-blocks on a template sends template and previewWith', async () => {
		const sent = stubSite();
		const main = [ { name: 'blicks/box', attributes: { tag: 'main', uniqueId: 'm1' }, innerBlocks: classic } ];
		await patchPost( site, 'pw', layoutArgs( session() ), [ { op: 'set', id: 'm1', attributes: { anchor: 'trip' } } ], main );
		const write = sent.find( ( r ) => 'blicks-update-post-layout' === r.params?.name );
		expect( write?.params.arguments ).toMatchObject( { template: TEMPLATE, previewWith: 42 } );
		expect( write?.params.arguments ).not.toHaveProperty( 'id' );
		expect( JSON.stringify( write?.params.arguments?.blocks ) ).toContain( '"blicks-kits/trips"' );
	} );

	it( 'undo writes the kept blocks back with template and previewWith', async () => {
		const sent = stubSite();
		await writeTemplate( blicksMcp( site, 'pw' ), session(), classic );
		const write = sent.find( ( r ) => 'blicks-update-post-layout' === r.params?.name );
		expect( write?.params.arguments ).toEqual( { template: TEMPLATE, previewWith: 42, blocks: classic } );
	} );
} );

describe( 'the preview link a site gives', () => {
	it( 'stays on the site’s own origin, and nothing that is not a URL gets through', async () => {
		const { onOrigin } = await import( '../src/daemon/wp' );
		const site = 'http://wptravelengine.test';
		expect( onOrigin( 'http://wptravelengine.test/?page_id=7&preview=1', site ) ).toBe( 'http://wptravelengine.test/?page_id=7&preview=1' );
		expect( onOrigin( 'https://evil.example/steal?x=1', site ) ).toBe( 'http://wptravelengine.test/steal?x=1' );
		expect( onOrigin( 'javascript:alert(1)', site ) ).toBeNull();
		expect( onOrigin( 'data:text/html,<script>1</script>', site ) ).toBeNull();
		expect( onOrigin( 'not a url', site ) ).toBeNull();
		expect( onOrigin( '', site ) ).toBeNull();
	} );
} );
