import { describe, expect, it } from 'vitest';
import { titleFrom } from '../src/ui/title';

describe( 'titleFrom', () => {
	it( 'names the page by what it is, not the first words asked', () => {
		expect( titleFrom( 'A short Opening hours page for a small bookshop café: a heading, a table of hours.' ) ).toBe( 'Opening hours' );
		expect( titleFrom( 'a landing page for a small coffee roaster, warm and simple' ) ).toBe( 'Landing page' );
		expect( titleFrom( 'Build me a pricing page with three plans' ) ).toBe( 'Pricing page' );
		expect( titleFrom( 'Team members with photos and short bios' ) ).toBe( 'Team members' );
		expect( titleFrom( 'Wedding photographer portfolio, moody and dark' ) ).toBe( 'Wedding photographer portfolio' );
	} );
	it( 'never ends in an ellipsis and keeps to five words', () => {
		const t = titleFrom( 'Spring sale on handmade ceramic mugs and plates and bowls this weekend only' );
		expect( t.endsWith( '…' ) ).toBe( false );
		expect( t.split( ' ' ).length ).toBeLessThanOrEqual( 5 );
	} );
	it( 'keeps a short prompt whole, without trailing punctuation', () => {
		expect( titleFrom( '  pricing   page. ' ) ).toBe( 'Pricing page' );
	} );
	it( 'falls back when there is nothing to name it by', () => {
		expect( titleFrom( '   ' ) ).toBe( 'Untitled page' );
	} );
} );
