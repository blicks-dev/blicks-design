import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blueprintSteps, sandboxPlugins } from '../src/daemon/sandbox';
import { buildCatalog, buildConnectCatalog, hasKits } from '../src/daemon/catalog';

/** A folder that looks like a built plugin: its main file and the folders the check asks for. */
const plugin = ( main: string, dirs: string[] ) => {
	const at = mkdtempSync( join( tmpdir(), 'bd-kits-' ) );
	writeFileSync( join( at, main ), '<?php' );
	dirs.forEach( ( d ) => mkdirSync( join( at, d ) ) );
	return at;
};

describe( 'sandbox plugins', () => {
	it( 'is off by default: the WordPress.org Blicks and nothing else, as before', () => {
		const found = sandboxPlugins( {}, {} );
		expect( found ).toEqual( { plugin: '', kits: '' } );
		expect( blueprintSteps( found ) ).toEqual( [
			{ step: 'installPlugin', pluginData: { resource: 'wordpress.org/plugins', slug: 'blicks' }, options: { activate: true } },
		] );
	} );

	it( 'mounts Kits named in config.json or the environment, the environment first, and turns on its demo trips', () => {
		const kits = plugin( 'blicks-kits.php', [ 'build', 'vendor' ] );
		expect( sandboxPlugins( {}, { kits } ).kits ).toBe( kits );
		expect( sandboxPlugins( { BLICKS_DESIGN_KITS: kits }, { kits: '/nowhere' } ).kits ).toBe( kits );
		const steps = blueprintSteps( { plugin: '', kits } );
		expect( steps.map( ( s ) => s.step ) ).toEqual( [ 'installPlugin', 'activatePlugin', 'setSiteOptions' ] );
		expect( steps[ 1 ] ).toEqual( { step: 'activatePlugin', pluginPath: 'blicks-kits/blicks-kits.php' } );
		expect( steps[ 2 ] ).toEqual( { step: 'setSiteOptions', options: { blicks_kits_travel_adapter: 'static' } } );
	} );

	it( 'refuses a Kits folder that is not built', () => {
		const unbuilt = plugin( 'blicks-kits.php', [ 'build' ] );
		expect( () => sandboxPlugins( { BLICKS_DESIGN_KITS: unbuilt }, {} ) ).toThrow( /No built Blicks Kits/ );
	} );
} );

describe( 'Kits in the agent context', () => {
	const loop = ( sources: string[] ) => ( { name: 'blicks/loop', attributes: { source: { enum: [ 'json', ...sources ] } }, controls: [] } );

	it( 'is added when the catalog\'s Loop offers Kits\' trips, and only then', () => {
		expect( hasKits( buildCatalog( [ loop( [ 'blicks-kits/trips', 'blicks-kits/facts' ] ) ], {} ) ) ).toBe( true );
		expect( hasKits( buildCatalog( [ loop( [ 'query' ] ) ], {} ) ) ).toBe( false );
		expect( hasKits( null ) ).toBe( false );
	} );

	it( 'tells a Connect agent when Kits\' own tools are there', () => {
		expect( buildConnectCatalog( { kits: '1.0.0' }, null, [], [] ) ).toContain( 'Blicks Kits 1.0.0 is active' );
		expect( buildConnectCatalog( { kits: null }, null, [], [] ) ).not.toContain( 'Blicks Kits' );
	} );

	it( 'shows the single-trip example the live sandbox accepted', () => {
		const guide = readFileSync( join( __dirname, '..', 'agent', 'references', 'kits.md' ), 'utf8' );
		const example = JSON.parse( guide.split( '## Example' )[ 1 ].split( '```json\n' )[ 1 ].split( '\n```' )[ 0 ] );
		const fixture = JSON.parse( readFileSync( join( __dirname, 'fixtures', 'kits-single-trip.json' ), 'utf8' ) );
		expect( example ).toEqual( fixture );
	} );

	it( 'keeps the example to the trip-context rule', () => {
		const fixture = JSON.parse( readFileSync( join( __dirname, 'fixtures', 'kits-single-trip.json' ), 'utf8' ) );
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		type Block = { name: string; attributes?: any; innerBlocks?: Block[] };
		const problems: string[] = [];
		const walk = ( blocks: Block[], loops: number ) => blocks.forEach( ( b ) => {
			const isLoop = 'blicks/loop' === b.name;
			if ( b.name.startsWith( 'blicks-kits/' ) ) {
				problems.push( `${ b.name }: Kits blocks cannot be written through MCP` );
			}
			if ( isLoop && loops > 0 && 'item' !== b.attributes?.source ) {
				problems.push( 'a Loop inside a card must use source "item"' );
			}
			if ( b.attributes?.metadata?.bindings && 0 === loops ) {
				problems.push( `${ b.name } binds an item field outside any Loop` );
			}
			walk( b.innerBlocks ?? [], loops + ( isLoop ? 1 : 0 ) );
		} );
		walk( fixture.blocks, 0 );
		expect( problems ).toEqual( [] );
		expect( fixture.blocks[ 0 ].attributes ).toMatchObject( { source: 'blicks-kits/trips', sourceArgs: { which: 'pick', trip: 101 }, limit: 1 } );
	} );
} );

