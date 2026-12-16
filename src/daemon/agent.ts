import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { Credits, creditLine, imageKeys, photoById, PROVIDERS, searchPhotos, sideload, thumbnail, type Photo } from './images';
import { apiFor } from './site-api';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { resolve, sep } from 'node:path';
import { buildsBlicks, isTheme, onDraft, siteWide, writesLive, type SubTarget, type AgentEvent, type Session, type Site } from '../shared/types';
import { dig, EventMapper, readResult } from './events';
import { authHeader } from './oauth';
import type { CheckResult } from './check';
import type { ViewResult } from './view';
import { patchPost, wordingOnly, type Op } from './patch';
import { connectEndpoint } from './connect-site';
import { Mcp } from './catalog';
import { applyOps, count, outline, parse, type MarkupOp } from './markup';

const FILE_TOOLS = new Set( [ 'Read', 'Write', 'Edit', 'Glob', 'Grep' ] );

/** Abilities the agent never gets: creating pages and publishing stay with the app's own buttons. */
const WITHHELD = [ 'mcp__blicks__blicks-set-post-status', 'mcp__blicks__blicks-create-page' ];

/**
 * Blicks Connect abilities the agent never gets. Making pages, publishing and undo are the app's
 * buttons; editor links are the app's own check; global styles are the site's design system.
 */
const CONNECT_WITHHELD = [ 'content-set-status', 'content-create-draft', 'content-restore-revision', 'preview-editor-link', 'design-update-global-styles', 'design-system-publish', 'design-theme-sync', 'blicks-set-post-status', 'blicks-create-page' ].map( ( n ) => `mcp__site__blicks-connect-${ n }` );

/** Connect abilities that work on the theme as a whole: a theme chat's, never a page's. */
const THEME_ONLY = [ 'design-system-draft', 'design-kits', 'design-create-template' ];

/** What a theme chat may not do: everything it changes goes into the draft theme, menus aside. */
const THEME_REFUSED: Record<string, string> = {
	'content-update': 'A theme chat changes no page. Offer a sub-task for a page.',
	'blicks-update-post-layout': 'A theme chat changes no page. Offer a sub-task for a page.',
	'design-update-part': 'A theme chat does not write live templates or parts. For a template you made, call design-create-template again with the same slug; for one the site already has, offer a sub-task with its id.',
	'site-styles-set': 'Colours and fonts go into the draft theme: use design-system-draft.',
	'site-identity-set': 'The site name and front page are the author\'s to change.',
	'variant-keep': 'A theme chat keeps no page variants.',
};

/**
 * The post a session may write to: a page by id, or a header, footer or template by its theme id.
 * `theme`: the session works on the site's theme as a whole, through the draft theme.
 */
/** `liveMenus`: the author confirmed, from the Menus tab, a menu change for this turn. */
export type Target = { postId: number; restId?: string; theme?: boolean; liveMenus?: boolean };

/**
 * Whether a Blicks Connect call may run. Unlike Blicks' tools, Connect's reach the whole site the
 * connection covers, so the app holds the agent to the session's own post here, whatever the
 * rules say.
 */
function decideConnect( tool: string, input: Record<string, unknown>, target?: Target ): { allow: boolean; why?: string } {
	if ( CONNECT_WITHHELD.includes( tool ) ) {
		return { allow: false, why: 'Making pages, publishing, undo and the site\'s global styles are done by the author, not by the agent.' };
	}
	const name = tool.replace( 'mcp__site__blicks-connect-', '' );
	if ( 'pattern-save' === name && input.id ) {
		return { allow: false, why: 'A synced pattern change is live on every page that uses it: only new patterns are made here. The author changes an existing one in the Site Editor.' };
	}
	if ( target?.theme ) {
		// Menus have no draft: a change is live at once, so only in a turn the author confirmed it.
		if ( 'menus-update' === name && ! target.liveMenus ) {
			return { allow: false, why: 'Menus have no draft: a change is live on the site at once. Do not change it. Say in one line what you would change, and that the author can confirm it with Change on that menu in the Menus tab.' };
		}
		return THEME_REFUSED[ name ] ? { allow: false, why: THEME_REFUSED[ name ] } : { allow: true };
	}
	if ( THEME_ONLY.includes( name ) ) {
		return { allow: false, why: 'That changes the whole site\'s theme: the author does it in the theme chat (Theme, in the top bar). Offer it as a suggestion instead.' };
	}
	if ( 'content-update' === name && ( target?.restId || Number( input.id ) !== target?.postId ) ) {
		return { allow: false, why: `Write only to the session's post${ target?.restId ? ', which is a template part or template: use design-update-part' : ` (id ${ target?.postId })` }.` };
	}
	// Blicks' own layout write, offered by Connect when Blicks is active: the session's page only.
	if ( 'blicks-update-post-layout' === name && ( target?.restId || Number( input.id ) !== target?.postId ) ) {
		return { allow: false, why: target?.restId ? 'This session is a template part or template: use design-update-part.' : `Write only to the session's post (id ${ target?.postId }).` };
	}
	if ( 'design-update-part' === name && ( ! target?.restId || String( input.id ) !== target.restId ) ) {
		return { allow: false, why: target?.restId ? `Write only to the session's ${ target.restId }.` : 'This session is a page: change it with content-update, not a template part.' };
	}
	return { allow: true };
}

