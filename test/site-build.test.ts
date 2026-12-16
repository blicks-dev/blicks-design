import { describe, expect, it } from 'vitest';
import { COLOR_KEYS, connectBuildCheck, usedParts, pickPart, partSlugs, checkPlan, designPayload, inBatches, menuOf, pageBrief, partBrief, readPlan } from '../src/daemon/site-build';

const fonts = [ 'inter', 'besley', 'manrope' ];
const colors = Object.fromEntries( COLOR_KEYS.map( ( k ) => [ k, '#123ABC' ] ) );
const style = ( over: Record<string, unknown> = {} ) => ( { name: 'Clay', colors, heading: 'besley', body: 'inter', ...over } );
const answer = ( over: Record<string, unknown> = {} ) => JSON.stringify( {
	title: 'Northlight Pottery', tagline: 'Wheel classes in Leeds',
	pages: [ { title: 'Home', slug: 'home', sections: 'Hero, classes', front: true }, { title: 'Classes', slug: 'classes', sections: 'Dates' } ],
	header: 'Name and menu', footer: 'Address', styles: [ style() ], ...over,
} );

describe( 'reading a plan', () => {
	it( 'keeps a good plan, lower-casing colours', () => {
		const plan = readPlan( `Here it is:\n${ answer() }`, fonts )!;
		expect( plan.title ).toBe( 'Northlight Pottery' );
		expect( plan.pages.map( ( p ) => [ p.slug, p.front ] ) ).toEqual( [ [ 'home', true ], [ 'classes', false ] ] );
		expect( plan.styles[ 0 ].colors.primary ).toBe( '#123abc' );
	} );

	it( 'makes exactly one front page and unique, clean slugs', () => {
		const plan = readPlan( answer( { pages: [ { title: 'Our Story!', sections: 'x' }, { title: 'Our story', sections: 'y', front: true }, { title: 'Shop', front: true } ] } ), fonts )!;
		expect( plan.pages.map( ( p ) => p.slug ) ).toEqual( [ 'our-story', 'our-story-2', 'shop' ] );
		expect( plan.pages.filter( ( p ) => p.front ).map( ( p ) => p.title ) ).toEqual( [ 'Our story' ] );
	} );

	it( 'drops a style with a font the site lacks or a colour that is not a hex', () => {
		expect( readPlan( answer( { styles: [ style( { heading: 'comic-sans' } ) ] } ), fonts ) ).toBeNull();
		expect( readPlan( answer( { styles: [ style( { colors: { ...colors, primary: 'red' } } ), style( { name: 'Kept' } ) ] } ), fonts )!.styles.map( ( s ) => s.name ) ).toEqual( [ 'Kept' ] );
	} );

	it( 'refuses no pages, no JSON, and caps the page count', () => {
		expect( readPlan( answer( { pages: [] } ), fonts ) ).toBeNull();
		expect( readPlan( 'no plan here', fonts ) ).toBeNull();
		const many = Array.from( { length: 20 }, ( _, i ) => ( { title: `P${ i }`, sections: 's' } ) );
		expect( readPlan( answer( { pages: many } ), fonts )!.pages ).toHaveLength( 8 );
	} );

	it( 'checks an edited plan from the browser the same way', () => {
		expect( checkPlan( { ...JSON.parse( answer() ), pages: [ { title: '' } ] }, fonts ) ).toBeNull();
		expect( checkPlan( JSON.parse( answer() ), fonts )?.pages ).toHaveLength( 2 );
	} );
} );

describe( 'what the build tells the site and the chats', () => {
	it( 'sets colours as tokens and fonts on the type roles', () => {
		const payload = designPayload( style() );
		expect( payload.tokens.color.primary ).toBe( '#123ABC' );
		expect( payload.tokens.color.ring ).toBe( '#123ABC' );
		expect( payload.typeRoles.h1.fontFamily ).toBe( 'besley' );
		expect( payload.typeRoles.body.fontFamily ).toBe( 'inter' );
	} );

	it( 'gives each chat the whole site, its own part and the menu paths', () => {
		const plan = readPlan( answer(), fonts )!;
		expect( menuOf( plan ) ).toBe( 'Home (/), Classes (/classes/)' );
		const brief = pageBrief( plan, plan.styles[ 0 ], plan.pages[ 1 ] );
		expect( brief ).toContain( 'builds the page "Classes", at /classes/' );
		expect( brief ).toContain( 'Never invent prices' );
		expect( partBrief( plan, plan.styles[ 0 ], 'header' ) ).toContain( 'Home (/), Classes (/classes/)' );
	} );
} );

