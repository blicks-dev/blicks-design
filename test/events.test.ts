import { describe, expect, it } from 'vitest';
import { EventMapper, dig, summarise } from '../src/daemon/events';

const toolUse = ( id: string, name: string ) => ( { type: 'assistant', parent_tool_use_id: null, message: { content: [ { type: 'tool_use', id, name, input: {} } ] } } );
const toolResult = ( id: string, payload: unknown, is_error = false ) => ( {
	type: 'user', parent_tool_use_id: null,
	message: { content: [ { type: 'tool_result', tool_use_id: id, is_error, content: [ { type: 'text', text: 'string' === typeof payload ? payload : JSON.stringify( payload ) } ] } ] },
} );

describe( 'EventMapper', () => {
	it( 'reports the session id from init', () => {
		expect( new EventMapper().map( { type: 'system', subtype: 'init', session_id: 'abc' } ) ).toEqual( [ { t: 'session', sdkSessionId: 'abc' } ] );
	} );

	it( 'streams text deltas and ignores other stream events', () => {
		const m = new EventMapper();
		expect( m.map( { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } } ) ).toEqual( [ { t: 'text', delta: 'Hi' } ] );
		expect( m.map( { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } } } ) ).toEqual( [] );
	} );

	it( 'shows a tool call when the model starts writing it, counts its blocks, and shows it once', () => {
		const m = new EventMapper();
		const ev = ( event: unknown ) => m.map( { type: 'stream_event', parent_tool_use_id: null, event } );
		expect( ev( { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't9', name: 'mcp__blicks__blicks-update-post-layout', input: {} } } ) )
			.toEqual( [ { t: 'tool', id: 't9', name: 'update-post-layout' } ] );
		const delta = ( partial_json: string ) => ev( { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } } );
		expect( delta( '{"blocks":[{"name":"blicks/sec' ) ).toEqual( [] );
		// The name split across two deltas counts once, when it completes.
		expect( delta( 'tion","innerBlocks":[{"name": "blicks-kits/trip-info"}' ) )
			.toEqual( [ { t: 'tool_progress', id: 't9', summary: 'writing · 2 blocks' } ] );
		expect( delta( ',{"attributes":{"x":1}}' ) ).toEqual( [] );
		ev( { type: 'content_block_stop', index: 1 } );
		expect( delta( '{"name":"blicks/text"}' ) ).toEqual( [] ); // After its block stops, a call is not tracked.
		expect( m.map( toolUse( 't9', 'mcp__blicks__blicks-update-post-layout' ) ) ).toEqual( [] ); // The full message does not show it again.
	} );

	it( 'strips the MCP prefix from tool names', () => {
		expect( new EventMapper().map( toolUse( 't1', 'mcp__blicks__blicks-validate-layout' ) ) ).toEqual( [ { t: 'tool', id: 't1', name: 'validate-layout' } ] );
	} );

	it( 'summarises a validation with errors', () => {
		const m = new EventMapper();
		m.map( toolUse( 't1', 'mcp__blicks__blicks-validate-layout' ) );
		expect( m.map( toolResult( 't1', { valid: false, errors: [ {}, {}, {} ] } ) ) ).toEqual( [ { t: 'tool_result', id: 't1', ok: true, summary: '3 errors' } ] );
	} );

	it( 'reports a write with its revision, even when the adapter nests the result', () => {
		const m = new EventMapper();
		m.map( toolUse( 't2', 'mcp__blicks__blicks-update-post-layout' ) );
		const [ event ] = m.map( toolResult( 't2', { structuredContent: { id: 5, written: true, blockCount: 43, revisionId: 918 } } ) );
		expect( event ).toEqual( { t: 'tool_result', id: 't2', ok: true, summary: '43 blocks · rev 918', wrote: { revisionId: 918, blockCount: 43 } } );
	} );

	it( 'records a Blicks write made through Blicks Connect for undo', () => {
		const m = new EventMapper();
		expect( m.map( toolUse( 't8', 'mcp__site__blicks-connect-blicks-update-post-layout' ) ) ).toEqual( [ { t: 'tool', id: 't8', name: 'update-post-layout' } ] );
		const [ event ] = m.map( toolResult( 't8', { id: 5, written: true, blockCount: 12, revisionId: 77 } ) );
		expect( event ).toMatchObject( { wrote: { revisionId: 77, blockCount: 12 } } );
	} );

	it( 'records a Blicks Connect write for undo', () => {
		const m = new EventMapper();
		m.map( toolUse( 't9', 'mcp__site__blicks-connect-content-update' ) );
		const [ event ] = m.map( toolResult( 't9', { structuredContent: { id: 5, revisionId: 77, blocks: 12, note: null } } ) );
		expect( event ).toEqual( { t: 'tool_result', id: 't9', ok: true, summary: '12 blocks · rev 77', wrote: { revisionId: 77, blockCount: 12 } } );
	} );

	it( 'does not record a Connect read as a write', () => {
		const m = new EventMapper();
		m.map( toolUse( 't10', 'mcp__site__blicks-connect-content-get' ) );
		const [ event ] = m.map( toolResult( 't10', { structuredContent: { id: 5, blocks: 12, content: '' } } ) );
		expect( event ).not.toHaveProperty( 'wrote' );
	} );

	it( 'does not report a write when the tool failed', () => {
		const m = new EventMapper();
		m.map( toolUse( 't3', 'mcp__blicks__blicks-update-post-layout' ) );
		const [ event ] = m.map( toolResult( 't3', 'Revisions are turned off for this post.', true ) );
		expect( event ).toMatchObject( { ok: false, summary: 'Revisions are turned off for this post.' } );
		expect( event ).not.toHaveProperty( 'wrote' );
	} );

	it( 'says when a write was refused', () => {
		const m = new EventMapper();
		m.map( toolUse( 't5', 'mcp__blicks__blicks-update-post-layout' ) );
		const [ event ] = m.map( toolResult( 't5', { written: false, errors: [ {}, {} ] } ) );
		expect( event ).toMatchObject( { summary: 'refused · 2 errors' } );
		expect( event ).not.toHaveProperty( 'wrote' );
	} );

	it( 'keeps the check report for the chip', () => {
		const m = new EventMapper();
		m.map( toolUse( 't6', 'mcp__app__check-page' ) );
		expect( m.map( toolResult( 't6', 'looks clean · 2 screenshots\nEditor: all 49 blocks are valid.' ) ) ).toEqual( [
			{ t: 'tool_result', id: 't6', ok: true, summary: 'looks clean · 2 screenshots', detail: 'looks clean · 2 screenshots\nEditor: all 49 blocks are valid.' },
		] );
	} );

	it( 'drops sub-agent messages', () => {
		expect( new EventMapper().map( { ...toolUse( 't4', 'Read' ), parent_tool_use_id: 'parent' } ) ).toEqual( [] );
	} );

	it( 'maps the result', () => {
		const m = new EventMapper();
		expect( m.map( { type: 'result', subtype: 'success' } ) ).toEqual( [ { t: 'done', ok: true } ] );
		expect( m.map( { type: 'result', subtype: 'error_max_turns' } ) ).toEqual( [ { t: 'done', ok: false, error: 'error max turns' } ] );
	} );
} );

describe( 'helpers', () => {
	it( 'dig finds a key at depth and gives up on none', () => {
		expect( dig( { a: [ { b: { valid: true } } ] }, 'valid' ) ).toEqual( { valid: true } );
		expect( dig( { a: 1 }, 'valid' ) ).toBeNull();
	} );
	it( 'summarise says clean for a valid layout', () => {
		expect( summarise( 'validate-layout', true, '', { valid: true } ) ).toBe( 'clean' );
	} );
} );
