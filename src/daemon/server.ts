import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { SettingsStore, standing } from './settings';
import { checkKey, Credits, imageKeys } from './images';
import type { KeyedProvider } from '../shared/types';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AgentEvent, ChatItem, PushEvent, Session, SiteBuild, SiteBuildItem, SiteStyle } from '../shared/types';
import { SessionStore } from './sessions';
import { SiteStore } from './sites';
import { NoDrafts, Wp, type SiteApi } from './wp';
import { apiFor } from './site-api';
import { ConnectSite, connectEndpoint } from './connect-site';
import { discover } from './connect';
import { sendPage } from './send';
import { coolDown, liveTurn, runTurn, warmUp, type TurnInput } from './agent';
import { runCliTurn } from './cli-agent';
import { gateway } from './gateway';
import { editorNotice, holdLock } from './lock';
import { binOf, detect, specOf } from './providers';
import { relaunchWithTrust, trustSystemCas } from './trust';
import { Sandboxes } from './sandbox';
import { blicksMcp, catalogFor, catalogStale, Mcp } from './catalog';
import { outline } from './markup';
import { discardTheme, withToken, publishTheme, themeReady, themeState, type PartDraft } from './theme';
import { Approvals, authHeader, fresh } from './oauth';
import { checkPage, closeBrowser } from './check';
import { viewPage } from './view';
import { applyVariant, variantCount, variantPrompt, variantsSummary } from './variants';
import { cleanRefs, refsNote } from './refs';
import { FRESH_OVER, handover, recap } from './recap';
import { readTexts, rephrase, saveEdits, tidy } from './quick';
import { BuildStore, COLOR_KEYS, pickPart, checkPlan, designPayload, inBatches, makePlan, pageBrief, partBrief } from './site-build';
import { buildsBlicks, isTheme, onDraft, siteWide, type SubTarget, type TextEdit, type PageRef, type PreviewInfo, type Site, type VariantOption, type VariantSet } from '../shared/types';

const HERE = dirname( fileURLToPath( import.meta.url ) );
const PORT = Number( process.env.BLICKS_DESIGN_PORT ) || 4319;
const HOSTS = new Set( [ `127.0.0.1:${ PORT }`, `localhost:${ PORT }` ] );
// One token per launch. The page gets it inlined; every API call must send it back, so another
// site open in the same browser cannot drive the daemon. The Mac app makes the token itself and
// passes it in, so its own native views can call the API too.
const TOKEN = /^[0-9a-f]{32,128}$/.test( process.env.BLICKS_DESIGN_TOKEN ?? '' ) ? process.env.BLICKS_DESIGN_TOKEN! : randomBytes( 24 ).toString( 'hex' );
const MIME: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json' };

const sessions = new SessionStore();
const sites = new SiteStore();
const sandboxes = new Sandboxes();
// 127.0.0.1, never localhost: WordPress accepts a plain-http return address only on the loopback IP.

/** A site by id: the built-in sandbox, or one the author saved. */
function siteOf( id: string ): Site | null {
	return sandboxes.get( id )?.site() ?? sites.get( id );
}

const blicksSeen = new Map<string, { at: number; on: Promise<boolean> }>();

/**
 * The site, with whether Blicks is active beside Blicks Connect read from the site at most every
 * two minutes, and saved on it when that changes. Connect then offers Blicks' tools, and the
 * site's pages are built with Blicks blocks.
 */
async function withBlicks( site: Site, password: string ): Promise<Site> {
	if ( 'connect' !== site.kind || site.builtin ) {
		return site;
	}
	let seen = blicksSeen.get( site.id );
	if ( ! seen || Date.now() - seen.at > 120_000 ) {
		const mcp = new Mcp( connectEndpoint( site.url ), authHeader( site.username, password ) );
		const on = mcp.open().then( () => mcp.call( 'blicks-connect-get-site-info' ) ).then( ( info ) => 'string' === typeof info?.blicks );
		seen = { at: Date.now(), on };
		blicksSeen.set( site.id, seen );
		on.catch( () => blicksSeen.delete( site.id ) );
	}
	const on = await seen.on.catch( () => !! site.blicks );
	if ( on === !! site.blicks ) {
		return site;
	}
	sites.update( site.id, { blicks: on } );
	return { ...site, blicks: on };
}

/**
 * A site's saved password, or its approval tokens renewed when they are close to running out.
 * Read before each use: the tokens it holds last an hour.
 */
async function passwordOf( id: string ): Promise<string> {
	let saved: string;
	try {
		const box = sandboxes.get( id );
		// An added sandbox starts the first time something needs it.
		box?.start();
		saved = box ? box.password() : sites.password( id );
	} catch ( e ) {
		throw new HttpError( 503, sandboxes.has( id ) ? ( e as Error ).message : 'That site\'s sign-in is missing from the Keychain. Remove the site and add it again.' );
	}
	try {
		return await fresh( saved, ( next ) => sites.setPassword( id, next ) );
	} catch ( e ) {
		throw new HttpError( 401, ( e as Error ).message );
	}
}

/** Sign-ins waiting for the author to approve the app on a site, in the browser. */
const approvals = new Approvals( `http://127.0.0.1:${ PORT }/oauth/done` );

const live = new Map<string, { abort: AbortController | null; since: number; clients: Set<ServerResponse> }>();

/**
 * The agent's instructions: the rules for working on a live site, then the block JSON reference
 * and the design-to-blocks mapping. All three ship with the app, in `agent/`.
 */
const rulesRead = new Map<string, { stamp: string; text: string }>();

function rules( kind: 'blicks' | 'connect' | 'theme' = 'blicks' ): string {
	const files = ( 'theme' === kind
		? [ join( 'theme', 'CLAUDE.md' ) ]
		: 'connect' === kind
		? [ join( 'connect', 'CLAUDE.md' ) ]
		: [ 'CLAUDE.md', join( 'references', 'spec.md' ), join( 'references', 'mapping.md' ) ] ).map( ( name ) => join( HERE, '..', 'agent', name ) );
	// Read again only when a file changed: an edit to the rules reaches the next turn without a restart.
	const stamp = files.map( ( f ) => statSync( f ).mtimeMs ).join( ',' );
	const had = rulesRead.get( kind );
	if ( had?.stamp === stamp ) {
		return had.text;
	}
	const text = files.map( ( f ) => readFileSync( f, 'utf8' ) ).join( '\n\n---\n\n' );
	rulesRead.set( kind, { stamp, text } );
	return text;
}

class HttpError extends Error {
	/** `code` lets the UI tell one refusal from another, such as a publish that needs confirming. */
	constructor( public status: number, message: string, public code?: string ) {
		super( message );
	}
}

/** What the original's content is compared by, to catch an edit made since the draft was copied. */
const hashOf = ( content: string ): string => createHash( 'sha256' ).update( content ).digest( 'hex' );

function room( id: string ) {
	let entry = live.get( id );
	if ( ! entry ) {
		entry = { abort: null, since: 0, clients: new Set() };
		live.set( id, entry );
	}
	return entry;
}

function push( id: string, event: PushEvent ): void {
	const line = `data: ${ JSON.stringify( event ) }\n\n`;
	for ( const client of room( id ).clients ) {
		client.write( line );
	}
}

function json( res: ServerResponse, status: number, body: unknown ): void {
	res.writeHead( status, { 'content-type': 'application/json', 'cache-control': 'no-store' } );
	res.end( JSON.stringify( body ) );
}

async function body( req: IncomingMessage ): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await ( const chunk of req ) {
		size += chunk.length;
		if ( size > 20 * 1024 * 1024 ) {
			throw new HttpError( 413, 'That is too large to send.' );
		}
		chunks.push( chunk );
	}
	try {
		return JSON.parse( Buffer.concat( chunks ).toString( 'utf8' ) || '{}' );
	} catch {
		throw new HttpError( 400, 'Not JSON.' );
	}
}

function authorised( req: IncomingMessage, url: URL ): boolean {
	const given = Buffer.from( String( req.headers[ 'x-bd-token' ] ?? url.searchParams.get( 'token' ) ?? '' ) );
	const wanted = Buffer.from( TOKEN );
	return given.length === wanted.length && timingSafeEqual( given, wanted );
}

function need( id: string ): Session {
	const session = sessions.get( id );
	if ( ! session ) {
		throw new HttpError( 404, 'No such session.' );
	}
	return session;
}

async function wpFor( siteId: string ): Promise<{ wp: SiteApi; password: string }> {
	const site = siteOf( siteId );
	if ( ! site ) {
		throw new HttpError( 404, 'That site is no longer saved.' );
	}
	const password = await passwordOf( siteId );
	return { wp: apiFor( site, password ), password };
}

/**
 * Where the session's work can be seen: a signed draft link for a page; for a header, footer or
 * template, a real page of the site, showing the draft copy (or the original, on a live session).
 */
async function previewOf( wp: SiteApi, session: Session ): Promise<PreviewInfo> {
	if ( isTheme( session ) ) {
		const previewUrl = await themePreview( session.siteId, 'home' );
		return { previewUrl, editUrl: `${ siteOf( session.siteId )?.url ?? '' }/wp-admin/site-editor.php`, draftUrl: previewUrl };
	}
	if ( ! siteWide( session ) ) {
		return withSubtasks( wp, session, await wp.preview( session.postId ) );
	}
	if ( ! session.restId ) {
		return wp.preview( session.postId );
	}
	return onDraft( session )
		? wp.previewPart( session.restBase, session.restId, session.slug ?? '', session.postId )
		: wp.previewSiteWide( session.restBase, session.restId, session.slug ?? '' );
}

/**
 * A page's preview, showing the drafts its sub-tasks keep of headers, footers and templates in
 * place of the live ones: the page and its new header seen together before either is published.
 * The newest sub-task on each part wins. Shown without them if the site cannot sign them in.
 */
/** A header or footer shows on every page; of the templates, only the ones a page can render with. */
function rendersPage( child: Session ): boolean {
	const slug = String( child.restId ?? '' ).split( '//' ).pop() ?? '';
	return 'template-parts' === child.restBase || [ 'page', 'singular', 'index' ].includes( slug ) || slug.startsWith( 'page-' );
}

