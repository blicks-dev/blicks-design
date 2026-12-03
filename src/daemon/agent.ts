import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { resolve, sep } from 'node:path';
import { siteWide, type AgentEvent, type Session, type Site } from '../shared/types';
import { EventMapper } from './events';
import { basicAuth } from './sites';
import type { CheckResult } from './check';
import type { ViewResult } from './view';
import { patchPost, wordingOnly, type Op } from './patch';

const FILE_TOOLS = new Set( [ 'Read', 'Write', 'Edit', 'Glob', 'Grep' ] );

/** Abilities the agent never gets: creating pages and publishing stay with the app's own buttons. */
const WITHHELD = [ 'mcp__blicks__blicks-set-post-status', 'mcp__blicks__blicks-create-page' ];

/** Whether a tool call may run. File tools only inside the session's folder; Blicks MCP tools; nothing else. */
export function decide( tool: string, input: Record<string, unknown>, workDir: string ): { allow: boolean; why?: string } {
	if ( WITHHELD.includes( tool ) ) {
		return { allow: false, why: 'Creating pages and publishing are done by the author in the app, not by the agent.' };
	}
	if ( 'mcp__app__check-page' === tool || 'mcp__app__view-page' === tool || 'mcp__app__edit-blocks' === tool ) {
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
	abort: AbortController;
	/** Looks at the session's page as it is now. */
	check: () => Promise<CheckResult>;
	/** A picture of another page: one of the site's own, or a public one elsewhere. */
	view: ( url: string, phone: boolean ) => Promise<ViewResult>;
	/** Carry on from the session's conversation without adding to it: a variant's side branch. */
	fork?: boolean;
	onEvent: ( event: AgentEvent ) => void;
};

/** Runs one chat turn through Claude Code and reports what happened. Resolves when the turn ends. */
export async function runTurn( input: TurnInput ): Promise<void> {
	const { session, site, workDir } = input;
	const mapper = new EventMapper();
	const context = [
		input.rules,
		'## This session',
		`- Site: ${ site.url }`,
		siteWide( session )
			? `- What you are building: the site's "${ session.title }" ${ 'templates' === session.restBase ? 'template' : 'template part' } (slug \`${ session.slug ?? '' }\`), post ID ${ session.postId }. It is not a page: it shows on every page that uses it, and each write is live at once. Follow "Headers, footers and templates". Write only to this post.`
			: `- The page you are building: post ID ${ session.postId } ("${ session.title }"). Write only to this post.`,
		`- Working folder for spec files and attachments: ${ workDir }`,
	].join( '\n' );

	// A streamed prompt (rather than a plain string) is what lets the permission callback run.
	async function* prompt() {
		yield {
			type: 'user' as const,
			message: { role: 'user' as const, content: input.prompt },
			parent_tool_use_id: null,
			session_id: session.sdkSessionId ?? '',
		};
	}

	// What this turn has written so far: a check is only worth its time when something could have moved.
	const wrote = { any: false, layout: false };

	// The app's own tool, served in-process: the agent's eyes on what it just wrote.
	const app = createSdkMcpServer( {
		name: 'app',
		tools: [
			tool(
				'check-page',
				'Look at the session\'s page as it is saved right now: screenshots at desktop and phone width, sideways overflow, broken images, script errors, and whether every block is valid in the block editor. Takes no input. Call it after a successful write.',
				{},
				async () => {
					try {
						if ( wrote.any && ! wrote.layout ) {
							return { content: [ { type: 'text' as const, text: 'Not looked at: this turn changed only wording, links or icons, which moves nothing on the page. The write was validated when it was saved. Tell the author it is done; do not call check-page again this turn.' } ] };
						}
						const result = await input.check();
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
						return { content: [ { type: 'text' as const, text: `The check could not run: ${ ( e as Error ).message }` } ], isError: true };
					}
				}
			),
			tool(
				'view-page',
				'Look at a page other than the one you are building: a picture of it, nothing else. Give "url" as a path on this site ("/" for the home page, "/about/") to see how the rest of the site looks, or as a full https address to see a public page the author named as a reference. Set "phone" to true for a 390px-wide picture instead of 1280px. The page is opened signed out, so drafts do not show. Use check-page, not this, for the page you are building.',
				{ url: z.string().describe( 'A path on this site, or a full https address.' ), phone: z.boolean().optional().describe( 'A phone-width picture instead of a desktop one.' ) },
				async ( args ) => {
					try {
						const result = await input.view( args.url, true === args.phone );
						return {
							content: [
								{ type: 'text' as const, text: `${ result.summary }\n${ result.report }` },
								{ type: 'image' as const, data: result.image, mimeType: 'image/jpeg' },
							],
						};
					} catch ( e ) {
						return { content: [ { type: 'text' as const, text: `The page could not be opened: ${ ( e as Error ).message }` } ], isError: true };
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
					try {
						const ops = args.edits.map( ( e ) => ( { ...e, id: e.id ?? '', where: e.where ?? 'end' } ) ) as unknown as Op[];
						const result = await patchPost( site, input.password, session.postId, ops );
						if ( true === result?.written ) {
							wrote.any = true;
							wrote.layout ||= ! wordingOnly( ops );
						}
						return { content: [ { type: 'text' as const, text: JSON.stringify( result ) } ], isError: true !== result?.written && ! result?.errors && Boolean( result?.error ) };
					} catch ( e ) {
						return { content: [ { type: 'text' as const, text: `The edit could not be made: ${ ( e as Error ).message }` } ], isError: true };
					}
				}
			),
		],
	} );

	let finished = false;
	try {
		const stream = query( {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			prompt: prompt() as any,
			options: {
				cwd: workDir,
				resume: session.sdkSessionId,
				forkSession: Boolean( input.fork && session.sdkSessionId ),
				includePartialMessages: true,
				abortController: input.abort,
				// None of the user's own Claude Code settings, hooks, plugins or MCP servers.
				settingSources: [],
				strictMcpConfig: true,
				mcpServers: {
					app,
					blicks: {
						type: 'http',
						url: `${ site.url }/wp-json/blicks/mcp`,
						headers: { Authorization: basicAuth( site.username, input.password ) },
					},
				},
				tools: [ ...FILE_TOOLS ],
				disallowedTools: WITHHELD,
				canUseTool: async ( tool, toolInput ) => {
					const verdict = decide( tool, toolInput, workDir );
					if ( verdict.allow && tool.endsWith( 'blicks-update-post-layout' ) ) {
						// A whole-page write: assume it moved things, whether or not it goes through.
						wrote.any = true;
						wrote.layout = true;
					}
					return verdict.allow
						? { behavior: 'allow', updatedInput: toolInput }
						: { behavior: 'deny', message: verdict.why ?? 'Not allowed.' };
				},
				systemPrompt: { type: 'preset', preset: 'claude_code', append: context },
				env: { ...process.env } as Record<string, string>,
			},
		} );
		// A timeline of the turn in the daemon's log: where the seconds of a turn actually go.
		const began = Date.now();
		const mark = ( what: string ) => console.log( `[turn ${ session.id.slice( 0, 8 ) } +${ ( ( Date.now() - began ) / 1000 ).toFixed( 1 ) }s] ${ what }` );
		let spoke = false;
		mark( `start · rules ${ Math.round( context.length / 1024 ) } KB · ${ session.sdkSessionId ? 'resumed' : 'new' }` );
		for await ( const message of stream ) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const raw = message as any;
			if ( 'system' === raw.type && 'init' === raw.subtype ) {
				mark( 'model process ready' );
			} else if ( 'stream_event' === raw.type && 'message_start' === raw.event?.type ) {
				mark( 'model answering' );
				spoke = false;
			} else if ( 'stream_event' === raw.type && 'content_block_start' === raw.event?.type && ! spoke ) {
				spoke = true;
				mark( `first output (${ raw.event.content_block?.type })` );
			} else if ( 'result' === raw.type ) {
				const u = raw.usage ?? {};
				mark( `done · api ${ ( ( raw.duration_api_ms ?? 0 ) / 1000 ).toFixed( 1 ) }s · ${ raw.num_turns } model calls · in ${ u.input_tokens ?? 0 } + cached ${ u.cache_read_input_tokens ?? 0 } + newly cached ${ u.cache_creation_input_tokens ?? 0 } · out ${ u.output_tokens ?? 0 }` );
			}
			for ( const event of mapper.map( message ) ) {
				if ( 'tool' === event.t ) {
					mark( `tool call written: ${ event.name }` );
				} else if ( 'tool_result' === event.t ) {
					mark( `tool answered: ${ event.summary || ( event.ok ? 'ok' : 'failed' ) }`.slice( 0, 90 ) );
				}
				finished ||= 'done' === event.t;
				input.onEvent( event );
			}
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
