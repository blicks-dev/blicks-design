import { describe, expect, it } from 'vitest';
import { isExtra, nextPort } from '../src/daemon/sandbox';
import { boxLabel, isAddedSandbox, placeName } from '../src/ui/title';

describe( 'more than one sandbox', () => {
	it( 'gives a new sandbox the first port no sandbox holds and nothing listens on', async () => {
		const busy = new Set( [ 4421 ] );
		expect( await nextPort( 4420, [ 4420, 4422 ], async ( p ) => ! busy.has( p ) ) ).toBe( 4423 );
	} );

	it( 'tells an added sandbox from the built-in one and from saved sites', () => {
		expect( isExtra( 'sandbox-1a2b3c4d' ) ).toBe( true );
		expect( isExtra( 'sandbox' ) ).toBe( false );
		expect( isExtra( 'bb3de95a-67f1-4459-8859-afade4b153a6' ) ).toBe( false );
		expect( isExtra( 'sandbox-../../x' ) ).toBe( false );
		expect( isAddedSandbox( { id: 'sandbox-1a2b3c4d', builtin: true } ) ).toBe( true );
		expect( isAddedSandbox( { id: 'sandbox', builtin: true } ) ).toBe( false );
	} );

	it( 'names each in sentences and badges', () => {
		expect( placeName( { id: 'sandbox', name: 'Built-in sandbox' } ) ).toBe( 'the sandbox' );
		expect( placeName( { id: 'sandbox-1a2b3c4d', name: 'Pottery studio' } ) ).toBe( 'Pottery studio' );
		expect( boxLabel( 'stopped' ) ).toBe( 'Not started' );
	} );
} );
