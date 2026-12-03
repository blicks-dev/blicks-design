/**
 * A small Markdown reader for the agent's replies: enough for what it writes (headings, lists,
 * code, tables, emphasis, links), nothing more. It produces plain data — the renderer turns that
 * into elements, so no reply is ever set as HTML.
 */

export type Block =
	| { t: 'p'; text: string }
	| { t: 'h'; level: number; text: string }
	| { t: 'code'; text: string }
	| { t: 'ul' | 'ol'; items: string[] }
	| { t: 'table'; head: string[]; rows: string[][] };

export type Span =
	| { t: 'text'; text: string }
	| { t: 'code'; text: string }
	| { t: 'strong' | 'em'; spans: Span[] }
	| { t: 'link'; href: string; spans: Span[] };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^\s*```/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cells = ( line: string ) => line.trim().replace( /^\||\|$/g, '' ).split( '|' ).map( ( c ) => c.trim() );

export function parse( source: string ): Block[] {
	const lines = source.replace( /\r\n?/g, '\n' ).split( '\n' );
	const blocks: Block[] = [];
	let para: string[] = [];
	const flush = () => {
		if ( para.length ) {
			blocks.push( { t: 'p', text: para.join( '\n' ) } );
			para = [];
		}
	};

	for ( let i = 0; i < lines.length; i++ ) {
		const line = lines[ i ];

		if ( FENCE.test( line ) ) {
			flush();
			const body: string[] = [];
			// A reply still arriving has no closing fence yet: the rest is the code.
			for ( i++; i < lines.length && ! FENCE.test( lines[ i ] ); i++ ) {
				body.push( lines[ i ] );
			}
			blocks.push( { t: 'code', text: body.join( '\n' ) } );
			continue;
		}

		const heading = HEADING.exec( line );
		if ( heading ) {
			flush();
			blocks.push( { t: 'h', level: heading[ 1 ].length, text: heading[ 2 ].trim() } );
			continue;
		}

		if ( line.includes( '|' ) && i + 1 < lines.length && lines[ i + 1 ].includes( '-' ) && RULE.test( lines[ i + 1 ] ) ) {
			flush();
			const head = cells( line );
			const rows: string[][] = [];
			for ( i += 2; i < lines.length && lines[ i ].includes( '|' ) && lines[ i ].trim(); i++ ) {
				rows.push( cells( lines[ i ] ) );
			}
			i--;
			blocks.push( { t: 'table', head, rows } );
			continue;
		}

		const kind = BULLET.test( line ) ? 'ul' : NUMBER.test( line ) ? 'ol' : null;
		if ( kind ) {
			flush();
			const pattern = 'ul' === kind ? BULLET : NUMBER;
			const items: string[] = [];
			for ( ; i < lines.length; i++ ) {
				const item = pattern.exec( lines[ i ] );
				if ( item ) {
					items.push( item[ 1 ] );
				} else if ( items.length && /^\s+\S/.test( lines[ i ] ) ) {
					// An indented line carries on the item above it.
					items[ items.length - 1 ] += ' ' + lines[ i ].trim();
				} else {
					break;
				}
			}
			i--;
			blocks.push( { t: kind, items } );
			continue;
		}

		if ( ! line.trim() ) {
			flush();
			continue;
		}
		para.push( line );
	}
	flush();
	return blocks;
}

// Code first, so marks inside it stay literal. Links only to http(s): nothing else is a link.
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(\*[^*\s](?:[^*\n]*[^*\s])?\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))/g;

export function spans( text: string ): Span[] {
	const out: Span[] = [];
	let last = 0;
	for ( const match of text.matchAll( INLINE ) ) {
		const at = match.index ?? 0;
		if ( at > last ) {
			out.push( { t: 'text', text: text.slice( last, at ) } );
		}
		const whole = match[ 0 ];
		if ( match[ 1 ] ) {
			out.push( { t: 'code', text: whole.slice( 1, -1 ) } );
		} else if ( match[ 2 ] ) {
			out.push( { t: 'strong', spans: spans( whole.slice( 2, -2 ) ) } );
		} else if ( match[ 3 ] ) {
			out.push( { t: 'em', spans: spans( whole.slice( 1, -1 ) ) } );
		} else {
			out.push( { t: 'link', href: match[ 6 ], spans: spans( match[ 5 ] ) } );
		}
		last = at + whole.length;
	}
	if ( last < text.length ) {
		out.push( { t: 'text', text: text.slice( last ) } );
	}
	return out;
}