/** Whether a tool call may run. File tools only inside the session's folder; the site's MCP tools; nothing else. */
export function decide( tool: string, input: Record<string, unknown>, workDir: string, target?: Target ): { allow: boolean; why?: string } {
	if ( WITHHELD.includes( tool ) ) {
		return { allow: false, why: 'Creating pages and publishing are done by the author in the app, not by the agent.' };
	}
	if ( tool.startsWith( 'mcp__site__' ) ) {
		return decideConnect( tool, input, target );
	}
	if ( 'mcp__app__check-page' === tool || 'mcp__app__view-page' === tool || 'mcp__app__edit-blocks' === tool || 'mcp__app__edit-markup' === tool || 'mcp__app__find-images' === tool || 'mcp__app__use-image' === tool || 'mcp__app__offer-subtask' === tool ) {
		return { allow: true };
	}
	if ( tool.startsWith( 'mcp__blicks__' ) ) {
		return { allow: true };
	}
	if ( FILE_TOOLS.has( tool ) ) {
		const given = input.file_path ?? input.path;
		if ( undefined === given ) {
			return { allow: true }; // Glob/Grep with no path search the working folder.
		}
		const target = resolve( workDir, String( given ) );
		return target === workDir || target.startsWith( workDir + sep )
			? { allow: true }
			: { allow: false, why: `Only files inside ${ workDir } are available.` };
	}
	return { allow: false, why: `${ tool } is not available in Blicks Design.` };
}

export type TurnInput = {
	session: Session;
	site: Site;
	password: string;
	prompt: string;
	rules: string;
	workDir: string;
	/** The page's blocks, read just before the turn and put in the prompt: `edit-blocks` starts from them. */
	layout?: unknown[];
	/** The model to ask the CLI for. None is the CLI's own default. */
	model?: string;
	abort: AbortController;
	/** Looks at the session's page as it is now. */
	check: () => Promise<CheckResult>;
	/** A picture of another page: one of the site's own, or a public one elsewhere. */
	view: ( url: string, phone: boolean ) => Promise<ViewResult>;
	/** Carry on from the session's conversation without adding to it: a variant's side branch. */
	fork?: boolean;
	/** Puts a card in the chat offering a sub-task on another post. Throws when the target is not one. */
	offer: ( input: { target: string; title?: string; task: string } ) => Promise<SubTarget>;
	/** The author confirmed a live menu change for this turn (theme chats only). */
	liveMenus?: boolean;
	onEvent: ( event: AgentEvent ) => void;
};

/** What stays the same for as long as a session's model process lives. */
export type Base = Pick<TurnInput, 'session' | 'site' | 'password' | 'rules' | 'workDir' | 'model'>;

/** What one turn brings with it: its eyes on the page, and what it has written so far. */
export type Hands = Pick<TurnInput, 'check' | 'view' | 'offer' | 'liveMenus'> & {
	wrote: { any: boolean; layout: boolean };
	/** The page's layout as the agent last read it this turn, until something writes to the page. */
	seen: { asked: Set<string>; blocks: unknown[] | null; at: number };
	/** Stock photos this turn: searches made, photos put on the site. */
	photos: { finds: number; used: number };
};

export const newHands = ( input: Pick<TurnInput, 'check' | 'view' | 'offer' | 'layout' | 'liveMenus'> ): Hands => ( {
	check: input.check, view: input.view, offer: input.offer, liveMenus: !! input.liveMenus, wrote: { any: false, layout: false },
	seen: { asked: new Set(), blocks: input.layout ?? null, at: input.layout ? Date.now() : 0 },
	photos: { finds: 0, used: 0 },
} );

/** Photos a session's searches turned up, by id, so choosing one needs no second lookup. */
const found = new Map<string, Map<string, { photo: Photo; query: string }>>();
const FINDS_PER_TURN = 12;
const PHOTOS_PER_TURN = 16;

/** A layout read longer ago than this is asked for again rather than trusted. */
const SEEN_MS = 120_000;

