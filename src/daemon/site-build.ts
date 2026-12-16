import { query } from '@anthropic-ai/claude-agent-sdk';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PageRow, SiteBuild, SitePlan, SitePlanPage, SiteStyle } from '../shared/types';
import { dataDir, readJson, writeJson } from './sessions';

/**
 * Building a whole site from one brief: a plan the author edits first, then the app creates the
 * pages and runs one ordinary page chat per page. Each chat still writes only its own page and
 * cannot publish; the app itself sets the site's colours and fonts, and publishes when asked.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** The colour tokens a plan sets. Blicks keeps more; these are the ones a page reads most. */
export const COLOR_KEYS = [ 'background', 'foreground', 'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground', 'border', 'card', 'card-foreground' ] as const;

export const MAX_PAGES = 8;

const PLANNER = `You plan small websites. Given a brief, answer with ONE JSON object and nothing else:
{
 "title": "the site's name",
 "tagline": "one short line",
 "pages": [ { "title": "Home", "slug": "home", "sections": "the sections, in order, one sentence", "front": true }, ... ],
 "header": "what the header holds, one sentence",
 "footer": "what the footer holds, one sentence",
 "styles": [ { "name": "two or three words", "colors": { <every colour key>: "#rrggbb" }, "heading": "<font slug>", "body": "<font slug>" }, x3 ]
}
Rules: 3 to 6 pages, exactly one with "front": true, slugs lower-case words joined by hyphens.
Section lists say what each section is for, in the brief's own terms. Never invent prices, dates,
names, addresses or reviews: say they are placeholders the author fills in.
Three distinct styles that suit the brief. Colours: text must be readable on its ground
(4.5:1 for foreground on background, primary-foreground on primary, and so on).
Fonts only from the list given. British spelling, sentence case, no emoji.`;

const HEX = /^#[0-9a-f]{6}$/i;
const slugify = ( s: string ) => s.toLowerCase().normalize( 'NFKD' ).replace( /[^\w\s-]/g, '' ).trim().replace( /[\s_]+/g, '-' ).replace( /-+/g, '-' ).slice( 0, 60 );

/** A style kept only when every colour is a hex and both fonts are the site's own. */
function readStyle( raw: Json, fonts: string[] ): SiteStyle | null {
	const colors: Record<string, string> = {};
	for ( const key of COLOR_KEYS ) {
		const value = String( raw?.colors?.[ key ] ?? '' );
		if ( ! HEX.test( value ) ) {
			return null;
		}
		colors[ key ] = value.toLowerCase();
	}
	const heading = String( raw?.heading ?? '' ).slice( 0, 60 );
	const body = String( raw?.body ?? '' ).slice( 0, 60 );
	const name = String( raw?.name ?? '' ).slice( 0, 40 ) || 'Style';
	// A saved look carries its own fonts and is applied whole: its fonts need not be in the list.
	if ( 'string' === typeof raw?.kit && /^[A-Za-z0-9_-]{1,64}$/.test( raw.kit ) ) {
		return { name, colors, heading, body, kit: raw.kit };
	}
	if ( ! fonts.includes( heading ) || ! fonts.includes( body ) ) {
		return null;
	}
	return { name, colors, heading, body };
}

/** The planner's answer, checked: null when it holds no usable plan. */
export function readPlan( raw: string, fonts: string[] ): SitePlan | null {
	const body = raw.match( /\{[\s\S]*\}/ )?.[ 0 ];
	if ( ! body ) {
		return null;
	}
	let answer: Json;
	try {
		answer = JSON.parse( body );
	} catch {
		return null;
	}
	const seen = new Set<string>();
	const pages: SitePlanPage[] = ( Array.isArray( answer?.pages ) ? answer.pages : [] ).slice( 0, MAX_PAGES ).map( ( p: Json ) => {
		const title = String( p?.title ?? '' ).trim().slice( 0, 60 );
		let slug = slugify( String( p?.slug ?? '' ) || title ) || 'page';
		while ( seen.has( slug ) ) {
			slug += '-2';
		}
		seen.add( slug );
		return { title, slug, sections: String( p?.sections ?? '' ).trim().slice( 0, 600 ), front: true === p?.front };
	} ).filter( ( p: SitePlanPage ) => p.title );
	if ( 0 === pages.length ) {
		return null;
	}
	// Exactly one front page: the first marked, else the first.
	const front = Math.max( 0, pages.findIndex( ( p ) => p.front ) );
	pages.forEach( ( p, i ) => ( p.front = i === front ) );
	const styles = ( Array.isArray( answer?.styles ) ? answer.styles : [] ).map( ( s: Json ) => readStyle( s, fonts ) ).filter( Boolean ).slice( 0, 9 ) as SiteStyle[];
	if ( 0 === styles.length ) {
		return null;
	}
	return {
		title: String( answer?.title ?? '' ).trim().slice( 0, 80 ) || 'New site',
		tagline: String( answer?.tagline ?? '' ).trim().slice( 0, 160 ),
		pages,
		header: String( answer?.header ?? '' ).trim().slice( 0, 400 ),
		footer: String( answer?.footer ?? '' ).trim().slice( 0, 400 ),
		styles,
	};
}

