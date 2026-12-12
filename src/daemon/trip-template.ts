import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { layoutArgs, type Session, type TripTemplates } from '../shared/types';
import type { Mcp } from './catalog';
import { dig } from './events';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/**
 * Trip template mode: a companion's template (Blicks Kits' single-trip layouts) opened to Blicks'
 * MCP layout tools with `template`, and drawn with one trip (`previewWith`). There is no draft:
 * every write is live on every trip that uses the template.
 */

/** Why a site lists no templates. Blicks answers "not a post type" both when none are opened and when the account may not edit templates. */
export function noTemplates( canEditTemplates: boolean | null ): string {
	return false === canEditTemplates
		? 'This account cannot edit templates. Blicks opens trip templates only to an account that can edit them in the Site Editor (edit_theme_options, an administrator): connect the site with such an account.'
		: 'This site opens no trip templates to the agent yet. Trip template mode needs Blicks 2.1 or later and Blicks Kits with its trip templates opened to Blicks\' tools.';
}

const rowsOf = ( json: Json, key: string ): Json[] => {
	const holder = dig( json, key );
	return Array.isArray( holder?.[ key ] ) ? holder[ key ] : [];
};

/**
 * The templates the site opens and the trips to preview them with. Trips come from Kits through
 * Blicks Connect (`kits-list-trips`) when it is offered, else from the site's `trip` posts.
 * `canEditTemplates` is asked only when no templates come back, to say why.
 */
export async function listTripTemplates( mcp: Mcp, canEditTemplates: () => Promise<boolean | null> ): Promise<TripTemplates> {
	let listed: Json;
	try {
		listed = await mcp.call( 'blicks-list-posts', { postType: 'template' } );
	} catch ( e ) {
		listed = { error: ( e as Error ).message };
	}
	const templates = rowsOf( listed, 'posts' ).map( ( t ) => ( { id: String( t.id ), title: String( t.title ?? t.slug ?? t.id ), slug: String( t.slug ?? '' ) } ) );
	let trips: Json[] = [];
	try {
		const kits = ( await mcp.tools() ).find( ( name ) => name.endsWith( 'kits-list-trips' ) );
		if ( kits ) {
			const raw = await mcp.raw( kits, {} );
			const text = ( raw?.content ?? [] ).map( ( b: Json ) => b.text ?? '' ).join( '' );
			trips = rowsOf( raw?.structuredContent ?? JSON.parse( text || '{}' ), 'trips' );
		}
		if ( 0 === trips.length ) {
			trips = rowsOf( await mcp.call( 'blicks-list-posts', { postType: 'trip', perPage: 50 } ), 'posts' );
		}
	} catch {
		// No trips to list: the author is told below.
	}
	const rows = trips.map( ( t ) => ( { id: Number( t.id ), title: String( t.title ?? t.name ?? t.id ) } ) ).filter( ( t ) => t.id > 0 );
	// No templates still lists the trips: the home screen offers trip-page starters with them.
	if ( 0 === templates.length ) {
		return { templates, trips: rows, error: noTemplates( await canEditTemplates().catch( () => null ) ) };
	}
	return {
		templates,
		trips: rows,
		...( 0 === rows.length ? { error: 'The site has no trips to preview the template with. Add a trip in your travel plugin first.' } : {} ),
	};
}

/** Where the blocks a trip template had before turn `n` are kept, for its undo. */
const snapshotFile = ( workDir: string, n: number ) => join( workDir, '..', 'undo', `${ n }.json` );

export function keepSnapshot( workDir: string, n: number, blocks: unknown[] ): void {
	mkdirSync( join( workDir, '..', 'undo' ), { recursive: true } );
	writeFileSync( snapshotFile( workDir, n ), JSON.stringify( blocks ) );
}

export function readSnapshot( workDir: string, n: number ): unknown[] | null {
	const file = snapshotFile( workDir, n );
	if ( ! existsSync( file ) ) {
		return null;
	}
	const blocks = JSON.parse( readFileSync( file, 'utf8' ) );
	return Array.isArray( blocks ) ? blocks : null;
}

/** Writes blocks back to the session's template, as the agent's own write would: `template` and `previewWith`. */
export async function writeTemplate( mcp: Mcp, session: Session, blocks: unknown[] ): Promise<Json> {
	await mcp.open();
	return mcp.call( 'blicks-update-post-layout', { ...layoutArgs( session ), blocks } );
}