/**
 * Watches the turn's stream for the agent reading the session's page, and keeps what came back.
 * `edit-blocks` then starts from that instead of reading the same page again a second later.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function noteLayout( raw: any, turn: Hands, postId: number ): void {
	if ( raw.parent_tool_use_id || ! Array.isArray( raw.message?.content ) ) {
		return;
	}
	for ( const block of raw.message.content ) {
		if ( 'assistant' === raw.type && 'tool_use' === block.type && /^mcp__(blicks__|site__blicks-connect-)blicks-get-post-layout$/.test( String( block.name ) ) && Number( block.input?.id ) === postId ) {
			turn.seen.asked.add( block.id );
		} else if ( 'user' === raw.type && 'tool_result' === block.type && turn.seen.asked.delete( block.tool_use_id ) && ! block.is_error ) {
			const layout = dig( readResult( block.content ).json, 'blocks' );
			if ( layout && Array.isArray( layout.blocks ) ) {
				turn.seen.blocks = layout.blocks;
				turn.seen.at = Date.now();
			}
		}
	}
}

export function contextOf( { session, site, rules, workDir }: Base ): string {
	return [
		rules,
		'## This session',
		`- Site: ${ site.url }`,
		isTheme( session )
			? '- What you are working on: the site\'s theme as a whole, in the draft theme. Follow these rules; nothing reaches visitors until the author publishes, menus aside.'
			: onDraft( session )
			? `- What you are building: a draft of the site's "${ session.title }" ${ 'templates' === session.restBase ? 'template' : 'template part' } (slug \`${ session.slug ?? '' }\`), kept in draft page ID ${ session.postId }. It is a header, footer or template, not a page: once the author publishes it, it shows on every page that uses it. Until then nothing is live, and check-page shows a real page of the site with this draft in place. Read and write it as the page it is kept in (post ${ session.postId }), never the original. Follow "Headers, footers and templates". Write only to this post.`
			: siteWide( session )
			? `- What you are building: the site's "${ session.title }" ${ 'templates' === session.restBase ? 'template' : 'template part' } (slug \`${ session.slug ?? '' }\`), post ID ${ session.postId }. It is not a page: it shows on every page that uses it, and each write is live at once. Follow "Headers, footers and templates". Write only to this post.`
			: `- The page you are building: post ID ${ session.postId } ("${ session.title }"). Write only to this post.`,
		`- Working folder for spec files and attachments: ${ workDir }`,
	].join( '\n' );
}

const said = ( text: string, isError = false ) => ( { content: [ { type: 'text' as const, text } ], ...( isError ? { isError: true } : {} ) } );
const IDLE = 'No message from the author is being worked on.';

/**
 * The app's own tools, served in-process. They are made once per model process, which can outlive
 * a turn, so each call asks `hands()` for the turn it belongs to.
 */
