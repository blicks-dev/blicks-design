import type { Site } from '../shared/types';
import { authHeader } from './oauth';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
export type BlockDescription = { name: string; title?: string; description?: string; attributes?: Json; controls?: { id: string }[]; [ key: string ]: Json };

const stable = ( value: Json ): string => JSON.stringify( value, ( _k, v ) =>
	v && 'object' === typeof v && ! Array.isArray( v ) ? Object.fromEntries( Object.entries( v ).sort( ( [ a ], [ b ] ) => a.localeCompare( b ) ) ) : v );

/**
 * One document describing every block, written so nothing is said twice.
 *
 * `blicks-describe-block` answers with 35–50 KB per block, and most of it is the same style
 * controls repeated — 870 KB for 22 blocks. Read one block at a time, that is a slow model round
 * trip each. Here every control is defined once, each block lists only the controls it does *not*
 * accept and where its own definition differs, and any other field that is the same for every
 * block that has it (states, breakpoints, icon names…) is stated once.
 */
export function buildCatalog( blocks: BlockDescription[], designSystem: Json ): string {
	// The commonest definition of each control id is the shared one.
	const variants = new Map<string, Map<string, { def: Json; count: number }>>();
	for ( const block of blocks ) {
		for ( const control of block.controls ?? [] ) {
			const byDef = variants.get( control.id ) ?? new Map();
			const key = stable( control );
			byDef.set( key, { def: control, count: ( byDef.get( key )?.count ?? 0 ) + 1 } );
			variants.set( control.id, byDef );
		}
	}
	const shared = new Map<string, { def: Json; key: string }>();
	for ( const [ id, byDef ] of variants ) {
		const [ key, top ] = [ ...byDef.entries() ].sort( ( a, b ) => b[ 1 ].count - a[ 1 ].count )[ 0 ];
		shared.set( id, { def: top.def, key } );
	}

	// Any other field: shared when every block that carries it carries the same value.
	const reserved = new Set( [ 'name', 'title', 'description', 'attributes', 'controls' ] );
	const fields = new Map<string, Map<string, string[]>>();
	for ( const block of blocks ) {
		for ( const [ field, value ] of Object.entries( block ) ) {
			if ( reserved.has( field ) ) {
				continue;
			}
			const byValue = fields.get( field ) ?? new Map();
			byValue.set( stable( value ), [ ...( byValue.get( stable( value ) ) ?? [] ), block.name ] );
			fields.set( field, byValue );
		}
	}
	const sharedFields = [ ...fields ].filter( ( [ , byValue ] ) => 1 === byValue.size );
	const ownFields = new Set( [ ...fields ].filter( ( [ , byValue ] ) => byValue.size > 1 ).map( ( [ field ] ) => field ) );

	const out: string[] = [
		'# Site catalog',
		'',
		'Everything `blicks-list-blocks`, `blicks-describe-block` and `blicks-get-design-system` would',
		'tell you, fetched from this site when the app started. **Do not call those three tools**; read',
		'this instead. Call `blicks-describe-block` only for a block that is not listed here.',
		'',
		'## Design system',
		'',
		'```json',
		JSON.stringify( designSystem ),
		'```',
		'',
		'## True of every block that has the field',
		'',
	];
	for ( const [ field, byValue ] of sharedFields ) {
		const [ [ value, names ] ] = [ ...byValue ];
		const scope = names.length === blocks.length ? 'all blocks' : names.join( ', ' );
		out.push( `### ${ field } (${ scope })`, '', '```json', value, '```', '' );
	}
	out.push(
		'## Controls',
		'',
		'One line per control id: its definition wherever a block accepts it. A block accepts every',
		'control here except the ones its entry lists under `not`.',
		'',
		'```json',
		...[ ...shared.values() ].map( ( { def } ) => JSON.stringify( def ) ),
		'```',
		'',
		'## Blocks',
		'',
	);
	for ( const block of blocks ) {
		const own = new Map( ( block.controls ?? [] ).map( ( c ) => [ c.id, c ] ) );
		const entry: Record<string, Json> = { attributes: block.attributes ?? {} };
		const not = [ ...shared.keys() ].filter( ( id ) => ! own.has( id ) );
		const differs = [ ...own.values() ].filter( ( c ) => stable( c ) !== shared.get( c.id )?.key );
		if ( not.length ) {
			entry.not = not;
		}
		if ( differs.length ) {
			entry.controlsDefinedDifferentlyHere = differs;
		}
		for ( const field of ownFields ) {
			if ( field in block ) {
				entry[ field ] = block[ field ];
			}
		}
		out.push( `### ${ block.name } — ${ block.title ?? '' }`, '', block.description ?? '', '', '```json', JSON.stringify( entry ), '```', '' );
	}
	return out.join( '\n' );
}

