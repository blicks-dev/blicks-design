import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ProviderId } from '../shared/types';
import { contextOf, newHands, type TurnInput } from './agent';
import { openGateway } from './gateway';
import { recap } from './recap';

/**
 * Runs a turn with a coding CLI other than Claude Code: Codex, Gemini or opencode.
 *
 * Each is started fresh for the turn, in the session's folder, with the rules in the file it
 * reads on its own and one MCP server: the app's gateway, which carries the app's tools and the
 * site's. The tool chips in the chat come from the gateway, so they look the same whichever CLI
 * is working. None of these keeps a conversation the app can go back to, so every turn is told
 * what was said before.
 */

export type CliPlan = {
	/** Files to write into the session's folder before starting, by relative path. */
	files: Record<string, string>;
	args: string[];
	/** Sent on standard input, when the CLI reads its prompt there. */
	stdin?: string;
	/** `jsonl`: Codex's event stream. `text`: the answer is whatever is printed. */
	output: 'jsonl' | 'text';
};

const SERVER = 'blicks';

/** What each CLI is started with. Written from each one's documentation. */
export function planFor( id: Exclude<ProviderId, 'claude'>, opts: { rules: string; prompt: string; url: string; model?: string } ): CliPlan {
	const { rules, prompt, url, model } = opts;
	switch ( id ) {
		case 'codex':
			return {
				files: { 'AGENTS.md': rules },
				args: [
					'exec', '--json', '--skip-git-repo-check', '--sandbox', 'workspace-write',
					'-c', `mcp_servers.${ SERVER }.url=${ JSON.stringify( url ) }`,
					'-c', `mcp_servers.${ SERVER }.tool_timeout_sec=300`,
					'-c', 'approval_policy="never"',
					...( model ? [ '-m', model ] : [] ),
					'-',
				],
				stdin: prompt,
				output: 'jsonl',
			};
		case 'gemini':
			return {
				files: {
					'GEMINI.md': rules,
					[ join( '.gemini', 'settings.json' ) ]: JSON.stringify( {
						mcpServers: { [ SERVER ]: { httpUrl: url, trust: true, timeout: 300_000 } },
						// No shell and no browsing, under both names the setting has had.
						excludeTools: [ 'run_shell_command', 'web_fetch', 'google_web_search' ],
						tools: { exclude: [ 'run_shell_command', 'web_fetch', 'google_web_search' ] },
					}, null, 2 ),
				},
				args: [ '-p', prompt, '--approval-mode', 'auto_edit', '--allowed-mcp-server-names', SERVER, ...( model ? [ '-m', model ] : [] ) ],
				output: 'text',
			};
		case 'opencode':
			return {
				files: {
					'AGENTS.md': rules,
					'opencode.jsonc': JSON.stringify( {
						$schema: 'https://opencode.ai/config.json',
						mcp: { servers: { [ SERVER ]: { type: 'remote', url, oauth: false } } },
						permissions: [
							{ action: 'shell', resource: '*', effect: 'deny' },
							{ action: 'webfetch', resource: '*', effect: 'deny' },
							{ action: 'edit', resource: '*', effect: 'allow' },
						],
						instructions: [ 'AGENTS.md' ],
					}, null, 2 ),
				},
				args: [ 'run', ...( model ? [ '-m', model ] : [] ), prompt ],
				output: 'text',
			};
	}
}

/** The rules as another CLI needs them: the same text, with a word on where the tools come from. */
export function rulesFor( name: string, context: string ): string {
	return [
		`# Working inside Blicks Design, through ${ name }`,
		'',
		`Every tool the rules below name (blicks-*, check-page, view-page, find-images, use-image, edit-blocks, offer-subtask, or a Blicks Connect tool) comes from the MCP server \`${ SERVER }\`. Your tool list may show them with a prefix; they are the same tools. Where the rules say Read, Write, Edit, Glob or Grep, use your own file tools, inside this folder only. Do not run shell commands and do not browse the web: look at pages with view-page.`,
		'',
		context,
	].join( '\n' );
}

