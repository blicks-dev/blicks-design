import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/daemon/catalog';

const pad = { id: 'spacing.padding', valueShape: 'sides' };
const color = { id: 'colors.text', valueShape: 'color' };
const gap = { id: 'layout.gap', valueShape: 'size' };
const blocks = [
	{ name: 'blicks/box', title: 'Box', description: 'A container.', attributes: { kind: { enum: [ 'card' ] } }, controls: [ pad, color, gap ], states: [ 'default', 'hover' ], tokens: { a: 1 } },
	{ name: 'blicks/heading', title: 'Heading', description: 'A title.', attributes: { level: {} }, controls: [ pad, color ], states: [ 'default', 'hover' ], tokens: { a: 2 } },
	{ name: 'blicks/icon', title: 'Icon', description: 'A glyph.', attributes: {}, controls: [ pad, { id: 'colors.text', valueShape: 'icon-color' } ], states: [ 'default', 'hover' ], icons: [ 'arrow' ], tokens: { a: 1 } },
];
const text = buildCatalog( blocks, { colors: [ 'primary' ] } );
const entry = ( name: string ) => JSON.parse( text.split( `### ${ name } — ` )[ 1 ].split( '```json\n' )[ 1 ].split( '\n```' )[ 0 ] );

describe( 'buildCatalog', () => {
	it( 'defines each shared control once', () => {
		expect( text.split( '"id":"spacing.padding"' ).length - 1 ).toBe( 1 );
		expect( text.split( '"valueShape":"color"' ).length - 1 ).toBe( 1 );
	} );

	it( 'lists per block only the controls it lacks', () => {
		expect( entry( 'blicks/box' ).not ).toBeUndefined();
		expect( entry( 'blicks/heading' ).not ).toEqual( [ 'layout.gap' ] );
	} );

	it( 'keeps a control a block defines differently', () => {
		expect( entry( 'blicks/icon' ).controlsDefinedDifferentlyHere ).toEqual( [ { id: 'colors.text', valueShape: 'icon-color' } ] );
		expect( entry( 'blicks/box' ).controlsDefinedDifferentlyHere ).toBeUndefined();
	} );

	it( 'states a field once when every block that has it agrees, and says who has it', () => {
		expect( text ).toContain( '### states (all blocks)' );
		expect( text ).toContain( '### icons (blicks/icon)' );
		expect( entry( 'blicks/icon' ).icons ).toBeUndefined();
	} );

	it( 'keeps a field per block when blocks disagree', () => {
		expect( entry( 'blicks/box' ).tokens ).toEqual( { a: 1 } );
		expect( entry( 'blicks/heading' ).tokens ).toEqual( { a: 2 } );
	} );

	it( 'carries attributes and the design system', () => {
		expect( entry( 'blicks/box' ).attributes ).toEqual( { kind: { enum: [ 'card' ] } } );
		expect( text ).toContain( '{"colors":["primary"]}' );
	} );
} );