describe( 'running a few at a time', () => {
	it( 'never runs more than the limit at once, and runs every item', async () => {
		let now = 0;
		let most = 0;
		const ran: number[] = [];
		await inBatches( [ 1, 2, 3, 4, 5, 6, 7 ], 3, async ( n ) => {
			most = Math.max( most, ++now );
			await new Promise( ( r ) => setTimeout( r, 5 ) );
			ran.push( n );
			now--;
		} );
		expect( most ).toBe( 3 );
		expect( ran.sort() ).toEqual( [ 1, 2, 3, 4, 5, 6, 7 ] );
	} );
} );

describe( 'choosing the header and footer', () => {
	const row = ( slug: string, area: string ) => ( { id: 0, title: slug, status: '', restBase: 'template-parts', restId: `t//${ slug }`, slug, area } );
	const rows = [ row( 'header-collapsed', 'header' ), row( 'header', 'header' ), row( 'footer-wide', 'footer' ), row( 'footer', 'footer' ) ];

	it( 'takes the part the templates show, then the one named after its area', () => {
		expect( pickPart( rows, 'header', [ 'header-collapsed', 'footer' ] )?.slug ).toBe( 'header-collapsed' );
		expect( pickPart( rows, 'footer', [] )?.slug ).toBe( 'footer' );
		expect( pickPart( [ rows[ 0 ] ], 'header', [] )?.slug ).toBe( 'header-collapsed' );
	} );

	it( 'reads template-part slugs from a template', () => {
		expect( partSlugs( '<!-- wp:template-part {"slug":"header","tagName":"header"} /--><main></main><!-- wp:template-part {"slug":"footer"} /-->' ) ).toEqual( [ 'header', 'footer' ] );
	} );
} );

describe( 'building on a connected site', () => {
	const tools = [ 'blicks-connect-site-styles-set', 'blicks-connect-content-update' ];

	it( 'asks for a Blicks Connect that can set colours and fonts', () => {
		expect( connectBuildCheck( [ 'blicks-connect-content-update' ], { design: 'write', content: 'live' } ) ).toMatch( /0\.5\.0/ );
	} );

	it( 'asks for design write and draft access, by name', () => {
		expect( connectBuildCheck( tools, { design: 'read', content: 'live' } ) ).toMatch( /Site design set to Write/ );
		expect( connectBuildCheck( tools, { design: 'write', content: 'read' } ) ).toMatch( /Content set to Drafts only or Live/ );
		expect( connectBuildCheck( tools, { design: 'write', content: 'drafts' } ) ).toBeNull();
	} );

	it( 'reads the parts from the templates pages use, front page first', () => {
		const t = ( slug: string, parts: string[] ) => ( { slug, content: parts.map( ( p ) => `<!-- wp:template-part {"slug":"${ p }"} /-->` ).join( '' ) } );
		expect( usedParts( [ t( 'single', [ 'header-x' ] ), t( 'page', [ 'header', 'footer' ] ), t( 'front-page', [ 'header-home' ] ) ] ) ).toEqual( [ 'header-home', 'header', 'footer' ] );
	} );
} );

describe( 'starting a build from a saved look', () => {
	const colors = Object.fromEntries( COLOR_KEYS.map( ( k ) => [ k, '#123456' ] ) );
	const plan = ( style: Record<string, unknown> ) => ( { title: 'Shop', tagline: '', header: '', footer: '', pages: [ { title: 'Home', sections: 'Hero', front: true } ], styles: [ style ] } );

	it( 'keeps a look whose fonts are not in the list, and its kit id', () => {
		const got = checkPlan( plan( { name: 'Reading room', colors, heading: 'Fraunces', body: 'Georgia', kit: 'k_1' } ), [ 'manrope' ] );
		expect( got?.styles[ 0 ] ).toMatchObject( { name: 'Reading room', kit: 'k_1' } );
	} );

	it( 'still drops a planned style with fonts the site lacks, and a bad kit id', () => {
		expect( checkPlan( plan( { name: 'X', colors, heading: 'Fraunces', body: 'Georgia' } ), [ 'manrope' ] ) ).toBeNull();
		expect( checkPlan( plan( { name: 'X', colors, heading: 'Fraunces', body: 'Georgia', kit: '../x' } ), [ 'manrope' ] ) ).toBeNull();
	} );
} );
