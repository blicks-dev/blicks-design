/**
 * Block markup as a tree that writes itself back byte for byte.
 *
 * On a Blicks Connect site the agent writes core block markup, and the only write the site offers
 * replaces the whole post. Writing a fifty-block page out again to change one sentence costs the
 * model most of a minute. These edits let it send only what changes: the app applies them to the
 * page as it is saved and writes the result. Every block an edit does not touch comes back exactly
 * as it was read — the tree keeps the original text of each delimiter and of the HTML between
 * child blocks, and never re-serialises from attributes.
 *
 * A block is addressed by its path: `0.2.1` is the first top-level block, its third inner block,
 * that one's second. Blicks Connect reports refused writes with the same numbering.
 */

export type Block = {
	/** `core/paragraph`, `my-plugin/thing`. */
	name: string;
	/** The opening delimiter as written, `<!-- wp:paragraph {"…"} -->`; the whole of a void block. */
	open: string;
	/** The closing delimiter as written; empty for a void block. */
	close: string;
	/** The HTML around and between the inner blocks, in order, with the inner blocks among it. */
	parts: Part[];
};
export type Part = string | Block;

export type MarkupOp =
	| { op: 'replace'; path: string; markup: string }
	| { op: 'remove'; path: string }
	| { op: 'insert'; path?: string; where: 'before' | 'after' | 'start' | 'end'; markup: string }
	| { op: 'move'; path: string; ref?: string; where: 'before' | 'after' | 'start' | 'end' }
	| { op: 'text'; path?: string; find: string; replace: string };

/** Between two sibling blocks, as the block editor writes it. */
const GAP = '\n\n';

// The delimiter grammar of WordPress's block parser: an optional slash, the name, optional JSON
// attributes, an optional self-closing slash. The serializer escapes `--` inside the JSON, so the
// first `}` followed by the end of the comment closes the attributes.
const DELIMITER = /<!--\s+(\/)?wp:([a-z][a-z0-9_-]*(?:\/[a-z][a-z0-9_-]*)?)\s+(?:\{[\s\S]*?\}\s+)?(\/)?-->/g;

const fullName = ( raw: string ) => ( raw.includes( '/' ) ? raw : `core/${ raw }` );

/** The page's top level: a nameless block whose parts are the page. */
export function parse( source: string ): Block {
	const root: Block = { name: '', open: '', close: '', parts: [] };
	const stack: Block[] = [ root ];
	let at = 0;
	for ( const m of source.matchAll( DELIMITER ) ) {
		const top = stack[ stack.length - 1 ];
		if ( m.index > at ) {
			top.parts.push( source.slice( at, m.index ) );
		}
		at = m.index + m[ 0 ].length;
		const name = fullName( m[ 2 ] );
		if ( m[ 1 ] ) {
			if ( top === root || top.name !== name ) {
				throw new Error( `A closing ${ name } delimiter has no matching opening one.` );
			}
			top.close = m[ 0 ];
			stack.pop();
		} else if ( m[ 3 ] ) {
			top.parts.push( { name, open: m[ 0 ], close: '', parts: [] } );
		} else {
			const block: Block = { name, open: m[ 0 ], close: '', parts: [] };
			top.parts.push( block );
			stack.push( block );
		}
	}
	if ( stack.length > 1 ) {
		throw new Error( `${ stack[ stack.length - 1 ].name } is opened but never closed.` );
	}
	if ( at < source.length ) {
		root.parts.push( source.slice( at ) );
	}
	return root;
}

export const serialize = ( block: Block ): string => block.open + block.parts.map( ( p ) => ( 'string' === typeof p ? p : serialize( p ) ) ).join( '' ) + block.close;

export const inner = ( block: Block ): Block[] => block.parts.filter( ( p ): p is Block => 'string' !== typeof p );

export function count( block: Block ): number {
	return inner( block ).reduce( ( n, b ) => n + 1 + count( b ), 0 );
}

export function at( root: Block, path: string ): Block {
	if ( ! /^\d+(\.\d+)*$/.test( path ) ) {
		throw new Error( `"${ path }" is not a block path: use numbers with dots, such as 0.2.1.` );
	}
	let block = root;
	for ( const i of path.split( '.' ).map( Number ) ) {
		const next = inner( block )[ i ];
		if ( ! next ) {
			throw new Error( `There is no block at ${ path }.` );
		}
		block = next;
	}
	return block;
}

function parentOf( root: Block, child: Block ): Block | null {
	for ( const b of inner( root ) ) {
		if ( b === child ) {
			return root;
		}
		const found = parentOf( b, child );
		if ( found ) {
			return found;
		}
	}
	return null;
}

const blank = ( p: Part | undefined ) => 'string' === typeof p && '' === p.trim();

/** The blocks a piece of markup holds, without the whitespace around them. */
function blocksOf( markup: string ): Part[] {
	const parsed = parse( markup );
	const loose = parsed.parts.filter( ( p ) => 'string' === typeof p && '' !== p.trim() );
	if ( loose.length ) {
		throw new Error( `Markup must be whole blocks only; this is outside any block: ${ String( loose[ 0 ] ).trim().slice( 0, 60 ) }` );
	}
	const blocks = inner( parsed );
	if ( ! blocks.length ) {
		throw new Error( 'The markup holds no block.' );
	}
	return blocks.flatMap( ( b, i ) => ( i ? [ GAP, b ] : [ b ] ) );
}

