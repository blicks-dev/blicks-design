import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '../src/daemon/sessions';
import { decide } from '../src/daemon/agent';

const root = mkdtempSync( join( tmpdir(), 'blicks-design-' ) );
afterAll( () => rmSync( root, { recursive: true, force: true } ) );

describe( 'SessionStore', () => {
	const store = new SessionStore( root );

	it( 'saves a session and reads it back after a relaunch', () => {
		const made = store.create( { siteId: 's', postId: 12, restBase: 'pages', title: 'Landing' } );
		made.items.push( { kind: 'user', text: 'hello' } );
		made.turns.push( { n: 1, prompt: 'hello', revisionId: 9, blockCount: 3, at: 'now' } );
		made.sdkSessionId = 'sdk-1';
		store.save( made );

		const again = new SessionStore( root ).get( made.id );
		expect( again ).toMatchObject( { postId: 12, sdkSessionId: 'sdk-1', items: [ { kind: 'user', text: 'hello' } ] } );
		expect( again?.turns[ 0 ].revisionId ).toBe( 9 );
	} );

	it( 'lists sessions with their turn counts', () => {
		expect( store.list() ).toMatchObject( [ { title: 'Landing', turns: 1 } ] );
	} );

	it( 'refuses an id that is not a session id', () => {
		expect( store.get( '../../etc' ) ).toBeNull();
	} );
} );

describe( 'decide', () => {
	const work = '/tmp/work';
	it( 'allows Blicks MCP tools', () => {
		expect( decide( 'mcp__blicks__blicks-validate-layout', {}, work ).allow ).toBe( true );
		expect( decide( 'mcp__app__view-page', {}, work ).allow ).toBe( true );
		expect( decide( 'WebFetch', {}, work ).allow ).toBe( false );
	} );
	it( 'withholds publishing and page creation', () => {
		expect( decide( 'mcp__blicks__blicks-set-post-status', {}, work ).allow ).toBe( false );
		expect( decide( 'mcp__blicks__blicks-create-page', {}, work ).allow ).toBe( false );
	} );
	it( 'keeps file tools inside the working folder', () => {
		expect( decide( 'Write', { file_path: '/tmp/work/hero.json' }, work ).allow ).toBe( true );
		expect( decide( 'Read', { file_path: 'attachments/a.png' }, work ).allow ).toBe( true );
		expect( decide( 'Read', { file_path: '/tmp/work/../../etc/passwd' }, work ).allow ).toBe( false );
		expect( decide( 'Read', { file_path: '/tmp/workspace/x' }, work ).allow ).toBe( false );
	} );
	it( 'denies everything else', () => {
		expect( decide( 'Bash', { command: 'ls' }, work ).allow ).toBe( false );
	} );

	it( 'holds a Blicks Connect agent to the session\'s own post', () => {
		const page = { postId: 12 };
		const header = { postId: 40, restId: 'twentytwentyfive//header' };
		const c = ( n: string ) => `mcp__site__blicks-connect-${ n }`;
		expect( decide( c( 'content-update' ), { id: 12 }, work, page ).allow ).toBe( true );
		expect( decide( c( 'content-update' ), { id: 13 }, work, page ).allow ).toBe( false );
		expect( decide( c( 'content-update' ), { id: 40 }, work, header ).allow ).toBe( false );
		expect( decide( c( 'design-update-part' ), { id: 'twentytwentyfive//header' }, work, header ).allow ).toBe( true );
		expect( decide( c( 'design-update-part' ), { id: 'twentytwentyfive//footer' }, work, header ).allow ).toBe( false );
		expect( decide( c( 'design-update-part' ), { id: 'twentytwentyfive//header' }, work, page ).allow ).toBe( false );
		expect( decide( c( 'content-get' ), { id: 99 }, work, page ).allow ).toBe( true );
		for ( const withheld of [ 'content-set-status', 'content-create-draft', 'content-restore-revision', 'preview-editor-link', 'design-update-global-styles' ] ) {
			expect( decide( c( withheld ), { id: 12 }, work, page ).allow ).toBe( false );
		}
		expect( decide( 'mcp__other__tool', {}, work ).allow ).toBe( false );
	} );
} );
