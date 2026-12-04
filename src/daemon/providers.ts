import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { accessSync, constants, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ProviderId, ProviderInfo } from '../shared/types';

/** What the app knows about each coding CLI it can drive. */
export type ProviderSpec = {
	id: ProviderId;
	name: string;
	by: string;
	bin: string;
	/** How to get it, shown when it is not found. */
	install: string;
	url: string;
	/**
	 * `ready`: the driver the app was built on. `experimental`: driven through its command line and
	 * the app's tool gateway; written from the CLI's documentation.
	 */
	state: 'ready' | 'experimental';
	/** Suggestions only: any name the CLI accepts can be typed. */
	models: string[];
};

export const PROVIDERS: ProviderSpec[] = [
	{ id: 'claude', name: 'Claude Code', by: 'Anthropic', bin: 'claude', install: 'npm install -g @anthropic-ai/claude-code', url: 'https://claude.com/claude-code', state: 'ready', models: [ 'opus', 'sonnet', 'haiku' ] },
	{ id: 'codex', name: 'Codex CLI', by: 'OpenAI', bin: 'codex', install: 'npm install -g @openai/codex', url: 'https://developers.openai.com/codex/cli', state: 'experimental', models: [] },
	{ id: 'gemini', name: 'Gemini CLI', by: 'Google', bin: 'gemini', install: 'npm install -g @google/gemini-cli', url: 'https://github.com/google-gemini/gemini-cli', state: 'experimental', models: [] },
	{ id: 'opencode', name: 'opencode', by: 'SST', bin: 'opencode', install: 'npm install -g opencode-ai', url: 'https://opencode.ai', state: 'experimental', models: [] },
];

export const specOf = ( id: ProviderId ): ProviderSpec => PROVIDERS.find( ( p ) => p.id === id ) ?? PROVIDERS[ 0 ];

const run = ( file: string, args: string[], timeout: number ) => new Promise<string>( ( done ) => {
	execFile( file, args, { timeout, encoding: 'utf8', env: process.env }, ( error, stdout, stderr ) => done( error ? '' : `${ stdout }\n${ stderr }` ) );
} );

/**
 * Where a command is, asked of the user's own login shell: the daemon may have been started with
 * a shorter PATH than their terminal has (nvm, Homebrew, ~/.local/bin).
 */
async function locate( bins: string[] ): Promise<Record<string, string>> {
	const shell = process.env.SHELL && /\/(zsh|bash)$/.test( process.env.SHELL ) ? process.env.SHELL : '/bin/zsh';
	// Fixed names from the table above; nothing typed by anyone reaches this line.
	const script = bins.map( ( b ) => `printf '%s=%s\\n' ${ b } "$(command -v ${ b } 2>/dev/null)"` ).join( '; ' );
	// Interactive as well as login: version managers such as nvm are set up in the shell's rc file.
	// Such a shell may print other things too, even on the same line, so each answer is searched for.
	const out = await run( shell, [ '-ilc', script ], 10_000 ) || await run( shell, [ '-lc', script ], 8000 );
	const found: Record<string, string> = {};
	for ( const line of out.split( '\n' ) ) {
		const m = /(?:^|[^\w-])([a-z]+)=(\/[^\s"']+)$/.exec( line.trim() );
		if ( m && bins.includes( m[ 1 ] ) ) {
			found[ m[ 1 ] ] = m[ 2 ];
		}
	}
	// The shell does not always know: a version manager may be set up only in some terminals.
	for ( const bin of bins ) {
		found[ bin ] ??= inFolders( bin, binFolders() );
	}
	return found;
}

/** Where command-line tools usually live on a Mac, newest Node version first. */
function binFolders(): string[] {
	const home = homedir();
	const nvm = join( home, '.nvm', 'versions', 'node' );
	let nodes: string[] = [];
	try {
		nodes = readdirSync( nvm )
			.sort( ( a, b ) => b.localeCompare( a, undefined, { numeric: true } ) )
			.map( ( v ) => join( nvm, v, 'bin' ) );
	} catch {
		// No nvm.
	}
	return [
		'/opt/homebrew/bin', '/usr/local/bin',
		...[ '.local/bin', '.npm-global/bin', '.bun/bin', '.volta/bin', '.opencode/bin', 'Library/pnpm' ].map( ( d ) => join( home, d ) ),
		...nodes,
	];
}

export function inFolders( bin: string, folders: string[] ): string {
	for ( const folder of folders ) {
		const path = join( folder, bin );
		try {
			accessSync( path, constants.X_OK );
			return path;
		} catch {
			// Not here.
		}
	}
	return '';
}

/** The first thing in a `--version` answer that looks like a version. */
export function versionIn( text: string ): string {
	return /\b\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?\b/.exec( text )?.[ 0 ] ?? '';
}

let cached: { at: number; list: ProviderInfo[] } | null = null;
let looking: Promise<ProviderInfo[]> | null = null;
const paths = new Map<ProviderId, string>();

/**
 * Every CLI the app can drive: whether it is on this machine, where, and which version. Looking
 * takes seconds (a login shell, then each CLI's `--version`), so what was found last is answered
 * at once and looked up again behind it once it is a minute old. `fresh` waits for a new look.
 */
export function detect( fresh = false ): Promise<ProviderInfo[]> {
	if ( cached && ! fresh ) {
		if ( Date.now() - cached.at > 60_000 ) {
			void look();
		}
		return Promise.resolve( cached.list );
	}
	return look();
}

function look(): Promise<ProviderInfo[]> {
	return ( looking ??= lookNow().finally( () => {
		looking = null;
	} ) );
}

async function lookNow(): Promise<ProviderInfo[]> {
	const found = await locate( PROVIDERS.map( ( p ) => p.bin ) );
	const list = await Promise.all( PROVIDERS.map( async ( p ): Promise<ProviderInfo> => {
		const path = found[ p.bin ] ?? '';
		const version = path ? versionIn( await run( path, [ '--version' ], 6000 ) ) : '';
		if ( path ) {
			paths.set( p.id, path );
		} else {
			paths.delete( p.id );
		}
		return {
			id: p.id, name: p.name, by: p.by, state: p.state, install: p.install, url: p.url, models: p.models,
			// Claude Code runs from the copy that ships with the app, so it needs no install of its own.
			installed: Boolean( path ) || 'claude' === p.id,
			version, path: path.replace( homedir(), '~' ),
		};
	} ) );
	cached = { at: Date.now(), list };
	return list;
}

/** The full path of a CLI found by the last `detect()`, looking once if there has been none. */
export async function binOf( id: ProviderId ): Promise<string | null> {
	if ( ! cached ) {
		await detect();
	}
	return paths.get( id ) ?? null;
}