export function appTools( base: Base, hands: () => Hands | null ) {
	const { session, site } = base;
	const tools = [
			tool(
				'check-page',
				'Look at the session\'s page as it is saved right now: screenshots at desktop and phone width, sideways overflow, broken images, script errors, and whether every block is valid in the block editor. Takes no input. Call it after a successful write.',
				{},
				async () => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					try {
						if ( turn.wrote.any && ! turn.wrote.layout ) {
							return said( 'Not looked at: this turn changed only wording, links or icons, which moves nothing on the page. The write was validated when it was saved. Tell the author it is done; do not call check-page again this turn.' );
						}
						const result = await turn.check();
						return {
							content: [
								{ type: 'text' as const, text: `${ result.summary }\n${ result.report }` },
								...result.images.flatMap( ( image ) => [
									{ type: 'text' as const, text: `Screenshot — ${ image.label }:` },
									{ type: 'image' as const, data: image.data, mimeType: 'image/jpeg' },
								] ),
							],
						};
					} catch ( e ) {
						return said( `The check could not run: ${ ( e as Error ).message }`, true );
					}
				}
			),
			tool(
				'view-page',
				'Look at a page other than the one you are building: a picture of it, nothing else. Give "url" as a path on this site ("/" for the home page, "/about/") to see how the rest of the site looks, or as a full https address to see a public page the author named as a reference. Set "phone" to true for a 390px-wide picture instead of 1280px. The page is opened signed out, so drafts do not show. Use check-page, not this, for the page you are building.',
				{ url: z.string().describe( 'A path on this site, or a full https address.' ), phone: z.boolean().optional().describe( 'A phone-width picture instead of a desktop one.' ) },
				async ( args ) => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					try {
						const result = await turn.view( args.url, true === args.phone );
						return {
							content: [
								{ type: 'text' as const, text: `${ result.summary }\n${ result.report }` },
								{ type: 'image' as const, data: result.image, mimeType: 'image/jpeg' },
							],
						};
					} catch ( e ) {
						return said( `The page could not be opened: ${ ( e as Error ).message }`, true );
					}
				}
			),
			tool(
				'find-images',
				'Search free stock photos for a picture the page needs. Returns up to "count" photos, each with an id, its size, who took it, and a small picture of it to look at. Search for what should be in the picture, concretely ("barista pouring latte art, warm light"), not for the page ("coffee shop website"). Set "orientation" to the shape of the slot. Nothing is added to the site until you call use-image with the id you chose.',
				{
					query: z.string().min( 2 ).max( 100 ).describe( 'What should be in the picture.' ),
					count: z.number().int().min( 1 ).max( 8 ).optional().describe( 'How many to return. 5 when left out.' ),
					orientation: z.enum( [ 'landscape', 'portrait', 'square' ] ).optional().describe( 'The shape of the slot it is for.' ),
				},
				async ( args ) => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					if ( ++turn.photos.finds > FINDS_PER_TURN ) {
						return said( `${ FINDS_PER_TURN } searches have been made this turn already; choose from those.`, true );
					}
					try {
						const { photos, problems } = await searchPhotos( imageKeys.all(), args.query, args.count ?? 5, args.orientation );
						if ( 0 === photos.length ) {
							return said( `No photos for "${ args.query }". Try plainer or fewer words.${ problems.length ? ` (${ problems.join( ' ' ) })` : '' }` );
						}
						const known = found.get( session.id ) ?? new Map<string, { photo: Photo; query: string }>();
						found.set( session.id, known );
						photos.forEach( ( p ) => known.set( p.id, { photo: p, query: args.query } ) );
						const thumbs = await Promise.all( photos.map( ( p ) => thumbnail( p ) ) );
						return {
							content: [
								{ type: 'text' as const, text: `${ photos.length } photo${ 1 === photos.length ? '' : 's' } for "${ args.query }"${ problems.length ? ` (${ problems.join( ' ' ) })` : '' }\n` },
								...photos.flatMap( ( p, i ) => [
									{ type: 'text' as const, text: `${ p.id } — ${ p.width }×${ p.height }, by ${ p.photographer } on ${ PROVIDERS[ p.provider ].name }${ p.about ? `. ${ p.about }` : '' }` },
									...( thumbs[ i ] ? [ { type: 'image' as const, data: thumbs[ i ]!.data, mimeType: thumbs[ i ]!.mime } ] : [] ),
								] ),
							],
						};
					} catch ( e ) {
						return said( `The search could not run: ${ ( e as Error ).message }`, true );
					}
				}
			),
			tool(
				'offer-subtask',
				'Offer the author a sub-task: a change to another post than this session\'s (the header, the footer, a template, another page, or a new page), done in a chat of its own with its own draft and Publish: nothing it does is live until the author publishes it, a header or footer included. You cannot write anywhere but this session\'s post, so use this whenever the author asks for such a change. The author sees a card and starts it; the sub-task is told what was decided here. Give "target": "new" for a new page, a page\'s post ID, or the id of a header, footer or template such as "twentytwentyfive//header" (from blicks-list-posts with postType wp_template_part or wp_template, or design-list-parts on Blicks Connect). Give "task": what to do there, in the author\'s words plus the style decisions that must carry over. Offer one card per post, then tell the author in one line.',
				{
					target: z.string().min( 1 ).describe( '"new", a page post ID, or a theme part id like "twentytwentyfive//header".' ),
					title: z.string().max( 120 ).optional().describe( 'For a new page: its title.' ),
					task: z.string().min( 10 ).max( 2000 ).describe( 'What the sub-task should do.' ),
				},
				async ( args ) => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					try {
						const target = await turn.offer( args );
						return said( `The author now sees a card to start a sub-task on ${ target.title }. Tell them so in one line. Do not make that change here.` );
					} catch ( e ) {
						return said( `No sub-task offered: ${ ( e as Error ).message }`, true );
					}
				}
			),
			tool(
				'use-image',
				'Put a photo from find-images into this site\'s media library and get its address there. Give the photo\'s "id" and "alt": one plain sentence saying what is in the picture, for someone who cannot see it. Returns the media id, the url to use in an image block, and the size. The credit is written to credits.json for the author. Use the returned url, never the stock service\'s own address.',
				{
					id: z.string().describe( 'A photo id from find-images, like "pexels:123".' ),
					alt: z.string().min( 3 ).max( 200 ).describe( 'What is in the picture, in one plain sentence.' ),
				},
				async ( args ) => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					if ( ++turn.photos.used > PHOTOS_PER_TURN ) {
						return said( `${ PHOTOS_PER_TURN } photos have been added this turn already. Build with those.`, true );
					}
					try {
						const was = found.get( session.id )?.get( args.id );
						const photo = was?.photo ?? await photoById( imageKeys.all(), args.id );
						const { credit, reused } = await sideload( {
							photo, alt: args.alt, query: was?.query ?? '', siteUrl: site.url,
							credits: new Credits( base.workDir ),
							upload: ( file ) => apiFor( site, base.password ).uploadImage( file ),
						} );
						return said( JSON.stringify( { added: true, reused, mediaId: credit.mediaId, url: credit.url, width: credit.width, height: credit.height, alt: credit.alt, credit: creditLine( credit ) } ) );
					} catch ( e ) {
						return said( `The photo could not be added: ${ ( e as Error ).message }`, true );
					}
				}
			),
			tool(
				'edit-blocks',
				'Change part of the session\'s page without writing the whole layout out again. Send only the changes; the app applies them to the page as it is saved now and writes it through blicks-update-post-layout, so the result reads the same (written, revisionId, blockCount, or errors) and nothing is saved if any edit or the validation fails. Each edit names a block by its uniqueId from blicks-get-post-layout. Ops: "set" {id, attributes?, blicks?} changes only the keys you give (an attribute or a whole style control; null removes it); "replace" {id, block} swaps one block for a new one, children included; "remove" {id}; "insert" {ref?, where, blocks} adds new blocks "before" or "after" the block ref, or at the "start" or "end" inside ref (the page itself when ref is left out); "move" {id, ref?, where} the same way. Edits apply in order. Use this for a change to an existing page; use blicks-update-post-layout for a new page or when most of it changes.',
				{
					edits: z.array( z.object( {
						op: z.enum( [ 'set', 'replace', 'remove', 'insert', 'move' ] ),
						id: z.string().optional().describe( 'uniqueId of the block to set, replace, remove or move.' ),
						attributes: z.record( z.string(), z.any() ).optional().describe( 'set: attributes to change. null removes one.' ),
						blicks: z.record( z.string(), z.any() ).optional().describe( 'set: style controls to change, each given whole as { slot: { breakpoint: value } }. null removes one.' ),
						block: z.record( z.string(), z.any() ).optional().describe( 'replace: the new block.' ),
						blocks: z.array( z.record( z.string(), z.any() ) ).optional().describe( 'insert: the new blocks, without uniqueId.' ),
						ref: z.string().optional().describe( 'insert/move: uniqueId of the block to place beside or inside.' ),
						where: z.enum( [ 'before', 'after', 'start', 'end' ] ).optional().describe( 'insert/move: before or after ref, or at the start or end inside it.' ),
					} ) ).min( 1 ).max( 60 ),
				},
				async ( args ) => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					try {
						const ops = args.edits.map( ( e ) => ( { ...e, id: e.id ?? '', where: e.where ?? 'end' } ) ) as unknown as Op[];
						const known = turn.seen.blocks && Date.now() - turn.seen.at < SEEN_MS ? turn.seen.blocks : undefined;
						// Whatever happens next, the page may no longer be what was read.
						turn.seen.blocks = null;
						console.log( `[turn ${ session.id.slice( 0, 8 ) }] edit-blocks: ${ known ? 'starts from the layout just read' : 'reads the page first' }` );
						const result = await patchPost( site, base.password, session.postId, ops, known );
						if ( true === result?.written ) {
							turn.wrote.any = true;
							turn.wrote.layout ||= ! wordingOnly( ops );
						}
						return { content: [ { type: 'text' as const, text: JSON.stringify( result ) } ], isError: true !== result?.written && ! result?.errors && Boolean( result?.error ) };
					} catch ( e ) {
						return said( `The edit could not be made: ${ ( e as Error ).message }`, true );
					}
				}
			),
			tool(
				'edit-markup',
				'Change part of the session\'s post without writing the whole page out again. Send only the changes; the app applies them to the post as it is saved now and writes the result through content-update (design-update-part for a live header, footer or template), so the site validates it the same way and nothing is saved if any edit or the validation fails. Every block is named by its path, as in the outline: 0.2.1 is the first top-level block, its third inner block, that one\'s second. All paths count from the post as it was before this call, so number every edit from one reading. Ops: "text" {find, replace, path?} swaps a piece of text that occurs exactly once in that block (the whole post when path is left out): the quickest way to change wording, a link, a class or an attribute value; "replace" {path, markup} swaps one block, inner blocks included, for new markup; "remove" {path}; "insert" {path?, where, markup} adds blocks "before" or "after" the block at path, or at the "start" or "end" among its inner blocks (the post itself when path is left out); "move" {path, ref?, where} the same way. Markup is whole blocks only, written as in the block examples. The answer gives the new outline.',
				{
					edits: z.array( z.object( {
						op: z.enum( [ 'text', 'replace', 'remove', 'insert', 'move' ] ),
						path: z.string().optional().describe( 'The block to change, as 0.2.1. text/insert: leave out for the whole post.' ),
						find: z.string().optional().describe( 'text: the exact text to swap, found once.' ),
						replace: z.string().optional().describe( 'text: what goes in its place.' ),
						markup: z.string().optional().describe( 'replace/insert: one or more whole blocks of markup.' ),
						ref: z.string().optional().describe( 'move: the block to place beside or inside; leave out for the post itself.' ),
						where: z.enum( [ 'before', 'after', 'start', 'end' ] ).optional().describe( 'insert/move: before or after that block, or at the start or end inside it.' ),
					} ) ).min( 1 ).max( 60 ),
				},
				async ( args ) => {
					const turn = hands();
					if ( ! turn ) {
						return said( IDLE, true );
					}
					const live = siteWide( session ) && ! onDraft( session );
					const kind = 'templates' === session.restBase ? 'template' : 'template-part';
					try {
						const ops = args.edits.map( ( e ) => ( { ...e, where: e.where ?? 'end', find: e.find ?? '', replace: e.replace ?? '', markup: e.markup ?? '' } ) ) as MarkupOp[];
						const mcp = new Mcp( connectEndpoint( site.url ), authHeader( site.username, base.password ) );
						await mcp.open();
						const now = live
							? await mcp.call( 'blicks-connect-design-get-part', { id: session.restId, kind } )
							: await mcp.call( 'blicks-connect-content-get', { id: session.postId } );
						const content = applyOps( String( now?.content ?? '' ), ops );
						const result = live
							? await mcp.call( 'blicks-connect-design-update-part', { id: session.restId, kind, content } )
							: await mcp.call( 'blicks-connect-content-update', { id: session.postId, content } );
						turn.wrote.any = true;
						// Only wording swapped: nothing on the page moves, so there is nothing to look at.
						turn.wrote.layout ||= ! ops.every( ( o ) => 'text' === o.op && ! /[<>{}]|wp:/.test( o.find + o.replace ) );
						console.log( `[turn ${ session.id.slice( 0, 8 ) }] edit-markup: ${ ops.length } edit${ 1 === ops.length ? '' : 's' }, ${ content.length } characters written` );
						return said( JSON.stringify( { written: true, revisionId: Number( result?.revisionId ) || 0, blockCount: Number( result?.blocks ) || count( parse( content ) ), outline: outline( content ) } ) );
					} catch ( e ) {
						return said( `Nothing was saved. ${ ( e as Error ).message }`, true );
					}
				}
			),
	];
	// edit-blocks works on Blicks layouts, edit-markup on core block markup (a Connect site's, or
	// its header, footer or template when Blicks builds its pages).
	return tools.filter( ( t ) => ( buildsBlicks( site, session ) ? 'edit-markup' : 'edit-blocks' ) !== t.name );
}