async function withSubtasks( wp: SiteApi, session: Session, info: PreviewInfo ): Promise<PreviewInfo> {
	if ( ! info.previewUrl ) {
		return info;
	}
	const drafts = new Map<string, Session>();
	for ( const summary of sessions.list() ) { // Newest first.
		const child = summary.parentId === session.id ? sessions.get( summary.id ) : null;
		if ( child && onDraft( child ) && child.restId && ! drafts.has( child.restId ) && rendersPage( child ) ) {
			drafts.set( child.restId, child );
		}
	}
	if ( 0 === drafts.size ) {
		return info;
	}
	try {
		const parts = [ ...drafts.values() ];
		return { ...info, previewUrl: await wp.withParts( info.previewUrl, parts.map( ( p ) => p.postId ) ), with: parts.map( ( p ) => p.title ) };
	} catch {
		return info;
	}
}

/** Whether the site's Blicks lets an agent at template parts or templates. It does not unless the site opted in. */
async function templatesOpen( siteId: string, restBase: string ): Promise<boolean> {
	const site = siteOf( siteId );
	if ( ! site ) {
		return false;
	}
	if ( 'connect' === site.kind ) {
		// The connection's design area decides; adopting the part says so if it is closed.
		return true;
	}
	try {
		const mcp = blicksMcp( site, await passwordOf( siteId ) );
		await mcp.open();
		const listed = await mcp.call( 'blicks-list-posts', { postType: 'templates' === restBase ? 'wp_template' : 'wp_template_part', perPage: 1 } );
		return ! listed?.error;
	} catch {
		return false;
	}
}

/** Applies one agent event to the stored session and tells every open tab. */
function apply( session: Session, prompt: string, state: { wrote: boolean; context?: number }, event: AgentEvent ): void {
	const add = ( item: ChatItem ) => {
		session.items.push( item );
		push( session.id, { t: 'item', index: session.items.length - 1, item } );
	};
	switch ( event.t ) {
		case 'session':
			session.sdkSessionId = event.sdkSessionId;
			break;
		case 'usage':
			state.context = event.context;
			return;
		case 'text':
			push( session.id, { t: 'delta', text: event.delta } );
			return; // Not stored: the full text arrives as an `assistant` event.
		case 'assistant':
			add( { kind: 'assistant', text: event.text } );
			break;
		case 'tool':
			add( { kind: 'tool', id: event.id, name: event.name, status: 'run', summary: '' } );
			if ( /update-global-styles$/.test( event.name ) ) {
				catalogStale( session.siteId ); // The design in the catalog no longer holds.
			}
			break;
		case 'tool_result': {
			const index = session.items.findIndex( ( i ) => 'tool' === i.kind && i.id === event.id );
			const item = session.items[ index ];
			if ( item && 'tool' === item.kind ) {
				item.status = event.ok ? 'ok' : 'err';
				item.summary = event.summary;
				item.detail = event.detail;
				push( session.id, { t: 'item', index, item } );
			}
			if ( event.wrote ) {
				if ( state.wrote ) {
					// A second write in the same turn: undo still goes back to before the first.
					session.turns[ session.turns.length - 1 ].blockCount = event.wrote.blockCount;
				} else {
					state.wrote = true;
					session.turns.push( { n: session.turns.length + 1, prompt, at: new Date().toISOString(), ...event.wrote } );
				}
				push( session.id, { t: 'turns', turns: session.turns } );
				push( session.id, { t: 'reload' } );
			}
			break;
		}
		case 'done':
			if ( ! event.ok ) {
				add( { kind: 'error', text: event.error ?? 'The run failed.' } );
			}
			break;
	}
	sessions.save( session );
}

const settings = new SettingsStore();
// Finding the CLIs takes seconds; do it now so Settings opens at once.
void detect().catch( () => undefined );

/** Said after the Blicks rules when Blicks' tools come through Blicks Connect. */
const THROUGH_CONNECT = [
	'## This site is reached through Blicks Connect',
	'',
	'Blicks\' tools come through Blicks Connect here, so each carries the prefix `blicks-connect-`: `blicks-get-post-layout` is `blicks-connect-blicks-get-post-layout`, and so on. They work the same. Build and change the page with them and `edit-blocks`; Connect\'s own `content-*` and `design-*` tools are for reading the rest of the site, not for writing this page.',
].join( '\n' );

/** The rules, and the site's catalog when there is one. */
const rulesFor = ( site: Site, catalog: string | null | undefined, session?: Session ) => [
	rules( session && isTheme( session ) ? 'theme' : buildsBlicks( site, session ) ? 'blicks' : 'connect' ),
	'connect' === site.kind && buildsBlicks( site, session ) ? THROUGH_CONNECT : '',
	catalog ?? '',
].filter( Boolean ).join( '\n\n---\n\n' );

/** The model Claude Code is asked for, when Claude Code is what builds. */
const claudeModel = () => 'claude' === settings.get().provider ? settings.get().models.claude : undefined;

/**
 * Starts the session's model process ahead of the first message, so the seconds it takes to load
 * are spent while the author is still reading the page. Best effort: a turn starts one anyway.
 */
/**
 * Runs a turn with whichever CLI the settings name. `kept` is Claude Code's process that stays up
 * between messages; a variant, and every other CLI, starts one for the turn.
 */
async function turnWith( input: Omit<TurnInput, 'model'>, kept: boolean ): Promise<void> {
	const { provider, models } = settings.get();
	if ( 'claude' === provider ) {
		return ( kept ? liveTurn : runTurn )( { ...input, model: models.claude } );
	}
	const spec = specOf( provider );
	const bin = await binOf( provider );
	if ( ! bin ) {
		input.onEvent( { t: 'done', ok: false, error: `${ spec.name } is not installed. Install it (${ spec.install }) or pick another CLI in Settings.` } );
		return;
	}
	return runCliTurn( { ...input, model: models[ provider ], provider, name: spec.name, bin, port: PORT } );
}

function prewarm( session: Session ): void {
	try {
		if ( 'claude' !== settings.get().provider ) {
			return; // Other CLIs start with the message; there is nothing to keep warm.
		}
		const site = siteOf( session.siteId );
		if ( ! site || room( session.id ).abort ) {
			return;
		}
		void passwordOf( site.id ).then( ( password ) => withBlicks( site, password )
			.then( async ( site ) => void warmUp( { session, site, password, rules: rulesFor( site, await catalogFor( site, password, buildsBlicks( site, session ) ), session ), workDir: sessions.workDir( session.id ), model: claudeModel() } ) ) )
			.catch( () => undefined );
	} catch {
		// No site, no password, sandbox not up yet: the first message will say so.
	}
}

/**
 * What an agent's sub-task offer points at, checked against the site: a new page, one of its pages
 * by id, or one of its headers, footers and templates. Never the chat's own post.
 */
async function subTarget( wp: SiteApi, session: Session, input: { target: string; title?: string } ): Promise<SubTarget> {
	const asked = input.target.trim();
	if ( 'new' === asked.toLowerCase() ) {
		return { restBase: 'pages', title: input.title?.trim() || 'New page' };
	}
	if ( /^\d+$/.test( asked ) ) {
		if ( ! siteWide( session ) && Number( asked ) === session.postId ) {
			throw new Error( 'that is this chat\'s own page: change it here.' );
		}
		const page = ( await wp.pages() ).find( ( p ) => p.id === Number( asked ) );
		if ( ! page ) {
			throw new Error( `the site has no page with ID ${ asked } that this account can edit.` );
		}
		return { restBase: 'pages', postId: page.id, title: page.title };
	}
	if ( asked === session.restId ) {
		throw new Error( 'that is this chat\'s own post: change it here.' );
	}
	const part = ( await wp.siteWide() ).find( ( p ) => p.restId === asked );
	if ( ! part ) {
		throw new Error( `no header, footer or template "${ asked }" on this site. List them first.` );
	}
	return { restBase: part.restBase, restId: part.restId, title: part.title };
}

/** The site's theme chat, if it has one. One per site: its draft theme is the site's. */
function themeSession( siteId: string ): Session | null {
	const found = sessions.list().find( ( s ) => s.siteId === siteId && isTheme( s ) );
	return found ? sessions.get( found.id ) : null;
}

/** A site's design-system draft before a look was tried on, by site: null when it had none. */
const beforeLook = new Map<string, { values: Json; language: string | null } | null>();

/** The draft as it stands, in the shape design-system-draft set takes back; null when there is none. */
async function draftNow( connect: ConnectSite ): Promise<{ values: Json; language: string | null } | null> {
	const got = await connect.ability( 'design-system-draft', { action: 'get' } ) as { draft?: boolean; values?: Json; typeRoles?: Json; breakpoints?: Json; language?: { active?: string | null } };
	if ( ! got?.draft ) {
		return null;
	}
	return { values: { tokens: got.values ?? {}, typeRoles: got.typeRoles ?? {}, breakpoints: got.breakpoints ?? {} }, language: got.language?.active ?? null };
}

/** Blicks Connect on the site, for the theme studio; refused with what to do when theme mode cannot work there. */
async function themeSite( siteId: string ): Promise<ConnectSite> {
	const site = siteOf( siteId );
	if ( ! site ) {
		throw new HttpError( 404, 'That site is no longer saved.' );
	}
	if ( 'connect' !== site.kind ) {
		throw new HttpError( 400, 'Theme mode works on a site connected through Blicks Connect 0.6.0 or later.' );
	}
	const { wp } = await wpFor( siteId );
	const connect = wp as ConnectSite;
	const ready = themeReady( await connect.abilities() );
	if ( ! ready.ok ) {
		throw new HttpError( 400, ready.why ?? 'Theme mode is not available on this site.' );
	}
	return connect;
}

/** Headers and footers drafted in chats started from the site's theme chat, newest first, one per part. */
function themeParts( siteId: string ): PartDraft[] {
	const theme = themeSession( siteId );
	const seen = new Set<string>();
	const out: PartDraft[] = [];
	for ( const summary of sessions.list() ) {
		const child = theme && summary.parentId === theme.id ? sessions.get( summary.id ) : null;
		if ( child && onDraft( child ) && child.restId && ! seen.has( child.restId ) ) {
			seen.add( child.restId );
			out.push( { id: child.id, title: child.title, restBase: child.restBase, restId: child.restId, postId: child.postId, base: child.base } );
		}
	}
	return out;
}

async function themeNow( siteId: string ) {
	const connect = await themeSite( siteId );
	const call = ( name: string, args?: Json ) => connect.ability( name, args );
	const parts = themeParts( siteId );
	const state = await themeState( call, parts, async ( id ) => String( ( await connect.ability( 'content-get', { id } ) ).content ?? '' ) );
	return { connect, call, parts, state };
}

