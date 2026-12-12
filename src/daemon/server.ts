import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { SettingsStore, standing } from './settings';
import { checkKey, Credits, imageKeys } from './images';
import type { KeyedProvider } from '../shared/types';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AgentEvent, ChatItem, PushEvent, Session } from '../shared/types';
import { SessionStore } from './sessions';
import { SiteStore } from './sites';
import { NoDrafts, onOrigin, Wp, type SiteApi } from './wp';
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
import { Sandbox, SANDBOX_ID } from './sandbox';
import { blicksMcp, catalogFor, catalogStale, Mcp } from './catalog';
import { RULE_FILES, ruleSets, type RuleSet } from './rules';
import { keepSnapshot, listTripTemplates, readSnapshot, writeTemplate } from './trip-template';
import { outline } from './markup';
import { Approvals, authHeader, fresh } from './oauth';
import { checkPage, closeBrowser } from './check';
import { viewPage } from './view';
import { applyVariant, variantCount, variantPrompt, variantsSummary } from './variants';
import { cleanRefs, refsNote } from './refs';
import { FRESH_OVER, handover, recap } from './recap';
import { readTexts, rephrase, saveEdits, tidy } from './quick';
import { buildsBlicks, layoutArgs, onDraft, siteWide, tripTemplate, type SubTarget, type TripTemplates, type TextEdit, type PageRef, type PreviewInfo, type Site, type VariantOption, type VariantSet } from '../shared/types';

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
const sandbox = new Sandbox();
// 127.0.0.1, never localhost: WordPress accepts a plain-http return address only on the loopback IP.