function appServer( base: Base, hands: () => Hands | null ) {
	return createSdkMcpServer( { name: 'app', tools: appTools( base, hands ) } );
}

/** The names a site's tools carry inside the app, whichever CLI is calling them. */
export const sitePrefix = ( site: Site ) => 'connect' === site.kind ? 'mcp__site__' : 'mcp__blicks__';

/** Site tools the agent is never shown. */
export const withheld = ( site: Site ) => 'connect' === site.kind ? CONNECT_WITHHELD : WITHHELD;

/**
 * Whether a tool call may run, for the turn it belongs to. Also notes a whole-page write, so the
 * check that follows knows there is a layout to look at.
 */
export function permit( base: Base, turn: Hands | null, name: string, toolInput: Record<string, unknown> ): { allow: boolean; why?: string } {
	const verdict = decide( name, toolInput, base.workDir, { postId: base.session.postId, restId: writesLive( base.session ) ? base.session.restId : undefined, theme: isTheme( base.session ), liveMenus: !! turn?.liveMenus } );
	if ( verdict.allow && 'connect' === base.site.kind && buildsBlicks( base.site, base.session ) && name.endsWith( 'blicks-connect-content-update' ) ) {
		return { allow: false, why: 'This page is built with Blicks blocks: change it with edit-blocks or blicks-connect-blicks-update-post-layout, not as markup.' };
	}
	if ( ! turn ) {
		return { allow: false, why: IDLE };
	}
	if ( verdict.allow && ( name.endsWith( 'blicks-update-post-layout' ) || name.endsWith( 'blicks-connect-content-update' ) || name.endsWith( 'blicks-connect-design-update-part' ) ) ) {
		// A whole-page write: assume it moved things, whether or not it goes through.
		turn.wrote.any = true;
		turn.wrote.layout = true;
		turn.seen.blocks = null;
	}
	return verdict;
}