/** A plan as the author left it: the same checks as the planner's, so the browser cannot widen it. */
export function checkPlan( raw: Json, fonts: string[] ): SitePlan | null {
	return readPlan( JSON.stringify( raw ?? {} ), fonts );
}

/** A plan from a brief, by a model with no tools: it can say words and nothing else. */
export async function makePlan( brief: string, fonts: string[], cwd: string, signal: AbortController ): Promise<SitePlan> {
	const prompt = `Brief: ${ JSON.stringify( brief ) }\n\nColour keys: ${ COLOR_KEYS.join( ', ' ) }\nFont slugs: ${ fonts.join( ', ' ) }`;
	for ( let attempt = 0; attempt < 2; attempt++ ) {
		let answer = '';
		const stream = query( {
			prompt,
			options: {
				cwd,
				model: 'sonnet',
				maxTurns: 1,
				tools: [],
				settingSources: [],
				strictMcpConfig: true,
				mcpServers: {},
				abortController: signal,
				systemPrompt: PLANNER,
				env: { ...process.env } as Record<string, string>,
			},
		} );
		for await ( const message of stream as AsyncIterable<Json> ) {
			if ( 'result' === message.type && 'string' === typeof message.result ) {
				answer = message.result;
			}
		}
		const plan = readPlan( answer, fonts );
		if ( plan ) {
			return plan;
		}
	}
	throw new Error( 'The plan did not come back in a usable shape. Try again, or say more about the site.' );
}

