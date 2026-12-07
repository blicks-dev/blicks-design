import { describe, expect, it } from 'vitest';
import { applyOps, count, outline, parse, serialize } from '../src/daemon/markup';

const page = [
	'<!-- wp:heading {"level":1} -->',
	'<h1 class="wp-block-heading">Roasted by hand</h1>',
	'<!-- /wp:heading -->',
	'',
	'<!-- wp:group {"layout":{"type":"constrained"}} -->',
	'<div class="wp-block-group"><!-- wp:paragraph -->',
	'<p>First</p>',
	'<!-- /wp:paragraph -->',
	'',
	'<!-- wp:paragraph {"style":{"typography":{"textAlign":"center"}}} -->',
	'<p class="has-text-align-center">Second } with a brace</p>',
	'<!-- /wp:paragraph --></div>',
	'<!-- /wp:group -->',
	'',
	'<!-- wp:spacer {"height":"40px"} /-->',
	'',
	'<!-- wp:my-plugin/card -->',
	'<div class="card">Card</div>',
	'<!-- /wp:my-plugin/card -->',
].join( '\n' );

const para = ( text: string ) => `<!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph -->`;

describe( 'parse and serialize', () => {
	it( 'gives the markup back byte for byte', () => {
		expect( serialize( parse( page ) ) ).toBe( page );
		const odd = `junk before\n${ page }\n\ntrailing\n`;
		expect( serialize( parse( odd ) ) ).toBe( odd );
	} );

	it( 'names, nests and counts blocks', () => {
		const root = parse( page );
		expect( count( root ) ).toBe( 6 );
		expect( outline( page ) ).toBe( [
			'0 core/heading “Roasted by hand”',
			'1 core/group',
			'  1.0 core/paragraph “First”',
			'  1.1 core/paragraph “Second } with a brace”',
			'2 core/spacer',
			'3 my-plugin/card “Card”',
		].join( '\n' ) );
	} );

	it( 'refuses unbalanced markup', () => {
		expect( () => parse( '<!-- wp:group --><div>' ) ).toThrow( /never closed/ );
		expect( () => parse( '<!-- /wp:group -->' ) ).toThrow( /no matching/ );
		expect( () => parse( '<!-- wp:group --><!-- /wp:paragraph -->' ) ).toThrow( /no matching/ );
	} );
} );

describe( 'applyOps', () => {
	it( 'leaves everything it does not touch exactly as it was', () => {
		const out = applyOps( page, [ { op: 'replace', path: '1.0', markup: para( 'New first' ) } ] );
		expect( out ).toBe( page.replace( '<p>First</p>', '<p>New first</p>' ) );
	} );

	it( 'removes a block with the gap beside it', () => {
		expect( applyOps( page, [ { op: 'remove', path: '1.0' } ] ) ).not.toContain( 'First' );
		const out = applyOps( page, [ { op: 'remove', path: '1.1' } ] );
		expect( out ).toContain( '<p>First</p>\n<!-- /wp:paragraph --></div>' );
		expect( applyOps( page, [ { op: 'remove', path: '2' } ] ) ).toBe( page.replace( '<!-- wp:spacer {"height":"40px"} /-->\n\n', '' ) );
	} );

	it( 'inserts before, after, and at the start or end inside', () => {
		const out = applyOps( page, [
			{ op: 'insert', path: '1.0', where: 'before', markup: para( 'Zero' ) },
			{ op: 'insert', path: '1', where: 'end', markup: para( 'Last' ) },
			{ op: 'insert', where: 'end', markup: para( 'Page end' ) },
			{ op: 'insert', path: '0', where: 'after', markup: `${ para( 'A' ) }\n\n${ para( 'B' ) }` },
		] );
		expect( out ).toContain( '<div class="wp-block-group"><!-- wp:paragraph -->\n<p>Zero</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:paragraph -->\n<p>First</p>' );
		expect( out ).toContain( 'with a brace</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:paragraph -->\n<p>Last</p>\n<!-- /wp:paragraph --></div>' );
		expect( out.endsWith( `\n\n${ para( 'Page end' ) }` ) ).toBe( true );
		expect( outline( out ).split( '\n' ).slice( 0, 3 ) ).toEqual( [ '0 core/heading “Roasted by hand”', '1 core/paragraph “A”', '2 core/paragraph “B”' ] );
	} );

	it( 'numbers every path from the page as given', () => {
		const out = applyOps( page, [ { op: 'remove', path: '0' }, { op: 'replace', path: '3', markup: para( 'Card gone' ) } ] );
		expect( outline( out ) ).toContain( '2 core/paragraph “Card gone”' );
		expect( out ).not.toContain( 'Roasted' );
	} );

	it( 'moves a block', () => {
		const out = applyOps( page, [ { op: 'move', path: '3', ref: '1.0', where: 'after' } ] );
		expect( outline( out ) ).toContain( '  1.1 my-plugin/card “Card”' );
		expect( serialize( parse( out ) ) ).toBe( out );
		expect( () => applyOps( page, [ { op: 'move', path: '1', ref: '1.0', where: 'after' } ] ) ).toThrow( /itself/ );
	} );

	it( 'swaps text that occurs once', () => {
		expect( applyOps( page, [ { op: 'text', find: 'Roasted by hand', replace: 'Roasted slowly' } ] ) ).toBe( page.replace( 'Roasted by hand', 'Roasted slowly' ) );
		expect( applyOps( page, [ { op: 'text', path: '1.1', find: 'Second', replace: '$& 2' } ] ) ).toContain( '>$& 2 } with a brace<' );
		expect( () => applyOps( page, [ { op: 'text', find: 'wp:paragraph', replace: 'x' } ] ) ).toThrow( /times/ );
		expect( () => applyOps( page, [ { op: 'text', find: 'Nope', replace: 'x' } ] ) ).toThrow( /not in the page/ );
		expect( () => applyOps( page, [ { op: 'text', path: '1.0', find: '<!-- /wp:paragraph -->', replace: '' } ] ) ).toThrow( /Edit 1/ );
	} );

	it( 'says which edit failed and why', () => {
		expect( () => applyOps( page, [ { op: 'remove', path: '9' } ] ) ).toThrow( /no block at 9/ );
		expect( () => applyOps( page, [ { op: 'replace', path: '0', markup: '<p>loose</p>' } ] ) ).toThrow( /Edit 1 \(replace 0\): Markup must be whole blocks/ );
		expect( () => applyOps( page, [ { op: 'insert', path: '2', where: 'end', markup: para( 'x' ) } ] ) ).toThrow( /no inner blocks/ );
		expect( () => applyOps( page, [ { op: 'remove', path: '1' }, { op: 'remove', path: '1.0' } ] ) ).toThrow( /Edit 2.*already removed/ );
	} );
} );