/** Where a site's MCP server is and how the app signs in to it. */
export const siteMcp = ( site: Site, password: string ) => ( {
	url: 'connect' === site.kind ? connectEndpoint( site.url ) : `${ site.url }/wp-json/blicks/mcp`,
	auth: authHeader( site.username, password ),
} );

/** The site's own MCP server for the agent: Blicks', or Blicks Connect's. */
function siteServer( site: Site, password: string ): Record<string, { type: 'http'; url: string; headers: Record<string, string> }> {
	const headers = { Authorization: authHeader( site.username, password ) };
	return 'connect' === site.kind
		? { site: { type: 'http', url: connectEndpoint( site.url ), headers } }
		: { blicks: { type: 'http', url: `${ site.url }/wp-json/blicks/mcp`, headers } };
}

/** Everything `query()` is told, bar the prompt and how the run is stopped. */
function optionsOf( base: Base, hands: () => Hands | null, resume: string | undefined ) {
	const { site, workDir } = base;
	return {
		cwd: workDir,
		resume,
		...( base.model ? { model: base.model } : {} ),
		includePartialMessages: true,
		// None of the user's own Claude Code settings, hooks, plugins or MCP servers.
		settingSources: [],
		strictMcpConfig: true,
		mcpServers: {
			app: appServer( base, hands ),
			...siteServer( site, base.password ),
		},
		tools: [ ...FILE_TOOLS ],
		disallowedTools: 'connect' === site.kind ? CONNECT_WITHHELD : WITHHELD,
		canUseTool: async ( name: string, toolInput: Record<string, unknown> ) => {
			const verdict = permit( base, hands(), name, toolInput );
			return verdict.allow
				? { behavior: 'allow' as const, updatedInput: toolInput }
				: { behavior: 'deny' as const, message: verdict.why ?? 'Not allowed.' };
		},
		systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: contextOf( base ) },
		env: { ...process.env } as Record<string, string>,
	};
}

const userMessage = ( text: string, sdkSessionId: string | undefined ) => ( {
	type: 'user' as const,
	message: { role: 'user' as const, content: text },
	parent_tool_use_id: null,
	session_id: sdkSessionId ?? '',
} );

/**
 * A timeline of one turn in the daemon's log — where its seconds actually go — and the turn's
 * stream turned into the app's events.
 */
class Relay {
	private mapper = new EventMapper();
	private began = Date.now();
	private spoke = false;
	private context = 0;

	constructor( private id: string, private onEvent: ( event: AgentEvent ) => void ) {}

	mark( what: string ): void {
		console.log( `[turn ${ this.id.slice( 0, 8 ) } +${ ( ( Date.now() - this.began ) / 1000 ).toFixed( 1 ) }s] ${ what }` );
	}

