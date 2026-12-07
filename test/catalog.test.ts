import { describe, expect, it } from 'vitest';
import { buildCatalog, buildConnectCatalog } from '../src/daemon/catalog';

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

describe( 'buildConnectCatalog', () => {
	const info = { name: 'Site', url: 'https://x.test/', wordpress: '7.1', theme: { name: 'TT5', blockTheme: true }, connection: { areas: { content: { level: 'drafts' }, media: { level: 'off' } } } };
	const design = { palette: [ { slug: 'base', color: '#fff', name: 'Base' } ], fontSizes: [ { slug: 'large', size: '1.5rem', name: 'Large' } ], spacingSizes: [], layout: { contentSize: '645px' } };
	const examples = [ { name: 'paragraph', block: 'core/paragraph', markup: '<!-- wp:paragraph -->\n<p>Hi</p>\n<!-- /wp:paragraph -->\n' } ];
	const text = buildConnectCatalog( info, design, examples, [ 'core/paragraph', 'core/group' ] );

	it( 'tells the agent to skip the calls it replaces', () => {
		expect( text ).toMatch( /^# Site catalog/ );
		expect( text ).toContain( 'do not call those three' );
	} );

	it( 'carries access, tokens, block names and verbatim examples', () => {
		expect( text ).toContain( 'content drafts, media off' );
		expect( text ).toContain( '- `base`: #fff (Base)' );
		expect( text ).toContain( '- `large`: 1.5rem (Large)' );
		expect( text ).not.toContain( '### Spacing' );
		expect( text ).toContain( '{"contentSize":"645px"}' );
		expect( text ).toContain( 'core/paragraph, core/group' );
		expect( text ).toContain( '### core/paragraph — paragraph\n```html\n<!-- wp:paragraph -->\n<p>Hi</p>\n<!-- /wp:paragraph -->\n```' );
	} );

	it( 'still says something useful without a design or examples', () => {
		const bare = buildConnectCatalog( { connection: {} }, null, [], [] );
		expect( bare ).toContain( 'What this connection may do: unknown' );
		expect( bare ).not.toContain( '## Block examples' );
	} );
} );