/** Takes a block out of its parent, with one of the gaps that set it off from its siblings. */
function detach( root: Block, block: Block ): void {
	const parent = parentOf( root, block );
	if ( ! parent ) {
		throw new Error( 'That block was already removed by an earlier edit.' );
	}
	const i = parent.parts.indexOf( block );
	if ( blank( parent.parts[ i + 1 ] ) && 'string' !== typeof parent.parts[ i + 2 ] ) {
		parent.parts.splice( i, 2 );
	} else if ( blank( parent.parts[ i - 1 ] ) && 'string' !== typeof parent.parts[ i - 2 ] ) {
		parent.parts.splice( i - 1, 2 );
	} else {
		parent.parts.splice( i, 1 );
	}
}

function place( root: Block, ref: Block, where: 'before' | 'after' | 'start' | 'end', blocks: Part[] ): void {
	if ( 'start' === where || 'end' === where ) {
		const kids = inner( ref );
		if ( ! kids.length ) {
			if ( ref !== root ) {
				throw new Error( `${ ref.name } has no inner blocks to place new ones beside: replace it whole instead.` );
			}
			root.parts.push( ...blocks );
			return;
		}
		place( root, 'start' === where ? kids[ 0 ] : kids[ kids.length - 1 ], 'start' === where ? 'before' : 'after', blocks );
		return;
	}
	const parent = parentOf( root, ref );
	if ( ! parent ) {
		throw new Error( 'That block was removed by an earlier edit.' );
	}
	const i = parent.parts.indexOf( ref );
	parent.parts.splice( 'before' === where ? i : i + 1, 0, ...( 'before' === where ? [ ...blocks, GAP ] : [ GAP, ...blocks ] ) );
}

/**
 * Applies the edits in order. Every path names a block of the page as it was given, before any
 * edit, so the agent can number them all from one reading.
 */
export function applyOps( source: string, ops: MarkupOp[] ): string {
	const root = parse( source );
	const resolve = ( path?: string ) => ( undefined === path || '' === path ? root : at( root, path ) );
	const targets = ops.map( ( op ) => ( {
		block: resolve( op.path ),
		ref: 'move' === op.op ? resolve( op.ref ) : null,
	} ) );
	ops.forEach( ( op, n ) => {
		const { block, ref } = targets[ n ];
		const which = `Edit ${ n + 1 } (${ op.op }${ op.path ? ` ${ op.path }` : '' })`;
		try {
			if ( 'text' !== op.op && 'insert' !== op.op && block === root ) {
				throw new Error( 'needs the path of a block.' );
			}
			switch ( op.op ) {
				case 'replace': {
					const parent = parentOf( root, block );
					if ( ! parent ) {
						throw new Error( 'that block was removed by an earlier edit.' );
					}
					parent.parts.splice( parent.parts.indexOf( block ), 1, ...blocksOf( op.markup ) );
					break;
				}
				case 'remove':
					detach( root, block );
					break;
				case 'insert':
					place( root, block, op.where, blocksOf( op.markup ) );
					break;
				case 'move':
					if ( ref === block || ( ref && parentOf( block, ref ) ) ) {
						throw new Error( 'a block cannot move beside or into itself.' );
					}
					detach( root, block );
					place( root, ref ?? root, op.where, [ block ] );
					break;
				case 'text': {
					const was = serialize( block );
					const seen = op.find ? was.split( op.find ).length - 1 : 0;
					if ( 1 !== seen ) {
						throw new Error( 0 === seen ? `"${ op.find.slice( 0, 60 ) }" is not in ${ block === root ? 'the page' : 'that block' }.` : `"${ op.find.slice( 0, 60 ) }" is there ${ seen } times: give more of the text around it, or a path.` );
					}
					const now = parse( was.replace( op.find, () => op.replace ) );
					if ( block === root ) {
						root.parts = now.parts;
					} else {
						const [ only ] = inner( now );
						if ( 1 !== inner( now ).length || now.parts.length !== 1 ) {
							throw new Error( 'the change would no longer leave one block there.' );
						}
						Object.assign( block, only );
					}
					break;
				}
			}
		} catch ( e ) {
			throw new Error( `${ which }: ${ ( e as Error ).message }` );
		}
	} );
	return serialize( root );
}

/** Text a block shows itself, without its inner blocks' text: for the outline. */
function ownText( block: Block ): string {
	return block.parts.filter( ( p ): p is string => 'string' === typeof p ).join( ' ' )
		.replace( /<[^>]*>/g, ' ' ).replace( /&nbsp;/g, ' ' ).replace( /\s+/g, ' ' ).trim();
}

/**
 * One line per block, with its path: what the edits name. Long pages stop at `max` lines.
 */
export function outline( source: string, max = 400 ): string {
	const lines: string[] = [];
	const walk = ( block: Block, path: string, depth: number ) => {
		inner( block ).forEach( ( b, i ) => {
			const here = path ? `${ path }.${ i }` : String( i );
			if ( lines.length < max ) {
				const text = ownText( b );
				lines.push( `${ '  '.repeat( depth ) }${ here } ${ b.name }${ text ? ` “${ text.length > 60 ? `${ text.slice( 0, 59 ) }…` : text }”` : '' }` );
			}
			walk( b, here, depth + 1 );
		} );
	};
	walk( parse( source ), '', 0 );
	const total = count( parse( source ) );
	return lines.join( '\n' ) + ( total > lines.length ? `\n… ${ total - lines.length } more blocks` : '' );
}
