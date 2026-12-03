import { describe, expect, it } from 'vitest';
import { variantCount, variantPrompt, variantsSummary } from '../src/daemon/variants';

describe( 'variantCount', () => {
	it( 'is two or three, whatever was asked', () => {
		expect( variantCount( 3 ) ).toBe( 3 );
		expect( variantCount( '2' ) ).toBe( 2 );
		expect( variantCount( 9 ) ).toBe( 3 );
		expect( variantCount( 1 ) ).toBe( 2 );
		expect( variantCount( 'many' ) ).toBe( 2 );
	} );
} );

describe( 'variantPrompt', () => {
	it( 'keeps the request and gives each variant its own direction', () => {
		const prompts = [ 1, 2, 3 ].map( ( n ) => variantPrompt( 'Redo the hero.', n, 3 ) );
		expect( prompts.every( ( p ) => p.startsWith( 'Redo the hero.' ) ) ).toBe( true );
		expect( prompts[ 1 ] ).toContain( 'variant 2 of 3' );
		expect( new Set( prompts ).size ).toBe( 3 );
	} );
} );

describe( 'variantsSummary', () => {
	const option = ( n: number, status: 'ok' | 'err' ) => ( { n, postId: n, status, note: '', blockCount: 0 } );
	it( 'says how many are ready and how many failed', () => {
		expect( variantsSummary( { prompt: 'x', at: '', options: [ option( 1, 'ok' ), option( 2, 'ok' ) ] } ) ).toMatch( /^2 variants are ready/ );
		expect( variantsSummary( { prompt: 'x', at: '', options: [ option( 1, 'ok' ), option( 2, 'err' ) ] } ) ).toMatch( /1 variant is ready.*1 could not/ );
		expect( variantsSummary( { prompt: 'x', at: '', options: [ option( 1, 'err' ) ] } ) ).toMatch( /^None/ );
	} );
} );