describe( 'single trip page recipes', () => {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	type Block = { name: string; attributes?: any; blicks?: any; innerBlocks?: Block[] };
	const read = ( file: string ) => JSON.parse( readFileSync( join( __dirname, 'fixtures', file ), 'utf8' ) );
	const guide = readFileSync( join( __dirname, '..', 'agent', 'references', 'kits.md' ), 'utf8' );
	const recipes = [ 'kits-trip-page-classic.json', 'kits-trip-page-planner.json' ];
	const all = ( blocks: Block[] ): Block[] => blocks.flatMap( ( b ) => [ b, ...all( b.innerBlocks ?? [] ) ] );

	/**
	 * Each block's attribute names: from the Blicks and Kits checkouts named in BLICKS_DESIGN_PLUGIN
	 * and BLICKS_DESIGN_KITS when they are source trees, else the copy in the fixtures.
	 */
	const attributes = (): Record<string, string[]> => {
		const found: Record<string, string[]> = {};
		const scan = ( dir: string | undefined ) => {
			if ( ! dir || ! existsSync( dir ) ) return;
			readdirSync( dir ).forEach( ( d ) => {
				const file = join( dir, d, 'block.json' );
				if ( existsSync( file ) ) {
					const meta = JSON.parse( readFileSync( file, 'utf8' ) );
					found[ meta.name ] = Object.keys( meta.attributes ?? {} );
				}
			} );
		};
		scan( process.env.BLICKS_DESIGN_PLUGIN && join( process.env.BLICKS_DESIGN_PLUGIN, 'resources', 'blocks' ) );
		scan( process.env.BLICKS_DESIGN_KITS && join( process.env.BLICKS_DESIGN_KITS, 'resources', 'travel', 'blocks' ) );
		return { ...read( 'kits-block-attributes.json' ), ...found };
	};

	it( 'are named in the Kits guide', () => {
		recipes.forEach( ( file ) => expect( guide ).toContain( file ) );
	} );

	it.each( recipes )( '%s uses only blocks and attributes the plugins define', ( file ) => {
		const known = attributes();
		// Every block takes these, besides its block.json attributes.
		const everyBlock = [ 'metadata', 'htmlAttributes', 'visibility' ];
		const problems = all( read( file ).blocks ).flatMap( ( b ) => known[ b.name ]
			? Object.keys( b.attributes ?? {} ).filter( ( a ) => ! known[ b.name ].includes( a ) && ! everyBlock.includes( a ) ).map( ( a ) => `${ b.name }.${ a }` )
			: [ `${ b.name } is not a block` ] );
		expect( problems ).toEqual( [] );
	} );

	it.each( recipes )( '%s keeps every Kits block in the Trips Loop, with the inner blocks the guide gives', ( file ) => {
		const parts = JSON.parse( guide.split( '### Kits blocks\' inner blocks' )[ 1 ].split( '```json\n' )[ 1 ].split( '\n```' )[ 0 ] );
		const { blocks } = read( file );
		// The one Trips Loop that picks the trip; Related trips sit inside its card.
		const trips = all( blocks ).filter( ( b ) => 'blicks-kits/trips' === b.attributes?.source && 'related' !== b.attributes?.sourceArgs?.which );
		expect( trips ).toHaveLength( 1 );
		const inside = all( trips[ 0 ].innerBlocks ?? [] );
		const kits = all( blocks ).filter( ( b ) => b.name.startsWith( 'blicks-kits/' ) );
		expect( kits.length ).toBeGreaterThan( 4 );
		// A heading's wording is the recipe's own.
		const plain = ( list: Block[] = [] ): Block[] => list.map( ( b ) => ( 'blicks/heading' === b.name ? { ...b, attributes: { ...b.attributes, content: '' } } : { ...b, innerBlocks: b.innerBlocks && plain( b.innerBlocks ) } ) );
		kits.forEach( ( b ) => {
			expect( inside ).toContain( b );
			// A key names the block, then the layouts that share the tree: "trip-info passport|bento".
			const short = b.name.slice( 'blicks-kits/'.length );
			const key = 'blicks-kits/trip-info' === b.name ? Object.keys( parts ).find( ( k ) => k.startsWith( `${ short } ` ) && k.slice( short.length + 1 ).split( '|' ).includes( b.attributes.layout ) ) : short;
			const part = key && parts[ key ];
			expect( plain( b.innerBlocks ), b.name ).toEqual( plain( part ) );
		} );
		// Item Loops only inside the trip; a Section takes no layout style.
		all( blocks ).filter( ( b ) => 'item' === b.attributes?.source ).forEach( ( b ) => expect( inside ).toContain( b ) );
		all( blocks ).filter( ( b ) => 'blicks/section' === b.name ).forEach( ( b ) => expect( Object.keys( b.blicks ?? {} ).filter( ( k ) => k.startsWith( 'layout.' ) ) ).toEqual( [] ) );
	} );

	it( 'mix Blicks and Kits blocks', () => {
		recipes.forEach( ( file ) => {
			const names = new Set( all( read( file ).blocks ).map( ( b ) => b.name ) );
			[ 'blicks/section', 'blicks/box', 'blicks/image', 'blicks/accordion-title', 'blicks/button', 'blicks-kits/book-trip', 'blicks-kits/trip-info', 'blicks-kits/itinerary' ]
				.forEach( ( n ) => expect( names, `${ file } has ${ n }` ).toContain( n ) );
			// Classic books in the panel, whose Date step is its calendar; a second calendar there reads as a mistake.
			expect( names.has( 'blicks-kits/trip-dates' ), file ).toBe( ! file.includes( 'classic' ) );
		} );
	} );
} );
