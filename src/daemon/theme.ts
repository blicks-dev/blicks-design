import { createHash } from 'node:crypto';
import type { Session, ThemeChange, ThemeState } from '../shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A Blicks Connect ability by its short name. */
export type Call = ( name: string, args?: Json ) => Promise<Json>;

/** The abilities a site's Blicks Connect must offer for theme mode: 0.6.0 and later. */
export const THEME_ABILITIES = [ 'design-system-get', 'design-system-draft', 'design-system-publish', 'design-kits', 'design-list-templates', 'design-create-template' ];

/** Whether these abilities make theme mode possible, and if not, what to tell the author. */
export function themeReady( abilities: string[] ): { ok: boolean; why?: string } {
	const missing = THEME_ABILITIES.filter( ( a ) => ! abilities.includes( a ) );
	if ( 0 === missing.length ) {
		return { ok: true };
	}
	return abilities.includes( 'design-list-parts' ) || abilities.includes( 'get-site-info' )
		? { ok: false, why: 'Theme mode needs Blicks Connect 0.6.0 or later with Blicks active, and a connection with design set to write. Update Blicks Connect on the site, or change the connection under Settings → Blicks Connect.' }
		: { ok: false, why: 'Theme mode works on a site connected through Blicks Connect 0.6.0 or later.' };
}

export const hashOf = ( text: string ) => createHash( 'sha256' ).update( text ).digest( 'hex' );

/** A header, footer or template drafted in a chat started from the theme chat. */
export type PartDraft = Pick<Session, 'id' | 'title' | 'restBase' | 'restId' | 'postId' | 'base'>;

const ok = async <T>( p: Promise<T>, fallback: T ): Promise<T> => {
	try {
		return await p;
	} catch {
		return fallback;
	}
};

/**
 * What changed between the site's colours and the draft's, and the language, as the Review list
 * shows it.
 */
export function designChanges( live: Json, draft: Json ): ThemeChange[] {
	const out: ThemeChange[] = [];
	const before = live?.values?.color ?? {};
	const after = draft?.values?.color ?? {};
	for ( const slug of Object.keys( after ) ) {
		if ( before[ slug ] !== after[ slug ] ) {
			out.push( { kind: 'color', label: slug, before: before[ slug ] ?? null, after: after[ slug ] } );
		}
	}
	const roles = draft?.typeRoles ?? {};
	for ( const role of Object.keys( roles ) ) {
		const was = live?.typeRoles?.[ role ] ?? {};
		for ( const prop of Object.keys( roles[ role ] ?? {} ) ) {
			if ( was[ prop ] !== roles[ role ][ prop ] ) {
				out.push( { kind: 'type', label: `${ role } ${ prop }`, before: was[ prop ] ?? null, after: String( roles[ role ][ prop ] ) } );
			}
		}
	}
	const lang = draft?.language?.active;
	if ( lang && lang !== live?.language?.active ) {
		const name = ( id: string ) => ( draft.language.languages ?? [] ).find( ( l: Json ) => l.id === id )?.name ?? id;
		out.push( { kind: 'language', label: 'Design language', before: name( live?.language?.active ?? '' ), after: name( lang ) } );
	}
	return out;
}

