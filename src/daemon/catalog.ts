import type { Site } from '../shared/types';
import { basicAuth } from './sites';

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

/** The few MCP calls the daemon makes itself, over the site's streamable-HTTP endpoint. */
/** The few JSON-RPC calls the daemon makes to a site's Blicks MCP itself. */
export class Mcp {
	private session = '';
	private id = 0;

	constructor( private url: string, private auth: string ) {}

	private async rpc( method: string, params: Json ): Promise<Json> {
		const res = await fetch( this.url, {
			method: 'POST',
			headers: {
				authorization: this.auth,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
				...( this.session ? { 'mcp-session-id': this.session } : {} ),
			},
			body: JSON.stringify( { jsonrpc: '2.0', id: ++this.id, method, params } ),
		} );
		this.session = res.headers.get( 'mcp-session-id' ) ?? this.session;
		const body = await res.json();
		if ( body.error ) {
			throw new Error( body.error.message ?? 'MCP error' );
		}
		return body.result;
	}

	async open(): Promise<void> {
		await this.rpc( 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'blicks-design', version: '0.1.0' } } );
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
		const result = await this.rpc( 'tools/call', { name, arguments: args } );
		const text = ( result.content ?? [] ).map( ( b: Json ) => b.text ?? '' ).join( '' );
		if ( result.isError ) {
			throw new Error( text.slice( 0, 200 ) || `${ name } failed` );
		}
		return result.structuredContent ?? JSON.parse( text );
	}
}

const cache = new Map<string, Promise<string>>();

async function fetchCatalog( site: Site, password: string ): Promise<string> {
	const mcp = new Mcp( `${ site.url }/wp-json/blicks/mcp`, basicAuth( site.username, password ) );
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
 * The site's catalog, fetched once per launch. Null when it cannot be had — the agent then falls
 * back to asking the site itself, exactly as before.
 */
export async function catalogFor( site: Site, password: string ): Promise<string | null> {
	if ( 'connect' === site.kind ) {
		// Core blocks: the agent reads the design and the examples from the site itself.
		return null;
	}
	let pending = cache.get( site.id );
	if ( ! pending ) {
		pending = fetchCatalog( site, password );
		cache.set( site.id, pending );
		pending.catch( () => cache.delete( site.id ) );
	}
	try {
		return await pending;
	} catch ( e ) {
		console.error( `Catalog for ${ site.name }: ${ ( e as Error ).message }` );
		return null;
	}
}