/**
 * A page of the site with the whole draft theme on it: the front page, the newest post, or a
 * missing page. A page this connection may preview is signed, and carries the header and footer
 * drafts too; any other address borrows the design token from a signed link.
 */
async function themePreview( siteId: string, chip: 'home' | 'post' | '404' ): Promise<string> {
	const connect = await themeSite( siteId );
	const base = ( siteOf( siteId )?.url ?? '' ).replace( /\/?$/, '/' );
	const info = await connect.ability( 'get-site-info' ).catch( () => ( {} ) );
	const front = Number( info?.frontPageId ?? 0 );
	const newest = async ( postType: string ) => Number( ( await connect.ability( 'content-list', { postType, perPage: 1, status: 'publish' } ).catch( () => ( { items: [] } ) ) ).items?.[ 0 ]?.id ?? 0 );
	const signed = async ( id: number ): Promise<string> => {
		const link = ( await connect.preview( id ) ).previewUrl ?? base;
		const parts = themeParts( siteId );
		return parts.length ? connect.withParts( link, parts.map( ( p ) => p.postId ) ).catch( () => link ) : link;
	};
	const post = 'post' === chip ? await newest( 'post' ) : 0;
	const own = 'home' === chip ? front : post;
	if ( own ) {
		return signed( own );
	}
	const any = front || await newest( 'page' );
	const token = any ? ( await connect.preview( any ) ).previewUrl : null;
	if ( '404' === chip ) {
		return withToken( `${ base }blicks-design-no-such-page/`, token );
	}
	if ( 'post' === chip ) {
		// Posts this connection does not cover: the newest one's public address.
		const listed = await fetch( `${ base }wp-json/wp/v2/posts?per_page=1&_fields=link` ).then( ( r ) => r.ok ? r.json() : [] ).catch( () => [] );
		const link = Array.isArray( listed ) && 'string' === typeof listed[ 0 ]?.link ? listed[ 0 ].link : base;
		return withToken( link.startsWith( base ) ? link : base, token );
	}
	return withToken( base, token );
}

/** The draft theme, read ahead for a theme chat's turn, so the agent starts from it. */
async function themeNowText( siteId: string ): Promise<{ text: string } | null> {
	try {
		const { state } = await themeNow( siteId );
		const summary = {
			colors: state.system.values.color ?? {},
			typeRoles: state.system.typeRoles,
			language: state.system.language.active,
			languages: state.system.language.languages.map( ( l ) => l.id ),
			fonts: state.system.fonts.map( ( f ) => f.slug ),
			unreadable: state.system.contrast.filter( ( c ) => ! c.readable ),
			themeSync: state.system.themeSync,
			looks: state.kits.map( ( k ) => ( { id: k.id, name: k.name } ) ),
			templates: state.templates.filter( ( t ) => t.exists ).map( ( t ) => `${ t.slug } (${ t.source })` ),
			couldAdd: state.templates.filter( ( t ) => ! t.exists ).map( ( t ) => t.slug ),
			parts: state.parts.map( ( p ) => `${ p.id }${ p.area ? ` (${ p.area })` : '' }` ),
			menus: state.menus,
			pending: state.changes.map( ( c ) => `${ c.kind }: ${ c.label }` ),
		};
		return { text: [
			'## The theme as it is now',
			`The app read this a moment before this message${ state.draft ? ', with the draft theme applied' : '' }: what design-system-get, design-list-templates, design-list-parts and menus-get would say. Start from it.`,
			'```json',
			JSON.stringify( summary ),
			'```',
		].join( '\n' ) };
	} catch ( e ) {
		console.log( `[theme ${ siteId.slice( 0, 8 ) }] not read ahead: ${ ( e as Error ).message }` );
		return null;
	}
}

/** A new session on a page (new or existing), or on a draft of a header, footer or template. */
async function createSession( input: { siteId: string; restBase: string; restId?: string; postId?: number; title?: string; parentId?: string } ): Promise<Session> {
	const { siteId, restBase } = input;
	const { wp } = await wpFor( siteId );
	const parent = input.parentId ? sessions.get( input.parentId ) : null;
	if ( input.parentId && ( ! parent || parent.siteId !== siteId ) ) {
		throw new HttpError( 400, 'A sub-task works on the same site as the chat it comes from.' );
	}
	const family = parent ? { parentId: parent.id, brief: handover( parent ) } : {};
	if ( isTheme( { restBase } ) ) {
		await themeSite( siteId );
		return themeSession( siteId ) ?? sessions.create( { siteId, postId: 0, restBase: 'theme', title: 'Theme' } );
	}
	if ( siteWide( { restBase } ) ) {
		const restId = String( input.restId ?? '' );
		if ( ! /^[\w.-]+\/\/[\w.-]+$/.test( restId ) ) {
			throw new HttpError( 400, 'Pick a header, footer or template.' );
		}
		if ( ! await templatesOpen( siteId, restBase ) ) {
			throw new HttpError( 400, 'Headers, footers and templates need Blicks Connect. Install it on the site, add a connection with design set to write under Settings → Blicks Connect, then add the site here again with that connection\'s username and password.' );
		}
		const part = await wp.adopt( restBase, restId );
		const live = { siteId, postId: part.id, restBase, restId, slug: part.slug, title: part.title, ...family };
		try {
			// The agent works on a copy; the original changes only when the author publishes.
			const [ draft, content ] = await Promise.all( [
				wp.draftPart( restBase, restId, `${ part.title } (draft, Blicks Design)` ),
				wp.partContent( restBase, restId ),
			] );
			return sessions.create( { ...live, postId: draft, liveId: part.id, base: hashOf( content ) } );
		} catch ( e ) {
			if ( ! ( e instanceof NoDrafts ) ) {
				throw e;
			}
			return sessions.create( live );
		}
	}
	const page = input.postId
		? { id: Number( input.postId ), title: String( input.title ?? 'Untitled' ), restBase: 'pages' }
		: await wp.createDraft( String( input.title ?? '' ).trim() || 'Untitled page' );
	return sessions.create( { siteId, postId: page.id, restBase: page.restBase, title: page.title, ...family } );
}

/** The outline, or a note when the saved markup does not parse (the agent then rewrites it whole). */
const safeOutline = ( content: string ) => {
	try {
		return outline( content );
	} catch ( e ) {
		return `(no outline: ${ ( e as Error ).message } Fix it with content-update.)`;
	}
};

/** A page read larger than this is left for the agent to ask for, so one message stays a sensible size. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const LAYOUT_MAX = 60 * 1024;

/**
 * The page as it is saved, read just before the turn starts. Nearly every turn began with the
 * agent asking for exactly this, which cost a whole model step; now the message carries it. Read
 * fresh every turn, never kept: the author may have edited the page in WordPress meanwhile. Null
 * when it cannot be had or is too big — the agent then reads it itself, as before.
 */
async function layoutNow( site: Site, password: string, session: Session ): Promise<{ text: string; blocks?: unknown[] } | null> {
	if ( isTheme( session ) ) {
		return themeNowText( session.siteId );
	}
	try {
		let json: Json;
		let reads: string;
		if ( ! buildsBlicks( site, session ) ) {
			const part = siteWide( session ) && ! onDraft( session );
			const mcp = new Mcp( connectEndpoint( site.url ), authHeader( site.username, password ) );
			await mcp.open();
			json = part
				? await mcp.call( 'blicks-connect-design-get-part', { id: session.restId, kind: 'templates' === session.restBase ? 'template' : 'template-part' } )
				: await mcp.call( 'blicks-connect-content-get', { id: session.postId } );
			reads = part ? '`design-get-part`' : '`content-get`';
		} else {
			const mcp = blicksMcp( site, password );
			await mcp.open();
			json = await mcp.call( 'blicks-get-post-layout', { id: session.postId } );
			reads = '`blicks-get-post-layout`';
		}
		const body = JSON.stringify( json );
		if ( body.length > LAYOUT_MAX ) {
			return null;
		}
		return {
			text: [
				'## The page as it is saved now',
				`The app read this from the site a moment before this message: it is what ${ reads } would return for post ${ session.postId } right now. Start from it and do not read the page again this turn, except after a write of your own or when a write is refused because the page changed.`,
				'```json',
				body,
				'```',
				...( 'connect' === site.kind && 'string' === typeof json?.content ? [
					'',
					'Its blocks by path, for `edit-markup`:',
					'```',
					safeOutline( json.content ),
					'```',
				] : [] ),
			].join( '\n' ),
			blocks: Array.isArray( json?.blocks ) ? json.blocks : undefined,
		};
	} catch ( e ) {
		console.log( `[turn ${ session.id.slice( 0, 8 ) }] page not read ahead: ${ ( e as Error ).message }` );
		return null;
	}
}