/** Everything the theme panel shows, and the draft theme's pending changes. */
export async function themeState( call: Call, parts: PartDraft[], draftOf: ( id: number ) => Promise<string> ): Promise<ThemeState> {
	const [ live, draft, templates, list, patterns, menus, kits ] = await Promise.all( [
		call( 'design-system-get' ),
		call( 'design-system-draft', { action: 'get' } ),
		ok( call( 'design-list-templates' ), { templates: [] } ),
		ok( call( 'design-list-parts', { kind: 'template-part' } ), { items: [] } ),
		ok( call( 'pattern-list' ), { items: [] } ),
		ok( call( 'menus-get' ), { items: [] } ),
		ok( call( 'design-kits', { action: 'list' } ), { kits: [] } ),
	] );
	const hasDraft = true === draft?.draft;
	const draftTemplates = ( templates.templates ?? [] ).filter( ( t: Json ) => 'draft' === t.source );
	// A header or footer counts while its draft differs from what is live.
	const pendingParts = ( await Promise.all( parts.map( async ( p ) => ( { p, changed: hashOf( await ok( draftOf( p.postId ), '' ) ) !== p.base } ) ) ) )
		.filter( ( x ) => x.changed ).map( ( x ) => x.p );

	const changes: ThemeChange[] = [
		...( hasDraft ? designChanges( live, draft ) : [] ),
		...pendingParts.map( ( p ): ThemeChange => ( { kind: 'part', label: p.title, before: 'live', after: 'draft', sessionId: p.id } ) ),
		...draftTemplates.map( ( t: Json ): ThemeChange => ( { kind: 'template', label: t.slug, before: null, after: 'new', restId: t.id } ) ),
	];

	return {
		ok: true,
		system: hasDraft ? strip( draft ) : strip( live ),
		draft: hasDraft,
		kits: ( kits.kits ?? [] ).map( ( k: Json ) => ( { id: k.id, name: k.name, language: k.language, colors: k.colors ?? {}, fonts: k.fonts ?? { heading: null, body: null } } ) ),
		templates: templates.templates ?? [],
		parts: ( list.items ?? [] ).map( ( i: Json ) => ( { id: i.id, title: i.title, area: i.area ?? null, changed: !! i.changed, drafting: parts.some( ( p ) => p.restId === i.id ) } ) ),
		patterns: ( patterns.items ?? [] ).map( ( p: Json ) => ( { id: p.id, title: p.title, synced: !! p.synced, uses: ( p.usedIn ?? [] ).length } ) ),
		menus: menus.items ?? [],
		changes,
		count: ( hasDraft && designChanges( live, draft ).length > 0 ? 1 : 0 ) + pendingParts.length + draftTemplates.length,
	};
}

const strip = ( s: Json ) => ( {
	values: s.values ?? {},
	typeRoles: s.typeRoles ?? {},
	language: s.language ?? { active: null, languages: [] },
	fonts: s.fonts ?? [],
	contrast: s.contrast ?? [],
	themeSync: s.themeSync ?? { supported: false, on: false },
} );

/**
 * Puts the whole draft theme live, in a fixed order: the design system first (it can refuse on
 * contrast, before anything else changed), then headers and footers, then new templates. Stops at
 * the first refusal and says what is already live.
 */
export async function publishTheme( call: Call, parts: PartDraft[], publishPart: ( p: PartDraft ) => Promise<void>, state: ThemeState ): Promise<{ done: string[]; error?: string }> {
	const done: string[] = [];
	const step = async ( label: string, run: () => Promise<unknown> ) => {
		await run();
		done.push( label );
	};
	try {
		if ( state.draft ) {
			await step( 'Colours, type and design language', () => call( 'design-system-publish' ) );
		}
		for ( const p of parts.filter( ( x ) => state.changes.some( ( c ) => 'part' === c.kind && c.sessionId === x.id ) ) ) {
			await step( p.title, () => publishPart( p ) );
		}
		for ( const t of state.changes.filter( ( c ) => 'template' === c.kind ) ) {
			await step( `Template ${ t.label }`, () => call( 'design-update-part', { id: t.restId, kind: 'template', publish: true } ) );
		}
		return { done };
	} catch ( e ) {
		return { done, error: ( e as Error ).message };
	}
}

/** Drops the design-system draft and the new templates. Header and footer drafts stay in their own chats. */
export async function discardTheme( call: Call, state: ThemeState ): Promise<void> {
	await call( 'design-system-draft', { action: 'clear' } );
	for ( const t of state.changes.filter( ( c ) => 'template' === c.kind ) ) {
		await call( 'design-update-part', { id: t.restId, kind: 'template', discard: true } );
	}
}

/** The query arguments Blicks Connect's design token rides in. */
const DESIGN = 'blicks_connect_design';

/**
 * An address on the site with the draft design system on it: the design token, borrowed from any
 * signed preview link of this connection, works on every page. Without a signed link (no draft,
 * or nothing this connection may preview) the address is returned as it is.
 */
export function withToken( url: string, signed: string | null ): string {
	const token = signed ? new URL( signed ).searchParams.get( DESIGN ) : null;
	if ( ! token ) {
		return url;
	}
	const out = new URL( url );
	out.searchParams.set( DESIGN, token );
	return out.toString();
}
