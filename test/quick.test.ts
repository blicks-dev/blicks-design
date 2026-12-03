import { describe, expect, it } from 'vitest';
import { findBlock, patchText, plainOf, readAnswer, stored, textOf } from '../src/daemon/quick';

const layout = () => [
	{ name: 'blicks/section', attributes: { uniqueId: 'aaaaaaaa' }, innerBlocks: [
		{ name: 'blicks/heading', attributes: { uniqueId: 'bbbbbbbb', content: 'Tom &amp; Jerry' } },
		{ name: 'blicks/text', attributes: { uniqueId: 'cccccccc', content: 'Read <strong>this</strong> first' } },
		{ name: 'blicks/button', attributes: { uniqueId: 'dddddddd', text: 'Get started' } },
		{ name: 'blicks/image', attributes: { uniqueId: 'eeeeeeee', alt: 'A bike' } },
	] },
];
const edit = ( id: string, before: string, text: string ) => ( { id, block: '', before, text } );

describe( 'plain wording', () => {
	it( 'decodes entities and refuses markup', () => {
		expect( plainOf( 'Tom &amp; Jerry &#8212; &lt;3' ) ).toBe( 'Tom & Jerry — <3' );
		expect( plainOf( 'a <em>b</em>' ) ).toBeNull();
		expect( plainOf( 'line<br>two' ) ).toBeNull();
		expect( plainOf( 42 ) ).toBeNull();
	} );

	it( 'stores text so none of it becomes markup', () => {
		expect( stored( '  a <b>  & c ' ) ).toBe( 'a &lt;b&gt; &amp; c' );
	} );

	it( 'finds wording only on blocks that have plain wording', () => {
		const blocks = layout();
		expect( textOf( findBlock( blocks, 'bbbbbbbb' ) ) ).toEqual( { field: 'content', text: 'Tom & Jerry' } );
		expect( textOf( findBlock( blocks, 'dddddddd' ) ) ).toEqual( { field: 'text', text: 'Get started' } );
		expect( textOf( findBlock( blocks, 'cccccccc' ) ) ).toBeNull();
		expect( textOf( findBlock( blocks, 'eeeeeeee' ) ) ).toBeNull();
	} );
} );

describe( 'patchText', () => {
	it( 'changes only the named blocks', () => {
		const blocks = layout();
		const result = patchText( blocks, [ edit( 'bbbbbbbb', 'Tom & Jerry', 'Cat & <Mouse>' ), edit( 'dddddddd', 'Get started', 'Start now' ) ] );
		expect( result ).toEqual( { changed: 2, errors: [] } );
		expect( findBlock( blocks, 'bbbbbbbb' ).attributes.content ).toBe( 'Cat &amp; &lt;Mouse&gt;' );
		expect( findBlock( blocks, 'dddddddd' ).attributes.text ).toBe( 'Start now' );
		expect( findBlock( blocks, 'cccccccc' ).attributes.content ).toBe( 'Read <strong>this</strong> first' );
	} );

	it( 'refuses formatted wording, a missing block and wording that moved on', () => {
		const blocks = layout();
		expect( patchText( blocks, [ edit( 'cccccccc', 'Read this first', 'x' ) ] ).errors ).toHaveLength( 1 );
		expect( patchText( blocks, [ edit( 'ffffffff', 'gone', 'x' ) ] ).errors ).toHaveLength( 1 );
		expect( patchText( blocks, [ edit( 'bbbbbbbb', 'Something else', 'x' ) ] ).errors ).toHaveLength( 1 );
		expect( patchText( blocks, [ edit( 'bbbbbbbb', 'Tom & Jerry', '   ' ) ] ).errors ).toHaveLength( 1 );
		expect( findBlock( blocks, 'bbbbbbbb' ).attributes.content ).toBe( 'Tom &amp; Jerry' );
	} );
} );

describe( 'readAnswer', () => {
	it( 'keeps edits for the texts it was given, as plain text', () => {
		expect( readAnswer( 'Sure: {"edits":[{"id":"bbbbbbbb","text":"<b>Short</b> title"},{"id":"zzzzzzzz","text":"other"}]}', [ 'bbbbbbbb' ] ) )
			.toEqual( [ { id: 'bbbbbbbb', text: 'Short title' } ] );
	} );

	it( 'passes on anything else', () => {
		expect( readAnswer( '{"pass":true}', [ 'bbbbbbbb' ] ) ).toBeNull();
		expect( readAnswer( 'I cannot do that', [ 'bbbbbbbb' ] ) ).toBeNull();
		expect( readAnswer( '{"edits":[]}', [ 'bbbbbbbb' ] ) ).toBeNull();
	} );
} );