/** Starts a turn and returns once it is under way; `done` settles when the turn ends. */
async function startTurn( session: Session, text: string, files: { name: string; data: string }[], refs: PageRef[] = [], liveMenus = false ): Promise<{ done: Promise<void> }> {
	const entry = room( session.id );
	if ( entry.abort ) {
		throw new HttpError( 409, 'The agent is still working on the last message.' );
	}
	const saved = siteOf( session.siteId );
	if ( ! saved ) {
		throw new HttpError( 404, 'That site is no longer saved.' );
	}
	const password = await passwordOf( saved.id );
	const site = await withBlicks( saved, password );
	const workDir = sessions.workDir( session.id );
	const attachments: string[] = [];
	for ( const file of files ) {
		const name = basename( file.name ).replace( /[^\w.-]+/g, '-' );
		mkdirSync( join( workDir, 'attachments' ), { recursive: true } );
		writeFileSync( join( workDir, 'attachments', name ), Buffer.from( file.data, 'base64' ) );
		attachments.push( `attachments/${ name }` );
	}
	// A conversation closed for size starts again here, told what was asked and done before.
	// A sub-task's first message carries what its parent chat decided.
	const opening = session.fresh && ! session.sdkSessionId ? recap( session.items )
		: session.brief && ! session.sdkSessionId && 0 === session.items.length ? session.brief : '';
	session.fresh = false;
	const prompt = [
		opening,
		// With every message, not in the rules: after the rules and the catalog, a model on a resumed
		// conversation was seen to miss them there.
		standing( settings.get().instructions ),
		text,
		refsNote( refs ),
		liveMenus && isTheme( session ) ? 'The author confirmed a live menu change for this message, from the Menus tab: you may call menus-update now, for the change asked here only.' : '',
		attachments.length ? `Attached (read each with the Read tool before building): ${ attachments.join( ', ' ) }` : '',
		attachments.some( ( a ) => /-part-\d+-of-\d+\.jpg$/.test( a ) ) ? 'Files named "…-part-N-of-M.jpg" are one tall picture cut from top to bottom into overlapping pieces: read them in order. The uncut file is the same picture, small: use it for the order of the sections, the pieces for what is in them. Follow "Building from a picture".' : '',
	].filter( Boolean ).join( '\n\n' );

	session.items.push( { kind: 'user', text, attachments, ...( refs.length ? { refs } : {} ) } );
	push( session.id, { t: 'item', index: session.items.length - 1, item: session.items[ session.items.length - 1 ] } );
	sessions.save( session );

	const abort = new AbortController();
	entry.abort = abort;
	entry.since = Date.now();
	push( session.id, { t: 'status', running: true } );
	// Anyone opening the page in WordPress meanwhile is told, and their saving waits for the agent.
	const lock = isTheme( session ) ? { first: Promise.resolve( null ), release: async () => {} } : holdLock( apiFor( site, password ), session.postId );
	void lock.first.then( ( state ) => {
		const text = editorNotice( state );
		if ( text ) {
			push( session.id, { t: 'notice', text } );
		}
	} );
	const state: { wrote: boolean; context?: number } = { wrote: false };
	const began = Date.now();
	// Usually instant: fetched once per launch (and warmed for the sandbox as soon as it is up).
	let checks = 0;
	const check = async () => {
		const wp = apiFor( site, password );
		// The Site Editor is not opened for a header, footer or template: only the front end is looked at.
		const [ preview, login ] = await Promise.all( [
			previewOf( wp, session ),
			siteWide( session ) || isTheme( session ) ? null : wp.editorLink( session.postId ),
		] );
		return checkPage( {
			previewUrl: preview.previewUrl,
			editorUrl: login,
			shotsDir: join( workDir, 'shots' ),
			label: `turn-${ session.turns.length }-check-${ ++checks }`,
		} );
	};
	// Looking elsewhere is for reference, not for browsing: a handful of pages a turn.
	let views = 0;
	const view = async ( url: string, phone: boolean ) => {
		if ( views >= 6 ) {
			throw new Error( 'Six pages have been opened this turn already; work from those.' );
		}
		return viewPage( { url, phone, siteUrl: site.url, shotsDir: join( workDir, 'shots' ), label: `turn-${ session.turns.length }-view-${ ++views }` } );
	};
	const offer = async ( input: { target: string; title?: string; task: string } ): Promise<SubTarget> => {
		const target = await subTarget( apiFor( site, password ), session, input );
		session.items.push( { kind: 'subtask', task: input.task.trim(), target } );
		push( session.id, { t: 'item', index: session.items.length - 1, item: session.items[ session.items.length - 1 ] } );
		sessions.save( session );
		return target;
	};
	const done = Promise.all( [ catalogFor( site, password, buildsBlicks( site, session ) ), layoutNow( site, password, session ) ] ).then( ( [ catalog, layout ] ) => turnWith( {
		session, site, password, prompt: layout ? `${ prompt }\n\n${ layout.text }` : prompt, layout: layout?.blocks, check, view, offer, liveMenus: liveMenus && isTheme( session ), rules: rulesFor( site, catalog, session ), workDir, abort,
		onEvent: ( event ) => apply( session, text, state, event ),
	}, true ) ).finally( () => {
		void lock.release();
		if ( state.wrote ) {
			session.turns[ session.turns.length - 1 ].seconds = Math.round( ( Date.now() - began ) / 1000 );
			sessions.save( session );
			push( session.id, { t: 'turns', turns: session.turns } );
		}
		entry.abort = null;
		push( session.id, { t: 'status', running: false } );
		if ( ( state.context ?? 0 ) > FRESH_OVER ) {
			// Every later call would read all of this again. Close the conversation now and have a
			// new process ready, so the next message pays for neither the history nor the start-up.
			console.log( `[turn ${ session.id.slice( 0, 8 ) }] ${ Math.round( ( state.context ?? 0 ) / 1000 ) }k tokens a call: the next message starts a fresh conversation` );
			session.sdkSessionId = undefined;
			session.fresh = true;
			sessions.save( session );
			coolDown( session.id );
			prewarm( session );
		}
	} );
	return { done };
}

/** The set as the browser needs it: each finished variant with a fresh, short-lived link to look at it. */
async function variantsView( session: Session ): Promise<VariantSet | null> {
	const set = session.variants;
	if ( ! set ) {
		return null;
	}
	const { wp } = await wpFor( session.siteId );
	const options = await Promise.all( set.options.map( async ( o ) => ( {
		...o,
		previewUrl: 'ok' === o.status ? ( await wp.preview( o.postId ).catch( () => null ) )?.previewUrl ?? null : null,
	} ) ) );
	return { ...set, options };
}

/**
 * Forgets the set and throws the private copies away. The board closes at once; the copies go to
 * the site's trash behind it, which on a slow site takes a few seconds nobody needs to wait for.
 */
function dropVariants( session: Session ): void {
	const set = session.variants;
	if ( ! set ) {
		return;
	}
	session.variants = null;
	sessions.save( session );
	push( session.id, { t: 'variants', variants: null } );
	void wpFor( session.siteId ).then( ( { wp } ) => Promise.all( set.options.map( ( o ) => wp.trash( session.restBase, o.postId ).catch( () => {} ) ) ) ).catch( () => {} );
}

/**
 * Builds several takes on one request at once, each on its own private copy of the page. The
 * page is not written until the author keeps one.
 */
async function startVariants( session: Session, text: string, count: number, refs: PageRef[] ): Promise<void> {
	const entry = room( session.id );
	if ( entry.abort ) {
		throw new HttpError( 409, 'The agent is still working on the last message.' );
	}
	if ( session.variants ) {
		throw new HttpError( 409, 'Keep or discard the variants in the preview first.' );
	}
	if ( siteWide( session ) ) {
		throw new HttpError( 400, 'Variants work on pages only: a header, footer or template has no private copy to try them on.' );
	}
	const site = siteOf( session.siteId );
	if ( ! site ) {
		throw new HttpError( 404, 'That site is no longer saved.' );
	}
	const password = await passwordOf( site.id );
	const wp = apiFor( site, password );
	const workDir = sessions.workDir( session.id );
	const abort = new AbortController();
	entry.abort = abort;
	entry.since = Date.now();

	const add = ( item: ChatItem ) => {
		session.items.push( item );
		push( session.id, { t: 'item', index: session.items.length - 1, item } );
	};
	add( { kind: 'user', text, variants: count, ...( refs.length ? { refs } : {} ) } );
	push( session.id, { t: 'status', running: true } );

	const set: VariantSet = { prompt: text, at: new Date().toISOString(), options: [] };
	const tell = () => {
		sessions.save( session );
		push( session.id, { t: 'variants', variants: set } );
	};
	try {
		for ( let n = 1; n <= count; n++ ) {
			set.options.push( { n, postId: await wp.copyDraft( session.restBase, session.postId, `${ session.title } — variant ${ n }` ), status: 'run', note: '', blockCount: 0 } );
		}
	} catch ( e ) {
		await Promise.all( set.options.map( ( o ) => wp.trash( session.restBase, o.postId ).catch( () => {} ) ) );
		entry.abort = null;
		add( { kind: 'error', text: `The variants could not be started: ${ ( e as Error ).message }` } );
		sessions.save( session );
		push( session.id, { t: 'status', running: false } );
		return;
	}
	session.variants = set;
	tell();

	const request = [ standing( settings.get().instructions ), text, refsNote( refs ) ].filter( Boolean ).join( '\n\n' );
	const build = async ( option: VariantOption, rules: string ) => {
		let wrote = false;
		let failure = '';
		let checks = 0;
		let views = 0;
		const label = `variant-${ option.n }-${ Date.now() }`;
		await turnWith( {
			session: { ...session, postId: option.postId, title: `${ session.title } — variant ${ option.n }` },
			site, password, rules, workDir, abort, fork: true,
			offer: async () => {
				throw new Error( 'a variant cannot offer sub-tasks. Build this take only.' );
			},
			prompt: variantPrompt( request, option.n, count ),
			check: async () => {
				const [ preview, login ] = await Promise.all( [ wp.preview( option.postId ), wp.editorLink( option.postId ) ] );
				return checkPage( { previewUrl: preview.previewUrl, editorUrl: login, shotsDir: join( workDir, 'shots' ), label: `${ label }-check-${ ++checks }` } );
			},
			view: async ( url, phone ) => {
				if ( views >= 6 ) {
					throw new Error( 'Six pages have been opened this turn already; work from those.' );
				}
				return viewPage( { url, phone, siteUrl: site.url, shotsDir: join( workDir, 'shots' ), label: `${ label }-view-${ ++views }` } );
			},
			onEvent: ( event ) => {
				// A variant is a side branch: nothing it says or does joins the session's own conversation.
				if ( 'assistant' === event.t ) {
					option.note = event.text.replace( /\s+/g, ' ' ).trim().slice( 0, 400 );
				} else if ( 'tool_result' === event.t && event.wrote ) {
					wrote = true;
					option.blockCount = event.wrote.blockCount;
					tell();
				} else if ( 'done' === event.t && ! event.ok ) {
					failure = event.error ?? 'The run failed.';
				}
			},
		}, false );
		option.status = wrote && ! failure ? 'ok' : 'err';
		if ( 'err' === option.status ) {
			option.note = failure || 'It finished without writing anything.';
		}
		tell();
	};
	void catalogFor( site, password, buildsBlicks( site, session ) )
		.then( ( catalog ) => Promise.all( set.options.map( ( o ) => build( o, rulesFor( site, catalog, session ) ) ) ) )
		.catch( ( e ) => add( { kind: 'error', text: ( e as Error ).message } ) )
		.finally( () => {
			for ( const o of set.options ) {
				if ( 'run' === o.status ) {
					o.status = 'err';
					o.note = 'Stopped.';
				}
			}
			add( { kind: 'assistant', text: variantsSummary( set ) } );
			tell();
			entry.abort = null;
			push( session.id, { t: 'status', running: false } );
		} );
}

// -------------------------------------------------------------------------------------------
// Building a whole site
// -------------------------------------------------------------------------------------------