/** What Blicks' design system is told: the colours as tokens, the fonts on its type roles. */
export function designPayload( style: SiteStyle ): { tokens: { color: Record<string, string> }; typeRoles: Record<string, { fontFamily: string }> } {
	const typeRoles: Record<string, { fontFamily: string }> = {};
	for ( const role of [ 'display', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6' ] ) {
		typeRoles[ role ] = { fontFamily: style.heading };
	}
	for ( const role of [ 'body', 'lead', 'small', 'caption' ] ) {
		typeRoles[ role ] = { fontFamily: style.body };
	}
	return { tokens: { color: { ...style.colors, ring: style.colors.primary } }, typeRoles };
}

/** Where each page lives once published, for menus and links. */
export const pathOf = ( page: SitePlanPage ) => ( page.front ? '/' : `/${ page.slug }/` );

/** The menu, as the header's chat is told it. */
export const menuOf = ( plan: SitePlan ) => plan.pages.map( ( p ) => `${ p.title } (${ pathOf( p ) })` ).join( ', ' );

/** What every chat of the build is told first: the whole site, so the pages agree with each other. */
function siteNote( plan: SitePlan, style: SiteStyle ): string {
	return [
		`This chat is one part of a whole site being built at once: "${ plan.title }"${ plan.tagline ? ` (${ plan.tagline })` : '' }.`,
		`Pages: ${ menuOf( plan ) }. Other chats build the other pages at the same time.`,
		`The site's colours and fonts are set already (${ style.name }: headings in ${ style.heading }, body in ${ style.body }). Use the design system's tokens, never literal colours or fonts, so every page matches.`,
		'Never invent prices, dates, names, addresses, reviews or numbers: write them as [YOUR PRICE]-style placeholders. Leave photos as image blocks the author fills, unless a stock photo tool is available to you.',
	].join( '\n' );
}

/** The first message of one page's chat. */
export function pageBrief( plan: SitePlan, style: SiteStyle, page: SitePlanPage ): string {
	return [
		siteNote( plan, style ),
		`This chat builds the page "${ page.title }"${ page.front ? ', the front page' : '' }, at ${ pathOf( page ) }.`,
		`Sections, in order: ${ page.sections }`,
		'The header and footer are built by their own chats: build only the page content between them. Link to the other pages by the paths above.',
	].join( '\n\n' );
}

/** The first message of the header's or the footer's chat. */
export function partBrief( plan: SitePlan, style: SiteStyle, area: 'header' | 'footer' ): string {
	return [
		siteNote( plan, style ),
		'header' === area
			? `This chat builds the site header: ${ plan.header } Its menu links every page, in this order, by these paths: ${ menuOf( plan ) }. Show the site name "${ plan.title }" as text.`
			: `This chat builds the site footer: ${ plan.footer }`,
	].join( '\n\n' );
}

/** Builds kept as one file each, beside the sessions, so a build survives a restart. */
export class BuildStore {
	private dir = join( dataDir(), 'builds' );

	private file( id: string ) {
		return join( this.dir, `${ id.replace( /[^\w-]/g, '' ) }.json` );
	}

	create( input: Omit<SiteBuild, 'id' | 'createdAt' | 'updatedAt'> ): SiteBuild {
		mkdirSync( this.dir, { recursive: true } );
		const now = new Date().toISOString();
		const build: SiteBuild = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
		this.save( build );
		return build;
	}

	get( id: string ): SiteBuild | null {
		const file = this.file( id );
		return existsSync( file ) ? readJson<SiteBuild | null>( file, null ) : null;
	}

	save( build: SiteBuild ): void {
		build.updatedAt = new Date().toISOString();
		writeJson( this.file( build.id ), build );
	}

	/** The newest first. */
	list(): SiteBuild[] {
		if ( ! existsSync( this.dir ) ) {
			return [];
		}
		return readdirSync( this.dir ).filter( ( f ) => f.endsWith( '.json' ) )
			.map( ( f ) => readJson<SiteBuild | null>( join( this.dir, f ), null ) )
			.filter( ( b ): b is SiteBuild => null !== b )
			.sort( ( a, b ) => b.createdAt.localeCompare( a.createdAt ) );
	}
}

/** Runs `work` over `items`, at most `limit` at a time, in order of starting. */
export async function inBatches<T>( items: T[], limit: number, work: ( item: T ) => Promise<void> ): Promise<void> {
	let next = 0;
	const lane = async () => {
		while ( next < items.length ) {
			const item = items[ next++ ];
			await work( item );
		}
	};
	await Promise.all( Array.from( { length: Math.min( limit, items.length ) }, lane ) );
}

/**
 * The header or footer a build writes: the one the page templates show (`used`, slugs read from
 * them), else the one named after its area, else the first of that area. A theme can keep several
 * headers; writing one no template shows would change nothing a visitor sees.
 */
export function pickPart( rows: PageRow[], area: 'header' | 'footer', used: string[] ): PageRow | undefined {
	const parts = rows.filter( ( r ) => 'template-parts' === r.restBase && ( r.area === area || r.slug === area ) );
	return parts.find( ( r ) => used.includes( r.slug ?? '' ) ) ?? parts.find( ( r ) => r.slug === area ) ?? parts[ 0 ];
}

/** Template-part slugs a template's content names, in order. */
export function partSlugs( content: string ): string[] {
	return [ ...content.matchAll( /<!-- wp:template-part \{[^}]*"slug":"([^"]+)"/g ) ].map( ( m ) => m[ 1 ] );
}

/** The templates whose header and footer a page shows, in the order WordPress looks for them. */
export const PAGE_TEMPLATES = [ 'front-page', 'page', 'singular', 'index' ];

/** The template-part slugs the page templates name. */
export function usedParts( templates: { slug: string; content: string }[] ): string[] {
	return PAGE_TEMPLATES.map( ( slug ) => templates.find( ( t ) => t.slug === slug ) ).filter( ( t ): t is { slug: string; content: string } => !! t ).flatMap( ( t ) => partSlugs( t.content ) );
}

/**
 * Why a Blicks Connect connection cannot build a whole site, or null. `tools` are the abilities it
 * offers, `areas` its level in each access area.
 */
export function connectBuildCheck( tools: string[], areas: Record<string, string> ): string | null {
	if ( ! tools.includes( 'blicks-connect-site-styles-set' ) ) {
		return 'Update Blicks Connect on this site to 0.5.0 or later to build a whole site.';
	}
	if ( 'write' !== areas.design ) {
		return 'This connection needs Site design set to Write. The site owner can change that under Settings → Blicks Connect.';
	}
	if ( ! [ 'drafts', 'live' ].includes( areas.content ?? '' ) ) {
		return 'This connection needs Content set to Drafts only or Live. The site owner can change that under Settings → Blicks Connect.';
	}
	return null;
}
