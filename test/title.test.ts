import { describe, expect, it } from 'vitest';
import { titleFrom } from '../src/ui/title';

describe( 'titleFrom', () => {
	it( 'takes the first six words, capitalised', () => {
		expect( titleFrom( 'a landing page for a small coffee roaster' ) ).toBe( 'A landing page for a small…' );
	} );
	it( 'keeps a short prompt whole, without trailing punctuation', () => {
		expect( titleFrom( '  pricing   page. ' ) ).toBe( 'Pricing page' );
	} );
	it( 'falls back when there is nothing to name it by', () => {
		expect( titleFrom( '   ' ) ).toBe( 'Untitled page' );
	} );
} );