const builds = new BuildStore();
// A build the app was closed during cannot carry on: what it finished stays, as drafts, to review.
for ( const build of builds.list() ) {
	if ( 'building' === build.status || 'publishing' === build.status ) {
		for ( const item of [ ...build.parts, ...build.pages ] ) {
			if ( 'waiting' === item.state || 'building' === item.state ) {
				Object.assign( item, { state: 'failed', error: 'Stopped: Blicks Design was closed during the build.' } );
			}
		}
		build.status = 'review';
		build.error = 'Blicks Design was closed during this build. The pages it finished are kept as drafts.';
		builds.save( build );
	}
}
/** Pages built at once. Each is a full agent turn, so more mostly waits on the model. */
const BUILD_LANES = 3;

/**
 * The site a build writes to, once it is known to be able to: the sandbox once it is up, a site
 * signed in with an administrator's password, or a Blicks Connect connection with design write.
 */
async function buildWp( siteId: string ): Promise<SiteApi> {
	const box = sandboxes.get( siteId );
	if ( box && 'ready' !== box.state().status ) {
		box.start();
		throw new HttpError( 503, `${ box.name } is still starting. Try again in a moment.` );
	}
	const { wp } = await wpFor( siteId );
	// Blicks' own design system is what the build writes to; this asks the site whether it can.
	const refused = await wp.buildCheck().catch( ( e ) => ( e as Error ).message );
	if ( refused ) {
		throw new HttpError( 400, refused );
	}
	return wp;
}

/** Is any chat on this site at work? */
function running( siteId: string ): boolean {
	return sessions.list().some( ( s ) => s.siteId === siteId && null !== ( live.get( s.id )?.abort ?? null ) );
}

const lastError = ( session: Session ): string | null => {
	const last = session.items[ session.items.length - 1 ];
	return last && 'error' === last.kind ? last.text : null;
};

/**
 * The site's saved looks as build styles, to start from: on a Blicks Connect site with theme
 * mode. Each needs every colour a build sets; a font the look does not set is the site's first.
 */
async function looksOf( wp: SiteApi, fonts: string[] ): Promise<SiteStyle[]> {
	if ( ! ( wp instanceof ConnectSite ) || ! themeReady( await wp.abilities().catch( () => [] ) ).ok ) {
		return [];
	}
	const listed = await wp.ability( 'design-kits', { action: 'list' } ).catch( () => ( { kits: [] } ) );
	const out: SiteStyle[] = [];
	for ( const k of ( listed.kits ?? [] ).slice( 0, 6 ) ) {
		const colors: Record<string, string> = {};
		for ( const key of COLOR_KEYS ) {
			const value = String( k.colors?.[ key ] ?? '' );
			if ( /^#[0-9a-f]{6}$/i.test( value ) ) {
				colors[ key ] = value.toLowerCase();
			}
		}
		if ( Object.keys( colors ).length === COLOR_KEYS.length ) {
			out.push( { name: String( k.name ?? 'Look' ).slice( 0, 40 ), colors, heading: k.fonts?.heading ?? fonts[ 0 ], body: k.fonts?.body ?? fonts[ 0 ], kit: String( k.id ) } );
		}
	}
	return out;
}

/** Sets the look, makes every page a draft with its own chat, then runs the chats a few at a time. */
async function runBuild( build: SiteBuild ): Promise<void> {
	const save = () => builds.save( build );
	const step = ( text: string ) => {
		build.steps.push( text );
		save();
	};
	try {
		const wp = await buildWp( build.siteId );
		const { plan, style } = build;
		if ( style.kit && wp instanceof ConnectSite ) {
			// A saved look: its language, colours and values, put live through the draft as Publish does.
			await wp.ability( 'design-kits', { action: 'draft', id: style.kit } );
			await wp.ability( 'design-system-publish' );
		} else {
			await wp.setDesign( designPayload( style ) );
		}
		step( `Colours and fonts set: ${ style.name }` );
		await wp.setIdentity( { title: plan.title, tagline: plan.tagline } );
		step( `Site title set: ${ plan.title }` );

		for ( const item of build.pages ) {
			const page = plan.pages.find( ( p ) => p.slug === item.slug )!;
			const session = await createSession( { siteId: build.siteId, restBase: 'pages', title: item.title } );
			await wp.setSlug( session.postId, page.slug ).catch( () => null );
			session.brief = pageBrief( plan, style, page );
			sessions.save( session );
			Object.assign( item, { sessionId: session.id, postId: session.postId } );
			save();
		}
		step( `${ build.pages.length } pages made as drafts` );

		// The header and footer chats hang off the front page's chat, so its preview shows their drafts.
		const front = build.pages.find( ( p ) => p.front );
		const rows = await wp.siteWide();
		const used = await wp.partsInUse().catch( () => [] as string[] );
		for ( const item of build.parts ) {
			const row = pickPart( rows, item.area!, used );
			if ( ! row?.restId ) {
				Object.assign( item, { state: 'failed', error: `This theme has no ${ item.area }.` } );
				continue;
			}
			try {
				const session = await createSession( { siteId: build.siteId, restBase: 'template-parts', restId: row.restId, ...( front?.sessionId ? { parentId: front.sessionId } : {} ) } );
				session.brief = partBrief( plan, style, item.area! );
				sessions.save( session );
				Object.assign( item, { sessionId: session.id, postId: session.postId } );
			} catch ( e ) {
				Object.assign( item, { state: 'failed', error: ( e as Error ).message } );
			}
			save();
		}

		const run = async ( item: SiteBuildItem ) => {
			const session = item.sessionId ? sessions.get( item.sessionId ) : null;
			if ( ! session ) {
				return;
			}
			item.state = 'building';
			save();
			try {
				const { done } = await startTurn( session, item.area ? `Build the site ${ item.area } as described above.` : 'Build this page as described above.', [] );
				await done;
				const failed = lastError( sessions.get( session.id ) ?? session );
				Object.assign( item, failed ? { state: 'failed', error: failed } : { state: 'done', error: undefined } );
			} catch ( e ) {
				Object.assign( item, { state: 'failed', error: ( e as Error ).message } );
			}
			save();
		};
		await inBatches( [ ...build.parts, ...build.pages ].filter( ( i ) => i.sessionId ), BUILD_LANES, run );
		build.status = 'review';
		step( 'Every page built. Each is still a draft.' );
	} catch ( e ) {
		build.status = 'failed';
		build.error = ( e as Error ).message;
		save();
	}
}

/** Publishes every finished page, the header and footer, and makes the front page the home page. */
async function publishBuild( build: SiteBuild ): Promise<void> {
	const { wp } = await wpFor( build.siteId );
	build.status = 'publishing';
	builds.save( build );
	try {
		for ( const item of build.pages ) {
			if ( 'done' === item.state && item.postId ) {
				item.link = await wp.publish( 'pages', item.postId );
				item.state = 'live';
				builds.save( build );
			}
		}
		for ( const item of build.parts ) {
			const session = item.sessionId ? sessions.get( item.sessionId ) : null;
			if ( 'done' === item.state && session?.restId && onDraft( session ) ) {
				item.link = await wp.publishPart( session.restBase, session.restId, session.slug ?? '', session.postId );
				session.base = hashOf( await wp.partContent( session.restBase, session.restId ) );
				sessions.save( session );
				item.state = 'live';
				builds.save( build );
			}
		}
		const front = build.pages.find( ( p ) => p.front && 'live' === p.state );
		if ( front?.postId ) {
			await wp.setIdentity( { frontPageId: front.postId } );
			build.steps.push( `${ front.title } is the front page` );
		}
		build.status = 'published';
		build.steps.push( 'Published' );
	} catch ( e ) {
		build.status = 'review';
		build.error = `Publishing stopped: ${ ( e as Error ).message }`;
	}
	builds.save( build );
}

/** Build routes, or false when the path is not one. */
async function buildApi( req: IncomingMessage, res: ServerResponse, method: string, path: string ): Promise<boolean> {
	let m: RegExpMatchArray | null;
	if ( 'POST' === method && '/builds/plan' === path ) {
		const b = await body( req );
		const brief = String( b.brief ?? '' ).trim();
		if ( brief.length < 10 ) {
			throw new HttpError( 400, 'Say a little more about the site: what it is for and who it is for.' );
		}
		const wp = await buildWp( String( b.siteId ?? '' ) );
		const fonts = await wp.designFonts();
		if ( 0 === fonts.length ) {
			throw new HttpError( 400, 'This site has no fonts in its design system to choose from.' );
		}
		const [ plan, looks ] = await Promise.all( [
			makePlan( brief.slice( 0, 4000 ), fonts, sessions.workDir( 'site-plans' ), new AbortController() ).catch( ( e ) => {
				throw new HttpError( 502, ( e as Error ).message );
			} ),
			looksOf( wp, fonts ),
		] );
		json( res, 200, { plan: { ...plan, styles: [ ...plan.styles, ...looks ] }, fonts } );
		return true;
	}
	if ( 'POST' === method && '/builds' === path ) {
		const b = await body( req );
		const siteId = String( b.siteId ?? '' );
		const wp = await buildWp( siteId );
		const plan = checkPlan( b.plan, await wp.designFonts() );
		if ( ! plan ) {
			throw new HttpError( 400, 'The plan needs at least one page and one complete style.' );
		}
		if ( builds.list().some( ( x ) => x.siteId === siteId && ( 'building' === x.status || 'publishing' === x.status ) ) ) {
			throw new HttpError( 409, 'This site is being built already. Wait for it to finish.' );
		}
		// Colours, fonts and the site name are site-wide: on a real site they change for visitors
		// as soon as the build starts, before any page is published. The author says so first.
		if ( ! sandboxes.has( siteId ) && true !== b.confirmLive ) {
			throw new HttpError( 400, 'Confirm that the colours, fonts and site name change on the live site straight away.' );
		}
		const style = plan.styles[ Math.min( Math.max( 0, Number( b.style ) || 0 ), plan.styles.length - 1 ) ];
		const build = builds.create( {
			siteId, brief: String( b.brief ?? '' ).slice( 0, 4000 ), plan, style, status: 'building', steps: [],
			parts: ( [ 'header', 'footer' ] as const ).map( ( area ) => ( { title: 'header' === area ? 'Header' : 'Footer', area, state: 'waiting' } ) ),
			pages: plan.pages.map( ( p ) => ( { title: p.title, slug: p.slug, front: p.front, state: 'waiting' } ) ),
		} );
		void runBuild( build );
		json( res, 200, { build } );
		return true;
	}
	if ( 'GET' === method && '/builds' === path ) {
		json( res, 200, { builds: builds.list().slice( 0, 10 ) } );
		return true;
	}
	if ( 'GET' === method && ( m = path.match( /^\/builds\/([\w-]+)$/ ) ) ) {
		const build = builds.get( m[ 1 ] );
		if ( ! build ) {
			throw new HttpError( 404, 'No such build.' );
		}
		json( res, 200, { build } );
		return true;
	}
	if ( 'POST' === method && ( m = path.match( /^\/builds\/([\w-]+)\/publish$/ ) ) ) {
		const build = builds.get( m[ 1 ] );
		if ( ! build ) {
			throw new HttpError( 404, 'No such build.' );
		}
		if ( 'review' !== build.status ) {
			throw new HttpError( 409, 'Only a finished build can be published.' );
		}
		await publishBuild( build );
		json( res, 200, { build } );
		return true;
	}
	return false;
}