	/** Passes one stream message on. True once the turn's result has gone out. */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	take( raw: any, stopped = false ): boolean {
		if ( 'system' === raw.type && 'init' === raw.subtype ) {
			this.mark( 'model process ready' );
		} else if ( 'stream_event' === raw.type && 'message_start' === raw.event?.type ) {
			this.mark( 'model answering' );
			this.spoke = false;
			if ( ! raw.parent_tool_use_id ) {
				const u = raw.event.message?.usage ?? {};
				this.context = Math.max( this.context, ( u.input_tokens ?? 0 ) + ( u.cache_read_input_tokens ?? 0 ) + ( u.cache_creation_input_tokens ?? 0 ) );
			}
		} else if ( 'stream_event' === raw.type && 'content_block_start' === raw.event?.type && ! this.spoke ) {
			this.spoke = true;
			this.mark( `first output (${ raw.event.content_block?.type })` );
		} else if ( 'result' === raw.type ) {
			const u = raw.usage ?? {};
			this.onEvent( { t: 'usage', context: this.context } );
			this.mark( `done · largest call ${ Math.round( this.context / 1000 ) }k tokens · api ${ ( ( raw.duration_api_ms ?? 0 ) / 1000 ).toFixed( 1 ) }s · ${ raw.num_turns } model calls · in ${ u.input_tokens ?? 0 } + cached ${ u.cache_read_input_tokens ?? 0 } + newly cached ${ u.cache_creation_input_tokens ?? 0 } · out ${ u.output_tokens ?? 0 }` );
		}
		let finished = false;
		for ( const event of this.mapper.map( raw ) ) {
			if ( 'tool' === event.t ) {
				this.mark( `tool call written: ${ event.name }` );
			} else if ( 'tool_result' === event.t ) {
				this.mark( `tool answered: ${ event.summary || ( event.ok ? 'ok' : 'failed' ) }`.slice( 0, 90 ) );
			}
			if ( 'done' === event.t ) {
				finished = true;
				this.onEvent( stopped ? { t: 'done', ok: false, error: 'Stopped.' } : event );
			} else {
				this.onEvent( event );
			}
		}
		return finished;
	}
}

/**
 * Runs one chat turn in a model process of its own, which ends with the turn. Resolves when the
 * turn ends. Variants use this: each is a side branch of the conversation on its own copy of the page.
 */
export async function runTurn( input: TurnInput ): Promise<void> {
	const { session } = input;
	const hands = newHands( input );
	const relay = new Relay( session.id, input.onEvent );
	// A streamed prompt (rather than a plain string) is what lets the permission callback run.
	async function* prompt() {
		yield userMessage( input.prompt, session.sdkSessionId );
	}
	let finished = false;
	try {
		const stream = query( {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			prompt: prompt() as any,
			options: {
				...optionsOf( input, () => hands, session.sdkSessionId ),
				forkSession: Boolean( input.fork && session.sdkSessionId ),
				abortController: input.abort,
			},
		} );
		relay.mark( `start · rules ${ Math.round( contextOf( input ).length / 1024 ) } KB · ${ session.sdkSessionId ? 'resumed' : 'new' }` );
		for await ( const message of stream ) {
			noteLayout( message, hands, session.postId );
			finished = relay.take( message ) || finished;
		}
		if ( ! finished ) {
			input.onEvent( { t: 'done', ok: ! input.abort.signal.aborted, error: input.abort.signal.aborted ? 'Stopped.' : undefined } );
		}
	} catch ( e ) {
		if ( ! finished ) {
			input.onEvent( { t: 'done', ok: false, error: input.abort.signal.aborted ? 'Stopped.' : ( e as Error ).message } );
		}
	}
}

/** How long a stopped turn gets to wind down before its model process is let go instead. */
const STOP_GRACE_MS = 4000;

/**
 * One session's model process, kept running between turns. Starting it is the slow part of a
 * turn — about seven seconds of loading, signing in and connecting to the site — so it is paid
 * once, when the session is opened, rather than on every message.
 */
class LiveAgent {
	used = Date.now();
	private born = Date.now();
	private inbox: ReturnType<typeof userMessage>[] = [];
	private wake: ( () => void ) | null = null;
	private gone = false;
	private sdkSessionId: string | undefined;
	private turn: ( Hands & { relay: Relay; stopped: boolean; grace?: NodeJS.Timeout; settle: () => void; onEvent: ( event: AgentEvent ) => void } ) | null = null;
	private stream: ReturnType<typeof query>;

	constructor( private base: Base, readonly key: string, private onGone: () => void ) {
		this.sdkSessionId = base.session.sdkSessionId;
		this.stream = query( {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			prompt: this.feed() as any,
			options: optionsOf( base, () => this.turn, this.sdkSessionId ),
		} );
		void this.pump();
	}

	get busy(): boolean {
		return null !== this.turn;
	}

	get alive(): boolean {
		return ! this.gone;
	}

	/** The author's messages, handed to the process one turn at a time, for as long as it lives. */
	private async* feed() {
		while ( ! this.gone ) {
			const next = this.inbox.shift();
			if ( next ) {
				yield next;
			} else {
				await new Promise<void>( ( r ) => ( this.wake = r ) );
			}
		}
	}

