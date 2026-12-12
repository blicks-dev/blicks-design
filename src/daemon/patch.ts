import type { Site } from '../shared/types';
import { blicksMcp, type Mcp } from './catalog';
import { authHeader } from './oauth';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/**
 * One change to a page's layout, named by the `uniqueId` of the block it touches. The agent sends
 * these instead of writing the whole page out again: the page is patched here and written back.
 */
export type Op =
	| { op: 'set'; id: string; attributes?: Record<string, Json>; blicks?: Record<string, Json> }
	| { op: 'replace'; id: string; block: Json }
	| { op: 'remove'; id: string }
	| { op: 'insert'; ref?: string; where: Where; blocks: Json[] }
	| { op: 'move'; id: string; ref?: string; where: Where };

export type Where = 'before' | 'after' | 'start' | 'end';

type Spot = { list: Json[]; index: number; block: Json };

function locate( blocks: Json[], id: string ): Spot | null {
	for ( let index = 0; index < blocks.length; index++ ) {
		const block = blocks[ index ];
		if ( id === block?.attributes?.uniqueId ) {
			return { list: blocks, index, block };
		}
		const inner = Array.isArray( block?.innerBlocks ) ? locate( block.innerBlocks, id ) : null;
		if ( inner ) {
			return inner;
		}
	}
	return null;
}

const holds = ( block: Json, id: string ): boolean => id === block?.attributes?.uniqueId || ( block?.innerBlocks ?? [] ).some( ( b: Json ) => holds( b, id ) );

/** Attributes that hold words, a link or an icon: changing one moves nothing on the page. */
const WORDING = new Set( [ 'content', 'text', 'label', 'desc', 'url', 'alt', 'icon', 'title', 'placeholder' ] );

/** Whether a set of edits changed only wording, links or icons, so there is no layout to look at after. */
export function wordingOnly( ops: Op[] ): boolean {
	return ops.length > 0 && ops.every( ( op ) => 'set' === op.op && ! op.blicks && Object.keys( op.attributes ?? {} ).every( ( key ) => WORDING.has( key ) ) );
}

/** Puts blocks at a place: beside `ref`, or inside it (the page itself when there is no `ref`). */
function place( blocks: Json[], ref: string | undefined, where: Where, added: Json[] ): string | null {
	if ( 'before' === where || 'after' === where ) {
		const at = ref ? locate( blocks, ref ) : null;
		if ( ! at ) {
			return `"${ where }" needs "ref", the uniqueId of a block on the page${ ref ? `; there is no "${ ref }"` : '' }.`;
		}
		at.list.splice( at.index + ( 'after' === where ? 1 : 0 ), 0, ...added );
		return null;
	}
	let into = blocks;
	if ( ref ) {
		const at = locate( blocks, ref );
		if ( ! at ) {
			return `There is no block "${ ref }" to put that in.`;
		}
		if ( 'string' === typeof at.block.markup ) {
			return `"${ ref }" is another plugin's block: nothing can be put inside it.`;
		}
		at.block.innerBlocks ??= [];
		into = at.block.innerBlocks;
	}
	into.splice( 'start' === where ? 0 : into.length, 0, ...added );
	return null;
}

/** `null` takes a key away; anything else sets it. */
function merge( into: Record<string, Json>, from: Record<string, Json> ): void {
	for ( const [ key, value ] of Object.entries( from ) ) {
		if ( null === value ) {
			delete into[ key ];
		} else {
			into[ key ] = value;
		}
	}
}

/**
 * Applies the changes to a layout in place, in order. All or nothing: any change that cannot be
 * made is reported and the caller writes nothing.
 */
export function applyOps( blocks: Json[], ops: Op[] ): string[] {
	const errors: string[] = [];
	ops.forEach( ( op, n ) => {
		const fail = ( why: string ) => errors.push( `edits[${ n }] (${ op.op }): ${ why }` );
		if ( 'insert' === op.op ) {
			if ( ! Array.isArray( op.blocks ) || 0 === op.blocks.length ) {
				return fail( '"blocks" must hold at least one block.' );
			}
			const why = place( blocks, op.ref, op.where, op.blocks );
			return why ? fail( why ) : undefined;
		}
		const at = locate( blocks, op.id );
		if ( ! at ) {
			return fail( `there is no block with uniqueId "${ op.id }" on the page. Read the layout again.` );
		}
		const foreign = 'string' === typeof at.block.markup;
		switch ( op.op ) {
			case 'set':
				if ( foreign ) {
					return fail( 'another plugin\'s block cannot be changed, only moved or removed.' );
				}
				if ( op.attributes ) {
					const { uniqueId, ...rest } = op.attributes;
					void uniqueId; // A block keeps the id it has.
					at.block.attributes ??= {};
					merge( at.block.attributes, rest );
				}
				if ( op.blicks ) {
					at.block.blicks ??= {};
					merge( at.block.blicks, op.blicks );
					if ( 0 === Object.keys( at.block.blicks ).length ) {
						delete at.block.blicks;
					}
				}
				if ( ! op.attributes && ! op.blicks ) {
					return fail( 'give "attributes", "blicks" or both.' );
				}
				return;
			case 'replace':
				if ( ! op.block || 'string' !== typeof op.block.name ) {
					return fail( '"block" must be a block with a "name".' );
				}
				at.list[ at.index ] = op.block;
				return;
			case 'remove':
				at.list.splice( at.index, 1 );
				return;
			case 'move': {
				if ( op.ref && holds( at.block, op.ref ) ) {
					return fail( 'a block cannot be moved into or beside itself.' );
				}
				at.list.splice( at.index, 1 );
				const why = place( blocks, op.ref, op.where, [ at.block ] );
				if ( why ) {
					at.list.splice( at.index, 0, at.block );
					return fail( why );
				}
				return;
			}
		}
	} );
	return errors;
}

/**
 * `at` names the page (`{ id }`) or a trip template (`{ template, previewWith }`), as `layoutArgs` gives it.
 * Reads the page (unless the caller already has it), applies the changes, writes it back through the site's own Blicks. The answer
 * has the shape `blicks-update-post-layout` gives, so a refusal reads the same either way.
 */
export async function patchPost( site: Site, password: string, at: Record<string, string | number>, ops: Op[], known?: Json[] ): Promise<Json> {
	const mcp = blicksMcp( site, password );
	await mcp.open();
	// `known` is the layout as the agent read it a moment ago, in this same turn: no need to ask again.
	const blocks: Json[] = known ? structuredClone( known ) : ( await mcp.call( 'blicks-get-post-layout', at ) ).blocks ?? [];
	const errors = applyOps( blocks, ops );
	if ( errors.length ) {
		return { written: false, errors: errors.map( ( message ) => ( { path: 'edits', reason: 'edit', message } ) ), note: 'Nothing was written. Fix every edit and send them all again.' };
	}
	return mcp.call( 'blicks-update-post-layout', { ...at, blocks } );
}
