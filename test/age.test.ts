import { describe, expect, it } from 'vitest';
import { age } from '../src/ui/Switcher';

describe( 'age', () => {
	const now = Date.parse( '2026-12-03T12:00:00Z' );
	it( 'counts in the largest unit that fits', () => {
		expect( age( '2026-12-03T11:59:50Z', now ) ).toBe( 'now' );
		expect( age( '2026-12-03T11:48:00Z', now ) ).toBe( '12m' );
		expect( age( '2026-12-03T09:00:00Z', now ) ).toBe( '3h' );
		expect( age( '2026-11-24T12:00:00Z', now ) ).toBe( '9d' );
		expect( age( 'not a date', now ) ).toBe( '' );
	} );
} );
