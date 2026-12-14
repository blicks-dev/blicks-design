import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AgentEvent } from '../shared/types';
import { appTools, noteLayout, permit, siteMcp, sitePrefix, withheld, type Base, type Hands } from './agent';
import { Mcp } from './catalog';
import { EventMapper } from './events';

/**
 * The app's tools and the site's, served as one MCP server to a coding CLI other than Claude
 * Code. Claude Code gets them in-process; any other CLI is pointed at
 * `http://127.0.0.1:<port>/mcp/<token>` for the length of one turn.
 *
 * Everything the app holds an agent to is enforced here rather than left to the CLI: the same
 * permission check runs before every call, the withheld tools are not listed, and the site is
 * called by the daemon, so the CLI is never given the site's password.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

type Door = {
	base: Base;
	hands: Hands;
	onEvent: ( event: AgentEvent ) => void;
	mapper: EventMapper;
	site: Promise<Mcp> | null;
	listed: Promise<Json[]> | null;
	calls: number;
};

const doors = new Map<string, Door>();
const CALLS_PER_TURN = 400;
const said = ( text: string ) => ( { content: [ { type: 'text', text } ], isError: true } );

/** Opens the tools to one turn. The token is the only key; closing it ends the access. */
export function openGateway( base: Base, hands: Hands, onEvent: ( event: AgentEvent ) => void ): { token: string; close: () => void } {
	const token = randomBytes( 24 ).toString( 'hex' );
	doors.set( token, { base, hands, onEvent, mapper: new EventMapper(), site: null, listed: null, calls: 0 } );
	return { token, close: () => void doors.delete( token ) };
}

function siteOf( door: Door ): Promise<Mcp> {
	return ( door.site ??= ( async () => {
		const { url, auth } = siteMcp( door.base.site, door.base.password );
		const mcp = new Mcp( url, auth );
		await mcp.open();
		return mcp;
	} )() );
}

const own = ( door: Door ) => appTools( door.base, () => door.hands );

/** Every tool this turn may see, under the name the rules use for it. */
async function list( door: Door ): Promise<Json[]> {
	const prefix = sitePrefix( door.base.site );
	const hidden = new Set( withheld( door.base.site ) );
	const site = await ( door.listed ??= siteOf( door ).then( ( mcp ) => mcp.list() ) );
	return [
		...own( door ).map( ( t ) => ( {
			name: t.name,
			description: t.description,
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			inputSchema: z.toJSONSchema( z.object( t.inputSchema as any ) ),
		} ) ),
		...site
			.filter( ( t ) => ! hidden.has( prefix + t.name ) )
			.map( ( t ) => ( { name: t.name, description: t.description ?? '', inputSchema: t.inputSchema ?? { type: 'object' } } ) ),
	];
}

async function call( door: Door, name: string, args: Record<string, unknown> ): Promise<Json> {
	if ( ++door.calls > CALLS_PER_TURN ) {
		return said( 'Too many tool calls for one message. Stop and tell the author where things stand.' );
	}
	const mine = own( door ).find( ( t ) => t.name === name );
	const full = mine ? `mcp__app__${ name }` : sitePrefix( door.base.site ) + name;
	const id = `gw_${ randomBytes( 8 ).toString( 'hex' ) }`;
	const asked = { type: 'assistant', message: { content: [ { type: 'tool_use', id, name: full, input: args } ] } };
	noteLayout( asked, door.hands, door.base.session.postId );
	door.mapper.map( asked ).forEach( door.onEvent );

	let result: Json;
	try {
		const verdict = permit( door.base, door.hands, full, args );
		if ( ! verdict.allow ) {
			result = said( verdict.why ?? 'Not allowed.' );
		} else if ( mine ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const parsed = z.object( mine.inputSchema as any ).safeParse( args );
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			result = parsed.success ? await ( mine.handler as any )( parsed.data, {} ) : said( `Wrong input: ${ parsed.error.issues.map( ( i ) => `${ i.path.join( '.' ) || 'input' }: ${ i.message }` ).join( '; ' ) }` );
		} else {
			result = await ( await siteOf( door ) ).raw( name, args );
		}
	} catch ( e ) {
		result = said( ( e as Error ).message );
	}
	const answered = { type: 'user', message: { content: [ { type: 'tool_result', tool_use_id: id, content: result?.content ?? [], is_error: true === result?.isError } ] } };
	noteLayout( answered, door.hands, door.base.session.postId );
	door.mapper.map( answered ).forEach( door.onEvent );
	// Structured output is left out: a client that checks it against a schema it was not given would refuse it.
	return { content: result?.content ?? [], ...( result?.isError ? { isError: true } : {} ) };
}

async function answer( door: Door, msg: Json ): Promise<Json | null> {
	const reply = ( result: Json ) => ( { jsonrpc: '2.0', id: msg.id, result } );
	if ( undefined === msg?.id || null === msg.id ) {
		return null; // A notification: nothing to say back.
	}
	try {
		switch ( msg.method ) {
			case 'initialize':
				return reply( {
					protocolVersion: [ '2025-06-18', '2025-03-26', '2024-11-05' ].includes( msg.params?.protocolVersion ) ? msg.params.protocolVersion : '2025-03-26',
					capabilities: { tools: {} },
					serverInfo: { name: 'blicks-design', version: '0.1.2' },
				} );
			case 'ping':
				return reply( {} );
			case 'tools/list':
				return reply( { tools: await list( door ) } );
			case 'tools/call':
				return reply( await call( door, String( msg.params?.name ?? '' ), ( msg.params?.arguments && 'object' === typeof msg.params.arguments ? msg.params.arguments : {} ) as Record<string, unknown> ) );
			case 'resources/list':
				return reply( { resources: [] } );
			case 'prompts/list':
				return reply( { prompts: [] } );
			default:
				return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unknown method: ${ msg.method }` } };
		}
	} catch ( e ) {
		return { jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: ( e as Error ).message } };
	}
}

/**
 * One HTTP exchange with a CLI. `null` when the token opens nothing; otherwise the status and,
 * when there is something to say, the JSON to say it with.
 */
export async function gateway( token: string, method: string, body: Json ): Promise<{ status: number; body?: Json } | null> {
	const door = doors.get( token );
	if ( ! door ) {
		return null;
	}
	if ( 'POST' !== method ) {
		return { status: 405 }; // No server-sent stream and no session to end.
	}
	if ( Array.isArray( body ) ) {
		const replies = ( await Promise.all( body.map( ( m ) => answer( door, m ) ) ) ).filter( Boolean );
		return replies.length ? { status: 200, body: replies } : { status: 202 };
	}
	const one = await answer( door, body );
	return one ? { status: 200, body: one } : { status: 202 };
}
