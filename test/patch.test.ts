import { describe, expect, it } from 'vitest';
import { applyOps, wordingOnly, type Op } from '../src/daemon/patch';

const page = () => [
	{ name: 'blicks/section', attributes: { uniqueId: 's1' }, innerBlocks: [
		{ name: 'blicks/heading', attributes: { uniqueId: 'h1', content: 'Hello', level: 1 }, blicks: { 'typography.color': { default: { base: 'contrast' } } } },
		{ name: 'blicks/text', attributes: { uniqueId: 't1', content: 'Body' } },
	] },
	{ name: 'core/gallery', markup: '<!-- wp:gallery /-->', attributes: { uniqueId: 'g1' } },
	{ name: 'blicks/section', attributes: { uniqueId: 's2' } },
];
const ids = ( blocks: any[] ): any => blocks.map( ( b ) => b.innerBlocks ? [ b.attributes?.uniqueId ?? b.name, ids( b.innerBlocks ) ] : b.attributes?.uniqueId ?? b.name );
const run = ( ops: Op[] ) => {
	const blocks = page();
	return { blocks, errors: applyOps( blocks, ops ) };
};

describe( 'applyOps', () => {
	it( 'sets and unsets attributes and style controls, keeping the id', () => {
		const { blocks, errors } = run( [ { op: 'set', id: 'h1', attributes: { content: 'Hi', level: null, uniqueId: 'zz' }, blicks: { 'typography.fontSize': { default: { base: 'large' } }, 'typography.color': null } } ] );
		expect( errors ).toEqual( [] );
		expect( blocks[ 0 ].innerBlocks![ 0 ] ).toEqual( { name: 'blicks/heading', attributes: { uniqueId: 'h1', content: 'Hi' }, blicks: { 'typography.fontSize': { default: { base: 'large' } } } } );
	} );

	it( 'inserts beside a block, inside one, and at the end of the page', () => {
		const a = { name: 'blicks/text', attributes: { content: 'A' } };
		const { blocks, errors } = run( [
			{ op: 'insert', ref: 'h1', where: 'after', blocks: [ a ] },
			{ op: 'insert', ref: 's2', where: 'start', blocks: [ { ...a } ] },
			{ op: 'insert', where: 'end', blocks: [ { name: 'blicks/section' } ] },
		] );
		expect( errors ).toEqual( [] );
		expect( blocks[ 0 ].innerBlocks!.map( ( b: any ) => b.attributes.content ) ).toEqual( [ 'Hello', 'A', 'Body' ] );
		expect( ( blocks[ 2 ] as any ).innerBlocks ).toHaveLength( 1 );
		expect( blocks ).toHaveLength( 4 );
	} );

	it( 'moves, removes and replaces', () => {
		const { blocks, errors } = run( [
			{ op: 'move', id: 't1', ref: 's2', where: 'end' },
			{ op: 'remove', id: 'g1' },
			{ op: 'replace', id: 'h1', block: { name: 'blicks/text', attributes: { content: 'New' } } },
		] );
		expect( errors ).toEqual( [] );
		expect( ids( blocks ) ).toEqual( [ [ 's1', [ 'blicks/text' ] ], [ 's2', [ 't1' ] ] ] );
	} );

	it( 'refuses what it cannot do and says which edit', () => {
		expect( run( [ { op: 'set', id: 'nope', attributes: { a: 1 } } ] ).errors[ 0 ] ).toMatch( /edits\[0\].*no block/ );
		expect( run( [ { op: 'set', id: 'g1', attributes: { a: 1 } } ] ).errors[ 0 ] ).toMatch( /another plugin/ );
		expect( run( [ { op: 'insert', ref: 'g1', where: 'start', blocks: [ { name: 'blicks/text' } ] } ] ).errors[ 0 ] ).toMatch( /another plugin/ );
		expect( run( [ { op: 'insert', where: 'after', blocks: [ { name: 'blicks/text' } ] } ] ).errors[ 0 ] ).toMatch( /needs "ref"/ );
		expect( run( [ { op: 'set', id: 'h1' } ] ).errors ).toHaveLength( 1 );
	} );

	it( 'will not move a block into itself, and leaves it where it was', () => {
		const { blocks, errors } = run( [ { op: 'move', id: 's1', ref: 'h1', where: 'after' } ] );
		expect( errors ).toHaveLength( 1 );
		expect( ids( blocks )[ 0 ] ).toEqual( [ 's1', [ 'h1', 't1' ] ] );
	} );
} );

describe( 'wordingOnly', () => {
	it( 'is true only for words, links and icons', () => {
		expect( wordingOnly( [ { op: 'set', id: 'h1', attributes: { content: 'Hi' } }, { op: 'set', id: 'b1', attributes: { text: 'Go', url: '/go', icon: 'arrowRight' } } ] ) ).toBe( true );
		expect( wordingOnly( [ { op: 'set', id: 'h1', attributes: { content: 'Hi', level: 2 } } ] ) ).toBe( false );
		expect( wordingOnly( [ { op: 'set', id: 'h1', attributes: { content: 'Hi' }, blicks: { 'typography.color': null } } ] ) ).toBe( false );
		expect( wordingOnly( [ { op: 'remove', id: 'h1' } ] ) ).toBe( false );
		expect( wordingOnly( [] ) ).toBe( false );
	} );
} );