/** A site by id: the built-in sandbox, or one the author saved. */
function siteOf( id: string ): Site | null {
	return SANDBOX_ID === id ? sandbox.site() : sites.get( id );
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
		saved = SANDBOX_ID === id ? sandbox.password() : sites.password( id );
	} catch ( e ) {
		throw new HttpError( 503, SANDBOX_ID === id ? ( e as Error ).message : 'That site\'s sign-in is missing from the Keychain. Remove the site and add it again.' );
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
 * and the design-to-blocks mapping; Kits' trip-page guide on a site that has Blicks Kits. All ship
 * with the app, in `agent/`.
 */
const rulesRead = new Map<string, { stamp: string; text: string }>();

function rules( kind: RuleSet = 'blicks' ): string {
	const files = RULE_FILES[ kind ].map( ( name ) => join( HERE, '..', 'agent', name ) );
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
	if ( tripTemplate( session ) ) {
		return templatePreview( session );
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

/** The template's MCP client, on the session's site. */
async function templateMcp( session: Session ): Promise<Mcp> {
	const site = siteOf( session.siteId );
	if ( ! site ) {
		throw new HttpError( 404, 'That site is no longer saved.' );
	}
	const mcp = blicksMcp( site, await passwordOf( site.id ) );
	await mcp.open();
	return mcp;
}

/** A trip template drawn with its preview trip: the link Blicks gives with `previewWith` (Kits can make it force this template). */
async function templatePreview( session: Session ): Promise<PreviewInfo> {
	const read = await ( await templateMcp( session ) ).call( 'blicks-get-post-layout', layoutArgs( session ) );
	const site = siteOf( session.siteId );
	const url = site ? onOrigin( String( read?.preview?.url ?? '' ), site.url ) : null;
	return { previewUrl: url, editUrl: `${ site?.url ?? '' }/wp-admin/${ Wp.siteEditor( 'templates', session.restId ?? '' ) }`, draftUrl: url ?? '' };
}

/** Whether the account can edit templates (`edit_theme_options`). Null when that cannot be asked: a Connect password works only on Connect. */
async function canEditTemplates( site: Site, password: string ): Promise<boolean | null> {
	if ( 'connect' === site.kind ) {
		return null;
	}
	const res = await fetch( `${ site.url }/wp-json/wp/v2/users/me?context=edit&_fields=capabilities`, { headers: { authorization: authHeader( site.username, password ) } } );
	const me = res.ok ? await res.json() : null;
	return me?.capabilities ? true === me.capabilities.edit_theme_options : null;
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
function apply( session: Session, prompt: string, state: { wrote: boolean; context?: number; before?: unknown[] }, event: AgentEvent ): void {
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
		case 'tool_progress': {
			const index = session.items.findIndex( ( i ) => 'tool' === i.kind && i.id === event.id );
			const item = session.items[ index ];
			if ( item && 'tool' === item.kind && 'run' === item.status ) {
				item.summary = event.summary;
				push( session.id, { t: 'item', index, item } );
			}
			break;
		}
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
					const n = session.turns.length + 1;
					// A trip template's undo writes back what it held before the turn, read as the turn began.
					const snapshot = tripTemplate( session ) && !! state.before;
					if ( snapshot ) {
						keepSnapshot( sessions.workDir( session.id ), n, state.before! );
					}
					session.turns.push( { n, prompt, at: new Date().toISOString(), ...event.wrote, ...( snapshot ? { snapshot } : {} ) } );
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

/** The rules, and the site's catalog when there is one; how to build trip pages when it has Blicks Kits; trip templates in that mode. */
const rulesFor = ( site: Site, catalog: string | null | undefined, session?: Session ) => {
	const [ first, ...more ] = ruleSets( site, catalog, session );
	return [
		rules( first ),
		'connect' === site.kind && 'blicks' === first ? THROUGH_CONNECT : '',
		...more.map( ( kind ) => rules( kind ) ),
		catalog ?? '',
	].filter( Boolean ).join( '\n\n---\n\n' );
};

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

/** A new session on a page (new or existing), or on a draft of a header, footer or template. */
async function createSession( input: { siteId: string; restBase: string; restId?: string; postId?: number; title?: string; parentId?: string; previewWith?: number } ): Promise<Session> {
	const { siteId, restBase } = input;
	const { wp, password } = await wpFor( siteId );
	if ( 'templates' === restBase && input.previewWith ) {
		// Trip template mode: no draft copy. Read once, which also checks the site opens it to this account.
		const at = { restBase, restId: String( input.restId ?? '' ), previewWith: Number( input.previewWith ), postId: 0 };
		if ( ! /^[\w.-]+\/\/[\w.-]+$/.test( at.restId ) || ! ( at.previewWith > 0 ) ) {
			throw new HttpError( 400, 'Pick a trip template and a trip to preview it with.' );
		}
		const mcp = blicksMcp( siteOf( siteId )!, password );
		let read;
		try {
			await mcp.open();
			read = await mcp.call( 'blicks-get-post-layout', layoutArgs( at ) );
		} catch ( e ) {
			throw new HttpError( 400, `The template could not be opened: ${ ( e as Error ).message }` );
		}
		if ( read?.error ) {
			throw new HttpError( 400, String( read.error ) );
		}
		return sessions.create( { siteId, ...at, slug: String( read?.slug ?? '' ), title: String( read?.title ?? input.title ?? at.restId ) } );
	}
	const parent = input.parentId ? sessions.get( input.parentId ) : null;
	if ( input.parentId && ( ! parent || parent.siteId !== siteId ) ) {
		throw new HttpError( 400, 'A sub-task works on the same site as the chat it comes from.' );
	}
	const family = parent ? { parentId: parent.id, brief: handover( parent ) } : {};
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
			json = await mcp.call( 'blicks-get-post-layout', layoutArgs( session ) );
			reads = `\`blicks-get-post-layout\` with \`${ JSON.stringify( layoutArgs( session ) ) }\``;
		}
		const body = JSON.stringify( json );
		if ( body.length > LAYOUT_MAX ) {
			// Too big for the message; a trip template still keeps it, for undo.
			return tripTemplate( session ) && Array.isArray( json?.blocks ) ? { text: '', blocks: json.blocks } : null;
		}
		return {
			text: [
				'## The page as it is saved now',
				`The app read this from the site a moment before this message: it is what ${ reads } would return for ${ tripTemplate( session ) ? `template ${ session.restId }` : `post ${ session.postId }` } right now. Start from it and do not read the page again this turn, except after a write of your own or when a write is refused because the page changed.`,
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

async function startTurn( session: Session, text: string, files: { name: string; data: string }[], refs: PageRef[] = [] ): Promise<void> {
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
	// A trip template has no post of its own to lock until its first write, and the Site Editor keeps no lock.
	const lock = session.postId ? holdLock( apiFor( site, password ), session.postId ) : { first: Promise.resolve( null ), release: async () => {} };
	void lock.first.then( ( state ) => {
		const text = editorNotice( state );
		if ( text ) {
			push( session.id, { t: 'notice', text } );
		}
	} );
	const state: { wrote: boolean; context?: number; before?: unknown[] } = { wrote: false };
	const began = Date.now();
	// Usually instant: fetched once per launch (and warmed for the sandbox as soon as it is up).
	let checks = 0;
	const check = async () => {
		const wp = apiFor( site, password );
		// The Site Editor is not opened for a header, footer or template: only the front end is looked at.
		const [ preview, login ] = await Promise.all( [
			previewOf( wp, session ),
			siteWide( session ) ? null : wp.editorLink( session.postId ),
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
	void Promise.all( [ catalogFor( site, password, buildsBlicks( site, session ) ), layoutNow( site, password, session ) ] ).then( ( [ catalog, layout ] ) => {
		// Kept for a trip template's undo: it has no revision from before its first write.
		state.before = layout?.blocks;
		return turnWith( {
		session, site, password, prompt: layout?.text ? `${ prompt }\n\n${ layout.text }` : prompt, layout: layout?.text ? layout.blocks : undefined, check, view, offer, rules: rulesFor( site, catalog, session ), workDir, abort,
		onEvent: ( event ) => apply( session, text, state, event ),
		}, true );
	} ).finally( () => {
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

async function api( req: IncomingMessage, res: ServerResponse, url: URL ): Promise<void> {
	const path = url.pathname.replace( /^\/api/, '' );
	const method = req.method ?? 'GET';
	let m: RegExpMatchArray | null;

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
		return json( res, 200, { sites: [ sandbox.site(), ...sites.list() ], sessions: sessions.list().map( ( s ) => ( { ...s, running: null !== ( live.get( s.id )?.abort ?? null ) } ) ), sandbox: sandbox.state(), images: imageKeys.state(), cli: specOf( settings.get().provider ).name } );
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
	if ( 'GET' === method && ( m = path.match( /^\/sites\/([\w-]+)\/trip-templates$/ ) ) ) {
		const site = siteOf( m[ 1 ] );
		if ( ! site ) {
			throw new HttpError( 404, 'That site is no longer saved.' );
		}
		const password = await passwordOf( site.id );
		const mcp = blicksMcp( site, password );
		let found: TripTemplates;
		try {
			await mcp.open();
			found = await listTripTemplates( mcp, () => canEditTemplates( site, password ) );
		} catch ( e ) {
			found = { templates: [], trips: [], error: `The site could not be asked: ${ ( e as Error ).message }` };
		}
		return json( res, 200, found );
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
			previewWith: b.previewWith ? Number( b.previewWith ) : undefined,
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
		if ( 'GET' === method && 'editor' === action ) {
			// The sandbox has no password to type, so its editor link signs in on the way. A real
			// site's does not: that would sign the author's own browser in over whoever is there.
			const { wp } = await wpFor( session.siteId );
			// A draft copy opens as the page it is kept in; a live header, footer or template in the Site Editor.
			const wide = siteWide( session ) && session.restId && ! onDraft( session );
			const login = SANDBOX_ID === session.siteId ? await wp.loginUrl( wide ? Wp.siteEditor( session.restBase, session.restId ?? '' ) : `post.php?post=${ session.postId }&action=edit` ) : null;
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
			await startTurn( session, text, Array.isArray( b.attachments ) ? b.attachments : [], cleanRefs( b.refs ) );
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
			if ( ! text || 0 === refs.length || ! site || ! buildsBlicks( site, session ) || tripTemplate( session ) || entry.abort || session.variants ) {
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
			if ( site && ( ! buildsBlicks( site, session ) || tripTemplate( session ) ) ) {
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
			const before = turn?.snapshot ? readSnapshot( sessions.workDir( session.id ), n ) : null;
			if ( ! turn || ( ! turn.revisionId && ! before ) ) {
				throw new HttpError( 400, 'That turn has no saved version to go back to.' );
			}
			if ( before ) {
				const wrote = await writeTemplate( await templateMcp( session ), session, before );
				if ( wrote?.errors || wrote?.error ) {
					throw new HttpError( 400, `The template could not be put back: ${ JSON.stringify( wrote.errors ?? wrote.error ).slice( 0, 300 ) }` );
				}
			} else {
				// A draft copy is a page: its turns' revisions are the page's.
				await ( await wpFor( session.siteId ) ).wp.restore( onDraft( session ) ? 'pages' : session.restBase, onDraft( session ) ? session.postId : session.restId ?? session.postId, turn.revisionId );
			}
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
	sandbox.onReady = () => void catalogFor( sandbox.site(), sandbox.password() );
	sandbox.start();
	for ( const signal of [ 'SIGINT', 'SIGTERM' ] as const ) {
		process.on( signal, () => {
			sandbox.stop();
			process.exit( 0 );
		} );
	}
	process.on( 'exit', () => {
		coolDown();
		sandbox.stop();
		void closeBrowser();
	} );
	server.listen( PORT, '127.0.0.1', () => {
		console.log( `Blicks Design → http://127.0.0.1:${ PORT } (Node ${ process.version }, extra CAs: ${ process.env.NODE_EXTRA_CA_CERTS ?? 'none' })` );
	} );
}