	private async pump(): Promise<void> {
		let why = 'The model process stopped before the turn ended. Send the message again.';
		try {
			for await ( const message of this.stream ) {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const raw = message as any;
				if ( 'system' === raw.type && 'init' === raw.subtype && raw.session_id ) {
					this.sdkSessionId = raw.session_id;
				}
				if ( this.turn ) {
					noteLayout( raw, this.turn, this.base.session.postId );
				}
				if ( this.turn?.relay.take( raw, this.turn.stopped ) ) {
					this.finish();
				}
			}
		} catch ( e ) {
			why = ( e as Error ).message || why;
		}
		this.close( why );
	}

	/** Runs one turn. Resolves when it ends, however it ends. */
	run( input: TurnInput ): Promise<void> {
		if ( this.turn || this.gone ) {
			return Promise.reject( new Error( 'The agent is still working on the last message.' ) );
		}
		this.used = Date.now();
		return new Promise<void>( ( settle ) => {
			const relay = new Relay( input.session.id, input.onEvent );
			const turn = { ...newHands( input ), relay, stopped: false, settle, onEvent: input.onEvent, grace: undefined as NodeJS.Timeout | undefined };
			this.turn = turn;
			relay.mark( `start · model process ${ Math.round( ( Date.now() - this.born ) / 1000 ) }s old` );
			if ( this.sdkSessionId && this.sdkSessionId !== input.session.sdkSessionId ) {
				// Learned while the process was warming up, before there was a turn to tell.
				input.onEvent( { t: 'session', sdkSessionId: this.sdkSessionId } );
			}
			input.abort.signal.addEventListener( 'abort', () => {
				if ( this.turn !== turn ) {
					return;
				}
				turn.stopped = true;
				relay.mark( 'stop asked' );
				void this.stream.interrupt().catch( () => undefined );
				// A process that will not wind down is let go; the next message starts a new one.
				turn.grace = setTimeout( () => this.turn === turn && this.close( 'Stopped.' ), STOP_GRACE_MS );
			}, { once: true } );
			this.inbox.push( userMessage( input.prompt, this.sdkSessionId ) );
			this.wake?.();
		} );
	}

	private finish(): void {
		const turn = this.turn;
		this.turn = null;
		this.used = Date.now();
		if ( turn ) {
			clearTimeout( turn.grace );
			turn.settle();
		}
	}

	/** Lets the process go. A turn still running is ended with `why`. */
	close( why = 'Stopped.' ): void {
		if ( this.gone ) {
			return;
		}
		this.gone = true;
		const turn = this.turn;
		if ( turn ) {
			turn.onEvent( { t: 'done', ok: false, error: turn.stopped ? 'Stopped.' : why } );
			this.finish();
		}
		this.wake?.();
		try {
			this.stream.close();
		} catch {
			// Already gone.
		}
		this.onGone();
	}
}

/** Model processes kept running, by session. Each holds about 250 MB, so only a few, and not for ever. */
const warm = new Map<string, LiveAgent>();
const WARM_MAX = 2;
const WARM_IDLE_MS = 10 * 60_000;

const keyOf = ( base: Base ) => createHash( 'sha1' )
	.update( [ contextOf( base ), base.site.username, base.password, base.model ?? '' ].join( '\n' ) )
	.digest( 'hex' );

/**
 * Makes sure a session has a model process running and ready, starting one if it has none (or
 * has one made for rules, a catalog or a password that have since changed).
 */
export function warmUp( base: Base ): LiveAgent {
	const id = base.session.id;
	const key = keyOf( base );
	const had = warm.get( id );
	if ( had?.alive && ( had.key === key || had.busy ) ) {
		had.used = Date.now();
		return had;
	}
	had?.close();
	// Room for this one: the session left alone longest goes first. One that is working stays.
	const idle = [ ...warm.entries() ].filter( ( [ , a ] ) => ! a.busy ).sort( ( a, b ) => a[ 1 ].used - b[ 1 ].used );
	while ( warm.size >= WARM_MAX && idle.length ) {
		idle.shift()?.[ 1 ].close();
	}
	const agent: LiveAgent = new LiveAgent( base, key, () => warm.get( id ) === agent && warm.delete( id ) );
	warm.set( id, agent );
	return agent;
}

/** Runs one chat turn in the session's own model process, started now if it is not already running. */
export async function liveTurn( input: TurnInput ): Promise<void> {
	if ( input.abort.signal.aborted ) {
		input.onEvent( { t: 'done', ok: false, error: 'Stopped.' } );
		return;
	}
	try {
		await warmUp( input ).run( input );
	} catch ( e ) {
		input.onEvent( { t: 'done', ok: false, error: ( e as Error ).message } );
	}
}

/** Lets go of one session's model process, or of every one. */
export function coolDown( sessionId?: string, idleOnly = false ): void {
	for ( const [ id, agent ] of [ ...warm.entries() ] ) {
		if ( ( undefined === sessionId || id === sessionId ) && ! ( idleOnly && agent.busy ) ) {
			agent.close();
		}
	}
}

setInterval( () => {
	for ( const agent of [ ...warm.values() ] ) {
		if ( ! agent.busy && Date.now() - agent.used > WARM_IDLE_MS ) {
			agent.close();
		}
	}
}, 60_000 ).unref();
