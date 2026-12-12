import type { AgentEvent } from '../shared/types';

const PREFIX = /^mcp__(blicks__(blicks-)?|app__|site__(blicks-connect-(blicks-)?)?)/;

/** Blicks Connect's writes to the session's post. They answer `{ id, revisionId, blocks }`. */
const CONNECT_WRITES = new Set( [ 'content-update', 'design-update-part' ] );

/** What a Connect write answered, in the shape a Blicks write answers. */
function connectWritten( name: string, json: unknown ): Record<string, unknown> | null {
	if ( ! CONNECT_WRITES.has( name ) ) {
		return null;
	}
	const result = dig( json, 'blocks' );
	return result && 'number' === typeof result.id ? { written: true, revisionId: result.revisionId ?? 0, blockCount: result.blocks ?? 0 } : null;
}

/** The first object anywhere in `value` that owns `key`. MCP adapters nest results differently. */
export function dig( value: unknown, key: string, depth = 0 ): Record<string, unknown> | null {
	if ( depth > 5 || null === value || 'object' !== typeof value ) {
		return null;
	}
	if ( ! Array.isArray( value ) && key in ( value as object ) ) {
		return value as Record<string, unknown>;
	}
	for ( const child of Object.values( value as object ) ) {
		const hit = dig( child, key, depth + 1 );
		if ( hit ) {
			return hit;
		}
	}
	return null;
}

/** A tool result's content, as text and — when it is JSON — as a value. */
export function readResult( content: unknown ): { text: string; json: unknown } {
	const text = 'string' === typeof content
		? content
		: Array.isArray( content )
			? content.map( ( b ) => ( b && 'text' === b.type ? String( b.text ) : '' ) ).join( '' )
			: '';
	try {
		return { text, json: JSON.parse( text ) };
	} catch {
		return { text, json: null };
	}
}

export function shortName( tool: string ): string {
	return tool.replace( PREFIX, '' );
}

/** The one line a chip shows for a finished tool call. */
export function summarise( name: string, ok: boolean, text: string, json: unknown ): string {
	if ( ! ok ) {
		return text.replace( /\s+/g, ' ' ).slice( 0, 160 ) || 'failed';
	}
	if ( 'validate-layout' === name ) {
		const result = dig( json, 'valid' );
		if ( result ) {
			const errors = Array.isArray( result.errors ) ? result.errors.length : 0;
			return true === result.valid ? 'clean' : `${ errors } error${ 1 === errors ? '' : 's' }`;
		}
	}
	if ( 'check-page' === name || 'view-page' === name || 'find-images' === name ) {
		return text.split( '\n' )[ 0 ].slice( 0, 80 );
	}
	if ( 'use-image' === name ) {
		const added = dig( json, 'credit' );
		return added ? String( added.credit ).slice( 0, 80 ) : '';
	}
	if ( 'update-post-layout' === name || 'edit-blocks' === name || 'edit-markup' === name || CONNECT_WRITES.has( name ) ) {
		const result = connectWritten( name, json ) ?? dig( json, 'written' );
		if ( result && true === result.written ) {
			return `${ result.blockCount } blocks · rev ${ result.revisionId }`;
		}
		const refused = dig( json, 'errors' );
		if ( refused && Array.isArray( refused.errors ) ) {
			return `refused · ${ refused.errors.length } error${ 1 === refused.errors.length ? '' : 's' }`;
		}
	}
	return '';
}

/** A block in a tool's JSON input, `"name": "blicks/heading"`: what the progress counts. */
const BLOCK_NAME = /"name"\s*:\s*"[a-z][a-z0-9-]*\/[a-z0-9-]+"/g;

/**
 * Turns the SDK's message stream into the few events the app cares about. Holds the tool-call
 * names so a result, which only carries an id, can be summarised.
 */
