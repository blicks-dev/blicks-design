import { describe, expect, it } from 'vitest';
import { cleanRefs, refsNote } from '../src/daemon/refs';

describe( 'cleanRefs', () => {
	it( 'keeps well-shaped references, once each, with tidy text', () => {
		expect( cleanRefs( [
			{ id: '84c55b48', block: 'heading', text: '  Launch\n pages  ' },
			{ id: '84c55b48', block: 'heading', text: 'again' },
			{ id: 'bad id"', block: 'text', text: 'x' },
			{ id: 'aa11bb22', block: 'Not A Block', text: 'y'.repeat( 300 ) },
			null,
		] ) ).toEqual( [
			{ id: '84c55b48', block: 'heading', text: 'Launch pages' },
			{ id: 'aa11bb22', block: '', text: 'y'.repeat( 120 ) },
		] );
	} );

	it( 'takes nothing from the wrong shape and stops at eight', () => {
		expect( cleanRefs( 'nope' ) ).toEqual( [] );
		expect( cleanRefs( Array.from( { length: 12 }, ( _, i ) => ( { id: `0000000${ i.toString( 16 ) }` } ) ) ) ).toHaveLength( 8 );
	} );
} );

describe( 'refsNote', () => {
	it( 'is empty without references', () => {
		expect( refsNote( [] ) ).toBe( '' );
	} );

	it( 'names the block by its uniqueId and quotes its words', () => {
		const note = refsNote( [ { id: '84c55b48', block: 'heading', text: 'Say "hi"' } ] );
		expect( note ).toContain( 'blicks/heading with uniqueId "84c55b48"' );
		expect( note ).toContain( '"Say \\"hi\\""' );
	} );
} );