// eslint-disable-next-line no-control-regex
const plain = ( text: string ) => text.replace( /\u001b\[[0-9;?]*[ -/]*[@-~]/g, '' );

/** The agent's own words in one line of Codex's event stream, if that is what the line is. */
export function codexSaid( line: string ): string {
	try {
		const event = JSON.parse( line );
		const item = event?.item;
		return 'item.completed' === event?.type && ( 'agent_message' === item?.type || 'assistant_message' === item?.type ) && 'string' === typeof item.text ? item.text : '';
	} catch {
		return '';
	}
}

const STOP_GRACE_MS = 3000;
const TURN_MAX_MS = 20 * 60_000;

export async function runCliTurn( input: TurnInput & { provider: Exclude<ProviderId, 'claude'>; name: string; bin: string; port: number } ): Promise<void> {
	const { session, workDir, abort } = input;
	const hands = newHands( input );
	const door = openGateway( input, hands, input.onEvent );
	// The author's message is already the last item; everything before it is what was said.
	const before = recap( session.items.slice( 0, -1 ) );
	const plan = planFor( input.provider, {
		rules: rulesFor( input.name, contextOf( input ) ),
		prompt: [ before, input.prompt ].filter( Boolean ).join( '\n\n' ),
		url: `http://127.0.0.1:${ input.port }/mcp/${ door.token }`,
		model: input.model,
	} );
	let done = false;
	const finish = ( ok: boolean, error?: string ) => {
		if ( ! done ) {
			done = true;
			door.close();
			input.onEvent( { t: 'done', ok, ...( error ? { error } : {} ) } );
		}
	};
	try {
		for ( const [ file, text ] of Object.entries( plan.files ) ) {
			mkdirSync( dirname( join( workDir, file ) ), { recursive: true } );
			writeFileSync( join( workDir, file ), text );
		}
	} catch ( e ) {
		return finish( false, ( e as Error ).message );
	}
	await new Promise<void>( ( resolve ) => {
		const child = spawn( input.bin, plan.args, {
			cwd: workDir,
			// The CLI's own folder first: one installed under a Node version manager needs that Node.
			env: { ...process.env, PATH: `${ dirname( input.bin ) }:${ process.env.PATH ?? '' }`, NO_COLOR: '1' },
			stdio: [ 'pipe', 'pipe', 'pipe' ],
		} );
		let out = '';
		let err = '';
		let spoke = '';
		let rest = '';
		const stop = () => {
			child.kill( 'SIGTERM' );
			setTimeout( () => child.kill( 'SIGKILL' ), STOP_GRACE_MS ).unref();
		};
		const timer = setTimeout( stop, TURN_MAX_MS );
		abort.signal.addEventListener( 'abort', stop, { once: true } );
		child.stdin.on( 'error', () => undefined );
		child.stdin.end( plan.stdin ?? '' );
		child.stdout.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
			if ( 'text' === plan.output ) {
				const text = plain( chunk );
				out += text;
				input.onEvent( { t: 'text', delta: text } );
				return;
			}
			const lines = ( rest + chunk ).split( '\n' );
			rest = lines.pop() ?? '';
			for ( const line of lines ) {
				const text = codexSaid( line );
				if ( text.trim() ) {
					spoke = text;
					input.onEvent( { t: 'assistant', text } );
				}
			}
		} );
		child.stderr.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => {
			err = ( err + plain( chunk ) ).slice( -4000 );
		} );
		child.on( 'error', ( e ) => {
			clearTimeout( timer );
			finish( false, `${ input.name } could not be started: ${ e.message }` );
			resolve();
		} );
		child.on( 'close', ( code ) => {
			clearTimeout( timer );
			abort.signal.removeEventListener( 'abort', stop );
			if ( abort.signal.aborted ) {
				finish( false, 'Stopped.' );
			} else {
				const last = codexSaid( rest );
				if ( last.trim() ) {
					spoke = last;
					input.onEvent( { t: 'assistant', text: last } );
				}
				if ( 'text' === plan.output && out.trim() ) {
					spoke = out.trim();
					input.onEvent( { t: 'assistant', text: spoke } );
				}
				const why = err.trim().split( '\n' ).filter( Boolean ).slice( -3 ).join( ' ' ).slice( 0, 400 );
				if ( 0 !== code ) {
					const old = /unknown (argument|option|flag)|unexpected argument|unrecognized/i.test( why ) ? ` This copy of ${ input.name } may be too old: update it and try again.` : '';
					finish( false, `${ input.name } stopped with an error${ why ? `: ${ why }` : ` (exit ${ code }).` }${ old }` );
				} else if ( ! spoke && ! hands.wrote.any ) {
					finish( false, `${ input.name } said nothing.${ why ? ` ${ why }` : '' }` );
				} else {
					finish( true );
				}
			}
			resolve();
		} );
	} );
}