/** Blicks Kits is on the site: its trip source is one the Loop block offers. */
export const hasKits = ( catalog: string | null | undefined ): boolean => !! catalog?.includes( '"blicks-kits/trips"' );

/** The few JSON-RPC calls the daemon makes to a site's MCP endpoint itself. `rename` maps a tool name to the one the endpoint carries. */
export class Mcp {
	private session = '';
	/** The protocol version the server agreed to; newer versions require it on every later call. */
	private version = '';
	private id = 0;

	constructor( private url: string, private auth: string, private rename: ( name: string ) => string = ( n ) => n ) {}

	private async rpc( method: string, params: Json ): Promise<Json> {
		const res = await fetch( this.url, {
			method: 'POST',
			headers: {
				authorization: this.auth,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
				...( this.session ? { 'mcp-session-id': this.session } : {} ),
				...( this.version ? { 'mcp-protocol-version': this.version } : {} ),
			},
			body: JSON.stringify( { jsonrpc: '2.0', id: ++this.id, method, params } ),
		} );
		this.session = res.headers.get( 'mcp-session-id' ) ?? this.session;
		const body = await res.json().catch( () => null );
		if ( body?.error ) {
			throw new Error( body.error.message ?? 'MCP error' );
		}
		if ( ! res.ok || ! body || ! ( 'result' in body ) ) {
			// WordPress refused before the MCP server answered: a REST error, not a JSON-RPC one.
			throw new Error( 401 === res.status || 403 === res.status
				? 'the username or password was not accepted. Copy both again from Settings → Blicks Connect.'
				: String( body?.message ?? `${ res.status } ${ res.statusText }` ) );
		}
		return body.result;
	}

	async open(): Promise<void> {
		const result = await this.rpc( 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'blicks-design', version: '0.1.0' } } );
		this.version = 'string' === typeof result?.protocolVersion ? result.protocolVersion : '2025-03-26';
	}

	/** The names of the tools the server offers this connection. */
	async tools(): Promise<string[]> {
		const result = await this.rpc( 'tools/list', {} );
		return ( result.tools ?? [] ).map( ( t: Json ) => String( t.name ) );
	}

	/** Every tool as the server describes it, schema and all. */
	async list(): Promise<Json[]> {
		return ( await this.rpc( 'tools/list', {} ) ).tools ?? [];
	}

	/** A tool call's result exactly as the server gave it, errors included. */
	raw( name: string, args: Json = {} ): Promise<Json> {
		return this.rpc( 'tools/call', { name, arguments: args } );
	}

	async call( name: string, args: Json = {} ): Promise<Json> {
		const result = await this.rpc( 'tools/call', { name: this.rename( name ), arguments: args } );
		const text = ( result.content ?? [] ).map( ( b: Json ) => b.text ?? '' ).join( '' );
		if ( result.isError ) {
			throw new Error( text.slice( 0, 200 ) || `${ name } failed` );
		}
		return result.structuredContent ?? JSON.parse( text );
	}
}

/** Blicks Connect offers Blicks' tools as `blicks-connect-blicks-*`, beside its own `blicks-connect-*`. */
export const connectName = ( name: string ): string => name.startsWith( 'blicks-' ) && ! name.startsWith( 'blicks-connect-' ) ? `blicks-connect-${ name }` : name;