export class EventMapper {
	private names = new Map<string, string>();
	/** Tool calls the model is still writing, by stream block index: their input so far, and blocks counted in it. */
	private writing = new Map<number, { id: string; input: string; blocks: number }>();

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	map( msg: any ): AgentEvent[] {
		if ( ! msg || 'object' !== typeof msg ) {
			return [];
		}
		// Sub-agent chatter is not part of the conversation the author sees.
		if ( msg.parent_tool_use_id ) {
			return [];
		}
		switch ( msg.type ) {
			case 'system':
				return 'init' === msg.subtype && msg.session_id ? [ { t: 'session', sdkSessionId: msg.session_id } ] : [];
			case 'stream_event': {
				const e = msg.event;
				if ( 'content_block_delta' === e?.type && 'text_delta' === e.delta?.type ) {
					return [ { t: 'text', delta: String( e.delta.text ) } ];
				}
				// A tool call shows the moment the model starts writing it, not when its whole input (a
				// page's block tree can take a minute) is done; its chip then counts the blocks so far.
				if ( 'content_block_start' === e?.type && 'tool_use' === e.content_block?.type ) {
					const name = shortName( String( e.content_block.name ) );
					this.names.set( e.content_block.id, name );
					this.writing.set( Number( e.index ), { id: e.content_block.id, input: '', blocks: 0 } );
					return [ { t: 'tool', id: e.content_block.id, name } ];
				}
				const call = this.writing.get( Number( e?.index ) );
				if ( call && 'content_block_delta' === e?.type && 'input_json_delta' === e.delta?.type ) {
					const old = call.input.length;
					call.input += String( e.delta.partial_json );
					// Scan a little before the new text, counting only names that end in it: one split
					// across two deltas counts once.
					const from = Math.max( 0, old - 80 );
					const added = [ ...call.input.slice( from ).matchAll( BLOCK_NAME ) ].filter( ( m ) => from + ( m.index ?? 0 ) + m[ 0 ].length > old ).length;
					if ( added > 0 ) {
						call.blocks += added;
						return [ { t: 'tool_progress', id: call.id, summary: `writing · ${ call.blocks } block${ 1 === call.blocks ? '' : 's' }` } ];
					}
					return [];
				}
				if ( call && 'content_block_stop' === e?.type ) {
					this.writing.delete( Number( e.index ) );
				}
				return [];
			}
			case 'assistant': {
				const out: AgentEvent[] = [];
				for ( const block of msg.message?.content ?? [] ) {
					if ( 'text' === block.type && block.text.trim() ) {
						out.push( { t: 'assistant', text: block.text } );
					} else if ( 'tool_use' === block.type && ! this.names.has( block.id ) ) {
						// Without streaming the call first shows here; with it, it already showed at its start.
						const name = shortName( block.name );
						this.names.set( block.id, name );
						out.push( { t: 'tool', id: block.id, name } );
					}
				}
				return out;
			}
			case 'user': {
				const content = msg.message?.content;
				if ( ! Array.isArray( content ) ) {
					return [];
				}
				const out: AgentEvent[] = [];
				for ( const block of content ) {
					if ( 'tool_result' !== block.type ) {
						continue;
					}
					const name = this.names.get( block.tool_use_id ) ?? '';
					const { text, json } = readResult( block.content );
					const failed = dig( json, 'isError' )?.isError === true;
					const ok = ! block.is_error && ! failed;
					const event: AgentEvent = { t: 'tool_result', id: block.tool_use_id, ok, summary: summarise( name, ok, text, json ) };
					if ( 'check-page' === name || 'view-page' === name ) {
						event.detail = text.slice( 0, 2000 );
					}
					const written = ok ? connectWritten( name, json ) ?? ( 'update-post-layout' === name || 'edit-blocks' === name || 'edit-markup' === name ? dig( json, 'written' ) : null ) : null;
					if ( written && true === written.written ) {
						event.wrote = { revisionId: Number( written.revisionId ) || 0, blockCount: Number( written.blockCount ) || 0 };
					}
					out.push( event );
				}
				return out;
			}
			case 'result':
				return [ 'success' === msg.subtype
					? { t: 'done', ok: true }
					: { t: 'done', ok: false, error: String( msg.subtype ?? 'error' ).replace( /_/g, ' ' ) } ];
			default:
				return [];
		}
	}
}
