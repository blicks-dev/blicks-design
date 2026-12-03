import { describe, expect, it } from 'vitest';
import { MAX_SLICES, isSlice, sliceName, slicePlan, uniqueName } from '../src/ui/slices';

describe( 'slicePlan', () => {
	it( 'leaves a picture that is not tall alone', () => {
		expect( slicePlan( 1440, 900 ) ).toEqual( [] );
		expect( slicePlan( 1000, 1600 ) ).toEqual( [] );
		expect( slicePlan( 0, 500 ) ).toEqual( [] );
	} );

	it( 'covers a tall picture from top to bottom with overlap', () => {
		const plan = slicePlan( 1440, 6000 );
		expect( plan[ 0 ].y ).toBe( 0 );
		const last = plan[ plan.length - 1 ];
		expect( last.y + last.h ).toBe( 6000 );
		for ( let i = 1; i < plan.length; i++ ) {
			expect( plan[ i ].y ).toBeLessThan( plan[ i - 1 ].y + plan[ i - 1 ].h );
		}
	} );

	it( 'never makes more than the cap, however tall', () => {
		const plan = slicePlan( 800, 40000 );
		expect( plan ).toHaveLength( MAX_SLICES );
		const last = plan[ plan.length - 1 ];
		expect( last.y + last.h ).toBe( 40000 );
		expect( plan.every( ( s ) => s.h > 0 ) ).toBe( true );
	} );
} );

describe( 'names', () => {
	it( 'names and recognises pieces', () => {
		expect( sliceName( 'home page.png', 2, 5 ) ).toBe( 'home page-part-2-of-5.jpg' );
		expect( isSlice( 'attachments/home-part-2-of-5.jpg' ) ).toBe( true );
		expect( isSlice( 'home.jpg' ) ).toBe( false );
	} );

	it( 'keeps two files of one name apart', () => {
		expect( uniqueName( 'pasted.png', [] ) ).toBe( 'pasted.png' );
		expect( uniqueName( 'pasted.png', [ 'pasted.png', 'pasted-2.png' ] ) ).toBe( 'pasted-3.png' );
	} );
} );