async function api( req: IncomingMessage, res: ServerResponse, url: URL ): Promise<void> {
	const path = url.pathname.replace( /^\/api/, '' );
	const method = req.method ?? 'GET';
	let m: RegExpMatchArray | null;

	if ( path.startsWith( '/builds' ) && await buildApi( req, res, method, path ) ) {
		return;
	}
	if ( '/settings' === path ) {
		if ( 'POST' === method ) {
			const had = settings.get();
			const now = settings.update( await body( req ) );
			if ( had.provider !== now.provider || had.models.claude !== now.models.claude ) {
				// A waiting model process was started with the old choice. Ones at work are left to finish.
				coolDown( undefined, true );
			}
		}
		return json( res, 200, { settings: settings.get(), providers: await detect( 'fresh' === url.searchParams.get( 'look' ) ) } );
	}
	if ( 'GET' === method && '/state' === path ) {
		return json( res, 200, { sites: [ ...sandboxes.all().map( ( box ) => box.site() ), ...sites.list() ], sessions: sessions.list().map( ( s ) => ( { ...s, running: null !== ( live.get( s.id )?.abort ?? null ) } ) ), sandbox: sandboxes.main.state(), images: imageKeys.state(), cli: specOf( settings.get().provider ).name } );
	}
	if ( ( m = path.match( /^\/images\/(pexels|pixabay)$/ ) ) ) {
		const provider = m[ 1 ] as KeyedProvider;
		if ( 'DELETE' === method ) {
			imageKeys.remove( provider );
			return json( res, 200, { images: imageKeys.state() } );
		}
		if ( 'POST' === method ) {
			const key = String( ( await body( req ) ).key ?? '' ).trim();
			if ( ! /^[\w-]{16,128}$/.test( key ) ) {
				throw new HttpError( 400, 'That does not look like an API key.' );
			}
			// One real search before it is kept: a wrong key is found out now, not mid-build.
			await checkKey( provider, key ).catch( ( e ) => {
				throw new HttpError( 400, ( e as Error ).message );
			} );
			imageKeys.set( provider, key );
			return json( res, 200, { images: imageKeys.state() } );
		}
	}
	if ( 'GET' === method && ( m = path.match( /^\/sessions\/([\w-]+)\/credits$/ ) ) ) {
		const session = sessions.get( m[ 1 ] );
		if ( ! session ) {
			throw new HttpError( 404, 'No such session.' );
		}
		return json( res, 200, { credits: new Credits( sessions.workDir( session.id ) ).list() } );
	}
	if ( 'POST' === method && '/sites/check' === path ) {
		// What a site has, before any password: the setup steps show only what is still missing.
		const b = await body( req );
		const url = String( b.url ?? '' );
		try {
			const found = await discover( url );
			const saved = sites.list().find( ( s ) => s.url === found.url );
			return json( res, 200, { url: found.url, title: found.title, connect: found.connect, blicks: found.blicks, saved: saved?.id ?? null } );
		} catch ( e ) {
			const why = ( e as Error ).message;
			// The common slip, said plainly: a local site on http given as https.
			throw new HttpError( 400, /SSL|EPROTO|certificate/i.test( why )
				? 'No WordPress site answered there over https. Check the address; a local site may need http:// instead.'
				: why );
		}
	}
	if ( 'POST' === method && '/sites/approve' === path ) {
		// Sign-in by approval: the site's own screen, opened in the browser, hands the app a token.
		const b = await body( req );
		try {
			const found = await discover( String( b.url ?? '' ) );
			if ( ! found.connect ) {
				throw new Error( 'This site does not have Blicks Connect yet. Install and activate it, then try again.' );
			}
			const started = await approvals.start( found.url, String( b.name ?? '' ).trim() || found.title || new URL( found.url ).hostname );
			return json( res, 200, started );
		} catch ( e ) {
			throw new HttpError( 400, ( e as Error ).message );
		}
	}
	if ( 'GET' === method && ( m = path.match( /^\/sites\/approve\/([0-9a-f]{48})$/ ) ) ) {
		return json( res, 200, approvals.status( m[ 1 ] ) );
	}
	if ( 'POST' === method && '/sandboxes' === path ) {
		const box = await sandboxes.add( String( ( await body( req ) ).name ?? '' ) );
		return json( res, 200, { site: box.site() } );
	}
	if ( ( m = path.match( /^\/sandboxes\/(sandbox-[0-9a-f]{8}|sandbox)\/(start|stop|rename)$/ ) ) && 'POST' === method ) {
		const box = sandboxes.get( m[ 1 ] );
		if ( ! box ) {
			throw new HttpError( 404, 'That sandbox is gone.' );
		}
		if ( 'start' === m[ 2 ] ) {
			box.start();
		} else if ( 'stop' === m[ 2 ] ) {
			await box.stop();
		} else {
			sandboxes.rename( box.id, String( ( await body( req ) ).name ?? '' ) );
		}
		return json( res, 200, { site: box.site() } );
	}
	if ( ( m = path.match( /^\/sandboxes\/(sandbox-[0-9a-f]{8})$/ ) ) && 'DELETE' === method ) {
		if ( running( m[ 1 ] ) ) {
			throw new HttpError( 409, 'A chat on this sandbox is working. Stop it first.' );
		}
		await sandboxes.remove( m[ 1 ] ).catch( ( e ) => {
			throw new HttpError( 400, ( e as Error ).message );
		} );
		return json( res, 200, { ok: true } );
	}
	if ( 'POST' === method && '/sites' === path ) {
		const b = await body( req );
		const input = { name: String( b.name ?? '' ).trim(), url: String( b.url ?? '' ).trim().replace( /\/+$/, '' ), username: String( b.username ?? '' ).trim() };
		const password = String( b.password ?? '' );
		if ( ! input.name || ! /^https?:\/\//.test( input.url ) || ! input.username || ! password ) {
			throw new HttpError( 400, 'Name, an http(s) URL, a username and an application password are all needed.' );
		}
		// Every site connects through Blicks Connect: one connection, with the access areas its
		// owner set, covers Blicks' tools too when Blicks is active beside it.
		const index = await discover( input.url ).catch( ( e ) => {
			throw new HttpError( 400, ( e as Error ).message );
		} );
		if ( ! index.connect ) {
			throw new HttpError( 400, 'This site does not have Blicks Connect yet. Install and activate it, then try again.' );
		}
		const kind = 'connect' as const;
		const found = await apiFor( { ...input, kind }, password ).check().catch( ( e ) => {
			throw new HttpError( 400, ( e as Error ).message );
		} );
		const blicks = index.blicks ? { blicks: true } : {};
		// The same address again (say, after Blicks Connect was installed there) signs the saved
		// site in anew rather than adding a second one, so its chats keep their site.
		const same = sites.list().find( ( s ) => s.url === input.url );
		const site = same
			? sites.replace( same.id, { ...input, kind, ...blicks }, password )
			: sites.add( { ...input, kind, ...blicks }, password );
		blicksSeen.delete( site.id );
		return json( res, 200, { site, user: found.user, kind } );
	}
	if ( 'DELETE' === method && ( m = path.match( /^\/sites\/([\w-]+)$/ ) ) ) {
		sites.remove( m[ 1 ] );
		coolDown();
		return json( res, 200, { ok: true } );
	}
	if ( 'GET' === method && ( m = path.match( /^\/sites\/([\w-]+)\/pages$/ ) ) ) {
		const { wp } = await wpFor( m[ 1 ] );
		const [ pages, wide ] = await Promise.all( [ wp.pages(), wp.siteWide() ] );
		return json( res, 200, { pages: [ ...pages, ...wide ] } );
	}
	if ( ( m = path.match( /^\/sites\/([\w-]+)\/theme(?:\/(look|publish|discard|preview|sync))?$/ ) ) ) {
		const siteId = m[ 1 ];
		const action = m[ 2 ] ?? '';
		if ( 'GET' === method && '' === action ) {
			return json( res, 200, ( await themeNow( siteId ) ).state );
		}
		if ( 'GET' === method && 'preview' === action ) {
			const chip = String( url.searchParams.get( 'chip' ) ?? 'home' );
			return json( res, 200, { previewUrl: await themePreview( siteId, 'post' === chip ? 'post' : '404' === chip ? '404' : 'home' ) } );
		}
		if ( 'POST' === method && 'look' === action ) {
			const input = await body( req );
			const id = String( input.id ?? '' );
			const connect = await themeSite( siteId );
			// Trying a look replaces the draft's colours and fonts whole, so the draft as it was before
			// the first one is kept, and Undo puts it back. No draft then means none after Undo.
			if ( id ) {
				if ( true === input.first || ! beforeLook.has( siteId ) ) {
					beforeLook.set( siteId, await draftNow( connect ) );
				}
				await connect.ability( 'design-kits', { action: 'draft', id } );
			} else {
				const before = beforeLook.get( siteId ) ?? null;
				beforeLook.delete( siteId );
				await ( before
					? connect.ability( 'design-system-draft', { action: 'set', replace: true, values: before.values, ...( before.language ? { language: before.language } : {} ) } )
					: connect.ability( 'design-system-draft', { action: 'clear' } ) );
			}
			return json( res, 200, ( await themeNow( siteId ) ).state );
		}
		if ( 'POST' === method && 'publish' === action ) {
			const { call, parts, state } = await themeNow( siteId );
			const { wp } = await wpFor( siteId );
			const result = await publishTheme( call, parts, async ( p ) => {
				const chat = sessions.get( p.id );
				if ( ! chat || ! chat.restId ) {
					return;
				}
				if ( chat.base && hashOf( await wp.partContent( chat.restBase, chat.restId ) ) !== chat.base ) {
					throw new Error( `the live ${ chat.title } was changed after its draft was made. Publish it from its own chat to replace those changes.` );
				}
				await wp.publishPart( chat.restBase, chat.restId, chat.slug ?? '', chat.postId );
				chat.base = hashOf( await wp.partContent( chat.restBase, chat.restId ) );
				sessions.save( chat );
			}, state );
			return json( res, result.error ? 409 : 200, { ...result, state: ( await themeNow( siteId ) ).state } );
		}
		if ( 'POST' === method && 'sync' === action ) {
			// The author's button only: the agent never gets design-theme-sync.
			await ( await themeSite( siteId ) ).ability( 'design-theme-sync' );
			return json( res, 200, ( await themeNow( siteId ) ).state );
		}
		if ( 'POST' === method && 'discard' === action ) {
			const { call, state } = await themeNow( siteId );
			await discardTheme( call, state );
			return json( res, 200, ( await themeNow( siteId ) ).state );
		}
	}
	if ( 'POST' === method && '/sessions' === path ) {
		const b = await body( req );
		return json( res, 200, { session: await createSession( {
			siteId: String( b.siteId ?? '' ),
			restBase: String( b.restBase ?? 'pages' ),
			restId: undefined === b.restId ? undefined : String( b.restId ),
			postId: b.postId ? Number( b.postId ) : undefined,
			title: undefined === b.title ? undefined : String( b.title ),
			parentId: b.parentId ? String( b.parentId ) : undefined,
		} ) } );
	}
	if ( ( m = path.match( /^\/sessions\/([\w-]+)(?:\/([\w-]+))?$/ ) ) ) {
		const session = need( m[ 1 ] );
		const action = m[ 2 ] ?? '';
		if ( 'GET' === method && 'events' === action ) {
			res.writeHead( 200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' } );
			const entry = room( session.id );
			entry.clients.add( res );
			res.write( `data: ${ JSON.stringify( { t: 'hello', session, running: null !== entry.abort, since: entry.since } satisfies PushEvent ) }\n\n` );
			req.on( 'close', () => entry.clients.delete( res ) );
			prewarm( session );
			return;
		}
		if ( 'DELETE' === method && '' === action ) {
			// Removing a chat: a header, footer or template's draft copy goes with it; a page stays
			// on the site as it is, and so does anything already published.
			if ( room( session.id ).abort ) {
				throw new HttpError( 409, 'Stop the agent first.' );
			}
			if ( sessions.list().some( ( s ) => s.parentId === session.id ) ) {
				throw new HttpError( 409, 'Remove the chats started from this one first.' );
			}
			if ( onDraft( session ) ) {
				const { wp } = await wpFor( session.siteId );
				await wp.trash( session.restBase, session.postId ).catch( () => {} );
			}
			dropVariants( session );
			sessions.remove( session.id );
			// The card that started it, in the chat above, offers Start again rather than a dead link.
			const parent = session.parentId ? sessions.get( session.parentId ) : null;
			if ( parent && parent.items.some( ( it ) => 'subtask' === it.kind && it.sessionId === session.id ) ) {
				parent.items = parent.items.map( ( it ) => ( 'subtask' === it.kind && it.sessionId === session.id ? { ...it, sessionId: undefined } : it ) );
				sessions.save( parent );
			}
			return json( res, 200, { ok: true } );
		}
		if ( 'GET' === method && 'editor' === action ) {
			// The sandbox has no password to type, so its editor link signs in on the way. A real
			// site's does not: that would sign the author's own browser in over whoever is there.
			const { wp } = await wpFor( session.siteId );
			// A draft copy opens as the page it is kept in; a live header, footer or template in the Site Editor.
			const wide = siteWide( session ) && session.restId && ! onDraft( session );
			const login = sandboxes.has( session.siteId ) ? await wp.loginUrl( wide ? Wp.siteEditor( session.restBase, session.restId ?? '' ) : `post.php?post=${ session.postId }&action=edit` ) : null;
			return json( res, 200, { url: login ?? ( await previewOf( wp, session ) ).editUrl } );
		}
		if ( 'GET' === method && 'preview' === action ) {
			return json( res, 200, await previewOf( ( await wpFor( session.siteId ) ).wp, session ) );
		}
		if ( 'POST' === method && 'message' === action ) {
			const b = await body( req );
			const text = String( b.text ?? '' ).trim();
			if ( ! text ) {
				throw new HttpError( 400, 'Say what to build or change.' );
			}
			await startTurn( session, text, Array.isArray( b.attachments ) ? b.attachments : [], cleanRefs( b.refs ), true === b.liveMenus );
			return json( res, 202, { ok: true } );
		}
		if ( 'POST' === method && 'quick-ask' === action ) {
			// A rewording of pointed-at text, answered in seconds and shown in the preview before
			// anything is saved. `pass` hands the request to the full agent instead.
			const b = await body( req );
			const text = String( b.text ?? '' ).trim();
			const refs = cleanRefs( b.refs );
			const entry = room( session.id );
			const site = siteOf( session.siteId );
			// Quick edits read Blicks layouts; on a Connect site the message goes to the agent.
			if ( ! text || 0 === refs.length || ! site || ! buildsBlicks( site, session ) || entry.abort || session.variants ) {
				return json( res, 200, { pass: true } );
			}
			const abort = new AbortController();
			entry.abort = abort;
			entry.since = Date.now();
			push( session.id, { t: 'status', running: true } );
			try {
				const targets = await readTexts( site, await passwordOf( site.id ), session.postId, refs.map( ( r ) => r.id ) );
				const found = targets ? await rephrase( text, targets, sessions.workDir( session.id ), abort ) : null;
				if ( ! targets || ! found ) {
					return json( res, 200, { pass: true } );
				}
				const edits: TextEdit[] = found.map( ( e ) => {
					const from = targets.find( ( t ) => t.id === e.id );
					return { id: e.id, block: from?.block ?? '', before: from?.text ?? '', text: e.text };
				} ).filter( ( e ) => e.text !== e.before );
				if ( 0 === edits.length ) {
					return json( res, 200, { pass: true } );
				}
				const add = ( item: ChatItem ) => {
					session.items.push( item );
					push( session.id, { t: 'item', index: session.items.length - 1, item } );
				};
				add( { kind: 'user', text, refs } );
				add( { kind: 'assistant', text: `${ edits.map( ( e ) => `- “${ e.before }” → **“${ e.text }”**` ).join( '\n' ) }\n\nShown in the preview, not saved yet. **Keep** or **Discard** above the page, or ask for another wording.` } );
				sessions.save( session );
				return json( res, 200, { edits } );
			} catch {
				return json( res, 200, { pass: true } );
			} finally {
				entry.abort = null;
				push( session.id, { t: 'status', running: false } );
			}
		}
		if ( 'POST' === method && 'quick-save' === action ) {
			if ( room( session.id ).abort ) {
				throw new HttpError( 409, 'Wait for the agent to finish, or stop it, before saving edits.' );
			}
			if ( session.variants ) {
				throw new HttpError( 409, 'Keep or discard the variants first.' );
			}
			const site = siteOf( session.siteId );
			if ( site && ! buildsBlicks( site, session ) ) {
				throw new HttpError( 400, 'Quick text edits work on Blicks pages only. Ask the agent for the change instead.' );
			}
			if ( ! site ) {
				throw new HttpError( 404, 'That site is no longer saved.' );
			}
			const given = ( await body( req ) ).edits;
			const edits: TextEdit[] = ( Array.isArray( given ) ? given : [] ).slice( 0, 40 ).map( ( e ) => ( {
				id: String( e?.id ?? '' ), block: String( e?.block ?? '' ), before: String( e?.before ?? '' ), text: String( e?.text ?? '' ),
			} ) ).filter( ( e ) => /^[A-Za-z0-9_-]{1,40}$/.test( e.id ) );
			if ( 0 === edits.length ) {
				throw new HttpError( 400, 'There is nothing to save.' );
			}
			let wrote;
			try {
				wrote = await saveEdits( site, await passwordOf( site.id ), session.postId, edits );
			} catch ( e ) {
				throw new HttpError( 400, ( e as Error ).message );
			}
			const first = tidy( edits[ 0 ].text );
			session.turns.push( {
				n: session.turns.length + 1,
				prompt: 1 === edits.length ? `Text edit: “${ first.slice( 0, 60 ) }”` : `${ edits.length } text edits: “${ first.slice( 0, 40 ) }”…`,
				at: new Date().toISOString(), revisionId: wrote.revisionId, blockCount: wrote.blockCount, seconds: 0,
			} );
			sessions.save( session );
			push( session.id, { t: 'turns', turns: session.turns } );
			push( session.id, { t: 'reload' } );
			return json( res, 200, { ok: true, changed: wrote.changed } );
		}
		if ( 'POST' === method && 'variants' === action ) {
			const b = await body( req );
			const text = String( b.text ?? '' ).trim();
			if ( ! text ) {
				throw new HttpError( 400, 'Say what to build or change.' );
			}
			await startVariants( session, text, variantCount( b.count ), cleanRefs( b.refs ) );
			return json( res, 202, { ok: true } );
		}
		if ( 'GET' === method && 'variants' === action ) {
			return json( res, 200, { variants: await variantsView( session ) } );
		}
		if ( 'POST' === method && 'variants-keep' === action ) {
			const set = session.variants;
			const wanted = Number( ( await body( req ) ).n );
			const option = set?.options.find( ( o ) => o.n === wanted );
			if ( ! set || ! option || 'ok' !== option.status ) {
				throw new HttpError( 404, 'That variant is not there to keep.' );
			}
			if ( room( session.id ).abort ) {
				throw new HttpError( 409, 'The agent is still working.' );
			}
			const site = siteOf( session.siteId );
			if ( ! site ) {
				throw new HttpError( 404, 'That site is no longer saved.' );
			}
			// A Connect password works only on Connect's endpoint, so the copy goes through its abilities.
			const wrote = 'connect' === site.kind
				? await new ConnectSite( site, await passwordOf( site.id ) ).applyCopy( option.postId, session.postId )
				: await applyVariant( site, await passwordOf( site.id ), option.postId, session.postId );
			session.turns.push( { n: session.turns.length + 1, prompt: `${ set.prompt } (variant ${ option.n } of ${ set.options.length })`, at: new Date().toISOString(), ...wrote } );
			session.items.push( { kind: 'assistant', text: `Variant ${ option.n } is on the page now. The others are gone; undo is in the turns menu.` } );
			push( session.id, { t: 'item', index: session.items.length - 1, item: session.items[ session.items.length - 1 ] } );
			dropVariants( session );
			push( session.id, { t: 'turns', turns: session.turns } );
			push( session.id, { t: 'reload' } );
			return json( res, 200, { ok: true } );
		}
		if ( 'POST' === method && 'variants-discard' === action ) {
			if ( room( session.id ).abort ) {
				throw new HttpError( 409, 'Stop the agent first.' );
			}
			dropVariants( session );
			return json( res, 200, { ok: true } );
		}
		if ( 'POST' === method && 'subtask' === action ) {
			// The author starts a sub-task the agent offered: its chat opens and gets the task as its first message.
			const index = Number( ( await body( req ) ).index );
			const item = session.items[ index ];
			if ( ! item || 'subtask' !== item.kind ) {
				throw new HttpError( 400, 'That is not a sub-task offer.' );
			}
			const had = item.sessionId ? sessions.get( item.sessionId ) : null;
			if ( had ) {
				return json( res, 200, { session: had } );
			}
			const child = await createSession( { siteId: session.siteId, ...item.target, parentId: session.id } );
			item.sessionId = child.id;
			sessions.save( session );
			push( session.id, { t: 'item', index, item } );
			await startTurn( child, item.task, [] );
			return json( res, 200, { session: child } );
		}
		if ( 'POST' === method && 'stop' === action ) {
			room( session.id ).abort?.abort();
			return json( res, 200, { ok: true } );
		}
		if ( 'POST' === method && 'undo' === action ) {
			if ( room( session.id ).abort ) {
				throw new HttpError( 409, 'Stop the agent before undoing.' );
			}
			const n = Number( ( await body( req ) ).turn );
			const turn = session.turns.find( ( t ) => t.n === n );
			if ( ! turn || ! turn.revisionId ) {
				throw new HttpError( 400, 'That turn has no saved version to go back to.' );
			}
			// A draft copy is a page: its turns' revisions are the page's.
			await ( await wpFor( session.siteId ) ).wp.restore( onDraft( session ) ? 'pages' : session.restBase, onDraft( session ) ? session.postId : session.restId ?? session.postId, turn.revisionId );
			for ( const t of session.turns ) {
				t.undone = t.undone || t.n >= n;
			}
			sessions.save( session );
			push( session.id, { t: 'turns', turns: session.turns } );
			push( session.id, { t: 'reload' } );
			return json( res, 200, { ok: true } );
		}
		if ( 'POST' === method && 'send' === action ) {
			if ( room( session.id ).abort ) {
				throw new HttpError( 409, 'Wait for the agent to finish, or stop it, before sending.' );
			}
			if ( siteWide( session ) ) {
				throw new HttpError( 400, 'Only pages can be sent to another site.' );
			}
			const b = await body( req );
			const from = siteOf( session.siteId );
			const to = siteOf( String( b.siteId ?? '' ) );
			if ( ! from || ! to ) {
				throw new HttpError( 400, 'Pick a site to send to.' );
			}
			if ( to.id === from.id ) {
				throw new HttpError( 400, 'That is the site this page is already on.' );
			}
			if ( ! buildsBlicks( to ) || ! buildsBlicks( from, session ) ) {
				throw new HttpError( 400, 'Pages built with Blicks blocks can only be sent to a site with Blicks. Blicks Connect sites use WordPress\'s own blocks.' );
			}
			const title = String( b.title ?? '' ).trim() || session.title;
			let sent;
			try {
				sent = await sendPage( { from, fromPassword: await passwordOf( from.id ), postId: session.postId, to, toPassword: await passwordOf( to.id ), title } );
			} catch ( e ) {
				throw new HttpError( 502, ( e as Error ).message );
			}
			// The copy gets its own session, so the next prompt carries on from it on that site.
			const next = sessions.create( { siteId: to.id, postId: sent.postId, restBase: 'pages', title } );
			return json( res, 200, { session: next, blockCount: sent.blockCount, localLinks: sent.localLinks } );
		}
		if ( 'POST' === method && 'publish' === action ) {
			if ( isTheme( session ) ) {
				throw new HttpError( 400, 'The theme is published from Review, as one draft.' );
			}
			if ( onDraft( session ) && session.restId ) {
				const { wp } = await wpFor( session.siteId );
				const force = true === ( await body( req ) ).force;
				const kind = 'templates' === session.restBase ? 'template' : 'header or footer';
				if ( ! force && session.base && hashOf( await wp.partContent( session.restBase, session.restId ) ) !== session.base ) {
					throw new HttpError( 409, `The live ${ kind } was changed after this draft was made, in the Site Editor or another chat. Publishing replaces those changes with this draft.`, 'changed' );
				}
				const link = await wp.publishPart( session.restBase, session.restId, session.slug ?? '', session.postId );
				session.base = hashOf( await wp.partContent( session.restBase, session.restId ) );
				sessions.save( session );
				return json( res, 200, { link } );
			}
			if ( siteWide( session ) ) {
				throw new HttpError( 400, 'A header, footer or template is live already: there is nothing to publish.' );
			}
			return json( res, 200, { link: await ( await wpFor( session.siteId ) ).wp.publish( session.restBase, session.postId ) } );
		}
	}
	throw new HttpError( 404, 'Not found.' );
}

/** The site sending the browser back after the author approved the app: check the token, then save the site. */
async function approved( params: URLSearchParams ): Promise<string> {
	const got = await approvals.finish( params );
	if ( ! got ) {
		const now = approvals.status( params.get( 'state' ) ?? '' );
		return 'error' === now.status ? `Not connected: ${ now.error }` : 'This link is not waiting for an approval. Start again from Blicks Design.';
	}
	try {
		const index = await discover( got.url );
		const account = await apiFor( { url: got.url, username: '', kind: 'connect' }, got.credential ).check();
		const input = { name: got.name, url: got.url, username: account.user, kind: 'connect' as const, ...( index.blicks ? { blicks: true } : {} ) };
		// The same address again signs the saved site in anew, so its chats keep their site.
		const same = sites.list().find( ( s ) => s.url === got.url );
		const site = same ? sites.replace( same.id, input, got.credential ) : sites.add( input, got.credential );
		blicksSeen.delete( site.id );
		approvals.settle( got.state, { status: 'done', siteId: site.id } );
		return `Connected to ${ site.name } as ${ account.user }.`;
	} catch ( e ) {
		approvals.settle( got.state, { status: 'error', error: ( e as Error ).message } );
		return `Not connected: ${ ( e as Error ).message }`;
	}
}

const server = createServer( ( req, res ) => {
	const url = new URL( req.url ?? '/', `http://127.0.0.1:${ PORT }` );
	// A request for any other host name is a DNS-rebinding attempt or a mistake; refuse both.
	if ( ! HOSTS.has( String( req.headers.host ) ) ) {
		res.writeHead( 403 ).end();
		return;
	}
	const door = /^\/mcp\/([0-9a-f]{48})$/.exec( url.pathname );
	if ( door ) {
		// A coding CLI the app started, calling the tools of the turn it was started for.
		( 'POST' === req.method ? body( req ) : Promise.resolve( {} ) )
			.then( ( sent ) => gateway( door[ 1 ], req.method ?? 'GET', sent ) )
			.then( ( out ) => {
				if ( ! out ) {
					res.writeHead( 404 ).end();
				} else if ( undefined === out.body ) {
					res.writeHead( out.status ).end();
				} else {
					json( res, out.status, out.body );
				}
			} )
			.catch( () => res.headersSent || res.writeHead( 400 ).end() );
		return;
	}
	if ( url.pathname.startsWith( '/api/' ) ) {
		if ( ! authorised( req, url ) ) {
			return json( res, 401, { error: 'Reload the page.' } );
		}
		api( req, res, url ).catch( ( e: Error & { status?: number } ) => {
			if ( ! res.headersSent ) {
				json( res, e instanceof HttpError ? e.status : 502, { error: e.message, ...( e instanceof HttpError && e.code ? { code: e.code } : {} ) } );
			}
		} );
		return;
	}
	if ( '/oauth/done' === url.pathname ) {
		void approved( url.searchParams ).then( ( message ) => {
			// Straight on to an address without the code in it.
			res.writeHead( 303, { location: `/oauth/closed?m=${ encodeURIComponent( message ) }`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } ).end();
		} );
		return;
	}
	if ( '/oauth/closed' === url.pathname ) {
		const message = ( url.searchParams.get( 'm' ) ?? '' ).replace( /[<>&"]/g, '' ).slice( 0, 240 );
		res.writeHead( 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } );
		res.end( `<!doctype html><meta charset="utf-8"><title>Blicks Design</title><body style="font:15px system-ui;padding:48px;max-width:32em;color-scheme:light dark"><h1 style="font-size:18px">Blicks Design</h1><p>${ message }</p><p>Go back to Blicks Design. You can close this tab.</p>` );
		return;
	}
	if ( '/' === url.pathname ) {
		const html = readFileSync( join( HERE, 'ui', 'index.html' ), 'utf8' ).replace( '%BD_TOKEN%', TOKEN );
		res.writeHead( 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } );
		res.end( html );
		return;
	}
	const asset = /^\/(app\.(?:js|css)(?:\.map)?)$/.exec( url.pathname );
	if ( asset ) {
		try {
			const ext = asset[ 1 ].slice( asset[ 1 ].lastIndexOf( '.' ) );
			res.writeHead( 200, { 'content-type': MIME[ ext ] ?? 'text/plain', 'cache-control': 'no-store' } );
			res.end( readFileSync( join( HERE, 'ui', asset[ 1 ] ) ) );
			return;
		} catch {
			// Falls through to 404.
		}
	}
	res.writeHead( 404 ).end();
} );

if ( ! relaunchWithTrust() ) {
	trustSystemCas();
	sandboxes.onReady = ( box ) => void catalogFor( box.site(), box.password() );
	sandboxes.main.start();
	for ( const signal of [ 'SIGINT', 'SIGTERM' ] as const ) {
		process.on( signal, () => {
			sandboxes.stopAll();
			process.exit( 0 );
		} );
	}
	process.on( 'exit', () => {
		coolDown();
		sandboxes.stopAll();
		void closeBrowser();
	} );
	server.listen( PORT, '127.0.0.1', () => {
		console.log( `Blicks Design → http://127.0.0.1:${ PORT } (Node ${ process.version }, extra CAs: ${ process.env.NODE_EXTRA_CA_CERTS ?? 'none' })` );
	} );
}