/**
 * A client for Blicks' tools, called by their Blicks names (`blicks-get-post-layout`): on a Blicks
 * site its own MCP, on a Blicks Connect site with Blicks active, Connect's endpoint.
 */
export function blicksMcp( site: Pick<Site, 'url' | 'username' | 'kind'>, password: string ): Mcp {
	return 'connect' === site.kind
		? new Mcp( `${ site.url }/wp-json/blicks-connect/mcp`, authHeader( site.username, password ), connectName )
		: new Mcp( `${ site.url }/wp-json/blicks/mcp`, authHeader( site.username, password ) );
}

async function fetchCatalog( site: Site, password: string ): Promise<string> {
	const mcp = blicksMcp( site, password );
	await mcp.open();
	const [ list, designSystem ] = await Promise.all( [ mcp.call( 'blicks-list-blocks' ), mcp.call( 'blicks-get-design-system' ) ] );
	const names: string[] = ( list.blocks ?? [] ).map( ( b: Json ) => b.name );
	const blocks: BlockDescription[] = [];
	// A few at a time: quick, without leaning on a small site.
	for ( let i = 0; i < names.length; i += 4 ) {
		blocks.push( ...await Promise.all( names.slice( i, i + 4 ).map( ( name ) => mcp.call( 'blicks-describe-block', { name } ) ) ) );
	}
	return buildCatalog( blocks, designSystem );
}

/**
 * The site's catalog, read once and then again behind a turn when it is older than five minutes
 * (the author may have changed the design system on the site). Null when it cannot be had — the
 * agent then falls back to asking the site itself, exactly as before.
 */
export async function catalogFor( site: Site, password: string, blicks = 'connect' !== site.kind ): Promise<string | null> {
	return blicks
		? cachedCatalog( `${ site.id }:${ site.kind ?? 'blicks' }`, site, () => fetchCatalog( site, password ) )
		: cachedCatalog( site.id, site, () => fetchConnectCatalog( site, password ) );
}

/* ---------- Blicks Connect: the site, its design and its block examples, read once ---------- */

/** Older than this, a catalog is read again behind the turn that uses it. */
const CONNECT_FRESH_MS = 5 * 60_000;
const connectCache = new Map<string, { at: number; text: Promise<string>; stale: boolean }>();

/** The agent changed the site's design: the next turn reads the catalog again before it starts. */
export function catalogStale( siteId: string ): void {
	for ( const [ key, entry ] of connectCache ) {
		if ( key === siteId || key.startsWith( `${ siteId }:` ) ) {
			entry.stale = true;
		}
	}
}

const line = ( parts: unknown[] ) => parts.filter( ( p ) => '' !== p && undefined !== p && null !== p ).join( ' ' );
const valueOf = ( v: unknown ) => ( 'object' === typeof v && null !== v ? JSON.stringify( v ) : String( v ?? '' ) );

export async function fetchConnectCatalog( site: Pick<Site, 'url' | 'username'>, password: string ): Promise<string> {
	const mcp = new Mcp( `${ site.url }/wp-json/blicks-connect/mcp`, authHeader( site.username, password ) );
	await mcp.open();
	const call = ( name: string, args: Json = {} ) => mcp.call( `blicks-connect-${ name }`, args );
	const [ info, design, index, list ] = await Promise.all( [
		call( 'get-site-info' ),
		call( 'site-get-design' ).catch( () => null ),
		call( 'site-get-block-examples' ).catch( () => null ),
		call( 'site-list-blocks' ).catch( () => null ),
	] );
	const names = Object.keys( index?.available ?? {} );
	const examples: Json[] = names.length ? ( await call( 'site-get-block-examples', { names } ).catch( () => null ) )?.examples ?? [] : [];
	return buildConnectCatalog( info, design, examples, ( list?.blocks ?? [] ).map( ( b: Json ) => String( b.name ) ) );
}

