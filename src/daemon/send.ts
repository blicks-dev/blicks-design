import type { Site } from '../shared/types';
import { Mcp } from './catalog';
import { basicAuth } from './sites';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export type SendResult = { postId: number; blockCount: number; localLinks: string[] };

/**
 * Every URL in a layout that points back at the site it came from. Those files live only there —
 * an image uploaded to the sandbox does not exist on the site the page is sent to.
 */
export function localLinks( blocks: unknown, origin: string ): string[] {
	const found = new Set<string>();
	const hosts = [ origin, origin.replace( '127.0.0.1', 'localhost' ) ].map( ( o ) => o.replace( /\/$/, '' ) );
	const walk = ( value: unknown ): void => {
		if ( 'string' === typeof value ) {
			for ( const url of value.match( /https?:\/\/[^\s"'()<>\\]+/g ) ?? [] ) {
				if ( hosts.some( ( h ) => url === h || url.startsWith( `${ h }/` ) ) ) {
					found.add( url );
				}
			}
		} else if ( Array.isArray( value ) ) {
			value.forEach( walk );
		} else if ( value && 'object' === typeof value ) {
			Object.values( value ).forEach( walk );
		}
	};
	walk( blocks );
	return [ ...found ];
}

/** The errors a refused layout came back with, as short lines a person can read. */
export function refusal( result: Json ): string[] {
	const errors: Json[] = Array.isArray( result?.errors ) ? result.errors : [];
	return errors.slice( 0, 3 ).map( ( e ) => 'string' === typeof e ? e : [ e.path, e.message ].filter( Boolean ).join( ': ' ) || JSON.stringify( e ).slice( 0, 160 ) );
}

async function open( site: Site, password: string ): Promise<Mcp> {
	const mcp = new Mcp( `${ site.url }/wp-json/blicks/mcp`, basicAuth( site.username, password ) );
	await mcp.open();
	return mcp;
}

/**
 * Copies one page's layout to another site as a new draft. The layout travels as block JSON, not
 * markup: the receiving site's own Blicks validates it and writes the markup, so the draft is
 * valid for the blocks and tokens that site has. Checked first, so a refusal creates nothing.
 */
export async function sendPage( input: {
	from: Site; fromPassword: string; postId: number;
	to: Site; toPassword: string; title: string;
} ): Promise<SendResult> {
	const source = await open( input.from, input.fromPassword );
	const layout = await source.call( 'blicks-get-post-layout', { id: input.postId } );
	const blocks: Json[] = layout.blocks ?? [];
	if ( 0 === blocks.length ) {
		throw new Error( 'This page has no blocks to send yet.' );
	}
	const target = await open( input.to, input.toPassword );
	const checked = await target.call( 'blicks-validate-layout', { blocks } );
	if ( true !== checked.valid ) {
		const lines = refusal( checked );
		throw new Error( `${ input.to.name } would not accept this layout (${ ( checked.errors ?? [] ).length } errors). ${ lines.join( ' · ' ) }`.slice( 0, 600 ) );
	}
	const made = await target.call( 'blicks-create-page', { title: input.title, blocks } );
	const postId = Number( made.id ?? made.postId );
	if ( ! postId ) {
		throw new Error( `${ input.to.name } did not create the draft. ${ refusal( made ).join( ' · ' ) }`.slice( 0, 600 ) );
	}
	return { postId, blockCount: Number( made.blockCount ?? layout.blockCount ?? 0 ), localLinks: localLinks( blocks, input.from.url ) };
}