/** The catalog as text, after the rules. Exported for its test. */
export function buildConnectCatalog( info: Json, design: Json, examples: Json[], blocks: string[] ): string {
	const areas = Object.entries( info?.connection?.areas ?? {} ).map( ( [ k, v ] ) => `${ k } ${ ( v as Json )?.level ?? '?' }` ).join( ', ' );
	const tokens = ( title: string, items: Json[] | undefined, value: ( t: Json ) => unknown ) => items?.length
		? [ `### ${ title }`, ...items.map( ( t ) => `- \`${ t.slug }\`: ${ valueOf( value( t ) ) }${ t.name && t.name !== t.slug ? ` (${ t.name })` : '' }` ) ]
		: [];
	const out = [
		'# Site catalog',
		'',
		'Read from this site by the app when this conversation started. It holds what `get-site-info`, `site-get-design` and `site-get-block-examples` return: **do not call those three**. Call `site-list-blocks` with names only for a block that has no example below. After you change the site\'s design (global styles), read `site-get-design` again, since this copy is then out of date.',
		'',
		'## Site',
		`- ${ line( [ info?.name, info?.url ] ) }; WordPress ${ info?.wordpress ?? '?' }; theme ${ info?.theme?.name ?? '?' }${ info?.theme?.blockTheme ? ' (a block theme)' : '' }`,
		`- What this connection may do: ${ areas || 'unknown' }. Content at \`read\` means look, never write; images upload only with media at \`upload\`.`,
		...( 'string' === typeof info?.kits ? [ `- Blicks Kits ${ info.kits } is active: \`kits-get-guide\` and \`kits-list-trips\` are offered.` ] : [] ),
	];
	if ( design ) {
		out.push( '', '## Design tokens (use the slugs)',
			...tokens( 'Colours', design.palette, ( t ) => t.color ),
			...tokens( 'Gradients', design.gradients, ( t ) => t.gradient ),
			...tokens( 'Font sizes', design.fontSizes, ( t ) => t.fluid ? { size: t.size, fluid: t.fluid } : t.size ),
			...tokens( 'Font families', design.fontFamilies, ( t ) => t.fontFamily ),
			...tokens( 'Spacing', design.spacingSizes, ( t ) => t.size ),
		);
		if ( design.layout && Object.keys( design.layout ).length ) {
			out.push( '### Layout', `- ${ valueOf( design.layout ) }` );
		}
		if ( design.globalStyles && Object.keys( design.globalStyles ).length ) {
			out.push( '### Global styles', `- ${ valueOf( design.globalStyles ) }` );
		}
	}
	if ( blocks.length ) {
		out.push( '', '## Blocks this site has', blocks.join( ', ' ) );
	}
	if ( examples.length ) {
		out.push( '', '## Block examples', 'Real markup this site\'s block editor wrote. Start every block from the example of the same block.' );
		for ( const ex of examples ) {
			out.push( '', `### ${ ex.block } — ${ ex.name }`, '```html', String( ex.markup ?? '' ).trim(), '```' );
		}
	}
	return out.join( '\n' );
}

async function cachedCatalog( key: string, site: Site, fetch: () => Promise<string> ): Promise<string | null> {
	const read = () => ( { at: Date.now(), text: fetch(), stale: false } );
	let entry = connectCache.get( key );
	if ( ! entry || entry.stale ) {
		entry = read();
		connectCache.set( key, entry );
	} else if ( Date.now() - entry.at > CONNECT_FRESH_MS ) {
		// Used as it is now; a fresh copy replaces it only if it reads differently, since a new
		// catalog means new rules and a new model process for the session.
		const old = entry;
		old.at = Date.now();
		const next = read();
		void Promise.all( [ old.text, next.text ] ).then( ( [ a, b ] ) => a !== b && connectCache.get( key ) === old && connectCache.set( key, next ) ).catch( () => undefined );
	}
	const mine = entry;
	try {
		return await mine.text;
	} catch ( e ) {
		connectCache.get( key ) === mine && connectCache.delete( key );
		console.error( `Catalog for ${ site.name }: ${ ( e as Error ).message }` );
		return null;
	}
}
