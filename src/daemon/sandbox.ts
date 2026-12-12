import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SandboxState, Site } from '../shared/types';
import { dataDir, readJson } from './sessions';
import { Wp } from './wp';

const TOOL = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const PORT = Number( process.env.BLICKS_DESIGN_WP_PORT ) || 4320;
export const SANDBOX_ID = 'sandbox';

/**
 * The app's own WordPress: WordPress Playground (PHP and SQLite in WebAssembly) run as a child
 * process. No Docker, no local server stack, no TLS — it listens on 127.0.0.1 only and keeps its
 * files and database in the app's data folder, so pages survive a relaunch.
 *
 * Blicks comes from one of two places. A folder you name — BLICKS_DESIGN_PLUGIN, or `plugin` in the
 * data folder's config.json — is mounted, so the sandbox runs that code as it is on disk. With
 * neither, the released plugin is installed from WordPress.org on the first launch.
 *
 * Blicks Kits is optional: a built copy named in BLICKS_DESIGN_KITS, or `kits` in config.json, is
 * mounted and activated beside Blicks. Off unless named.
 */
export class Sandbox {
	readonly url = `http://127.0.0.1:${ PORT }`;
	private root = join( dataDir(), 'sandbox' );
	private child: ChildProcess | null = null;
	private status: SandboxState[ 'status' ] = 'starting';
	private error = '';
	private log = '';
	private source = '';
	private credentials: { username: string; password: string } | null = null;
	/** Called once the site is up and signed in. */
	onReady: () => void = () => {};

	state(): SandboxState {
		return { status: this.status, error: this.error, url: this.url };
	}

	site(): Site {
		return { id: SANDBOX_ID, name: 'Built-in sandbox', url: this.url, username: this.credentials?.username ?? 'admin', builtin: true };
	}

	/** The sandbox's application password, or a reason it is not there yet. */
	password(): string {
		if ( ! this.credentials ) {
			throw new Error( 'error' === this.status ? `The sandbox did not start: ${ this.error }` : 'The sandbox is still starting. Give it a moment.' );
		}
		return this.credentials.password;
	}

	start(): void {
		let found: Plugins;
		try {
			found = sandboxPlugins( process.env, readJson<SandboxConfig>( join( dataDir(), 'config.json' ), {} ) );
		} catch ( e ) {
			return this.fail( ( e as Error ).message );
		}
		const { plugin, kits } = found;
		this.source = plugin || 'WordPress.org';
		const wordpress = join( this.root, 'wordpress' );
		const blueprint = join( this.root, 'blueprint.json' );
		mkdirSync( wordpress, { recursive: true } );
		writeFileSync( blueprint, JSON.stringify( {
			$schema: 'https://playground.wordpress.net/blueprint-schema.json',
			steps: blueprintSteps( found ),
		} ) );
		const installed = existsSync( join( wordpress, 'wp-includes', 'version.php' ) );

		this.child = spawn( process.execPath, [
			join( TOOL, 'node_modules', '@wp-playground', 'cli', 'wp-playground.js' ),
			'server',
			'--port', String( PORT ),
			'--php', '8.3',
			'--blueprint', blueprint,
			// First launch downloads and installs WordPress into the folder; later ones reuse it.
			'--wordpress-install-mode', installed ? 'install-from-existing-files-if-needed' : 'download-and-install',
			'--define-bool', 'BLICKS_DESIGN_SANDBOX', 'true',
			'--mount-before-install', `${ wordpress }:/wordpress`,
			...( plugin ? [ '--mount', `${ plugin }:/wordpress/wp-content/plugins/blicks` ] : [] ),
			...( kits ? [ '--mount', `${ kits }:/wordpress/wp-content/plugins/blicks-kits` ] : [] ),
			'--mount', `${ join( TOOL, 'wp', 'sandbox' ) }:/wordpress/wp-content/mu-plugins`,
		], { stdio: [ 'ignore', 'pipe', 'pipe' ] } );

		const onOutput = ( chunk: Buffer ) => {
			this.log = ( this.log + chunk.toString() ).slice( -4000 );
			if ( 'starting' === this.status && /Ready!/.test( this.log ) ) {
				void this.signIn( join( wordpress, 'wp-content', 'blicks-design-credentials.json' ) );
			}
		};
		this.child.stdout?.on( 'data', onOutput );
		this.child.stderr?.on( 'data', onOutput );
		this.child.on( 'exit', ( code ) => {
			this.child = null;
			if ( 'error' !== this.status ) {
				this.fail( `WordPress Playground stopped (exit ${ code }). ${ this.log.trim().split( '\n' ).slice( -3 ).join( ' ' ) }` );
			}
		} );
	}

	stop(): void {
		this.child?.kill();
	}

	/** The mu-plugin writes the application password on the site's first request; ask, then read. */
	private async signIn( file: string ): Promise<void> {
		for ( let attempt = 0; attempt < 30; attempt++ ) {
			try {
				// Two requests on a fresh site: the first turns MCP on, the second sees it on.
				await fetch( `${ this.url }/?rest_route=/` );
				if ( existsSync( file ) ) {
					const credentials = JSON.parse( readFileSync( file, 'utf8' ) );
					await fetch( `${ this.url }/?rest_route=/` );
					if ( ! ( await new Wp( { url: this.url, username: credentials.username }, credentials.password ).check() ).mcp ) {
						return this.fail( `Blicks from ${ this.source } has no MCP server, which the agent builds through. It needs Blicks 2: name a built copy in BLICKS_DESIGN_PLUGIN or config.json.` );
					}
					this.credentials = credentials;
					this.status = 'ready';
					this.onReady();
					console.log( `Sandbox WordPress → ${ this.url }` );
					return;
				}
			} catch {
				// Not answering yet.
			}
			await new Promise( ( r ) => setTimeout( r, 1000 ) );
		}
		this.fail( 'It started, but never produced its sign-in details.' );
	}

	private fail( message: string ): void {
		this.status = 'error';
		this.error = message;
		console.error( `Sandbox: ${ message }` );
	}
}

export type SandboxConfig = { plugin?: string; kits?: string };
type Plugins = { plugin: string; kits: string };

/**
 * Which local folders the sandbox mounts: Blicks (empty = the WordPress.org release) and Blicks
 * Kits (empty = none). The environment wins over config.json. Throws when a named folder is not a
 * built plugin.
 */
export function sandboxPlugins( env: Record<string, string | undefined>, config: SandboxConfig ): Plugins {
	const named = ( value: string | undefined ) => ( value ? resolve( value ) : '' );
	const plugin = named( env.BLICKS_DESIGN_PLUGIN || config.plugin );
	if ( plugin && ( ! existsSync( join( plugin, 'blicks.php' ) ) || ! existsSync( join( plugin, 'build' ) ) ) ) {
		throw new Error( `No built Blicks plugin at ${ plugin }. Build it, or name another folder in BLICKS_DESIGN_PLUGIN or config.json.` );
	}
	const kits = named( env.BLICKS_DESIGN_KITS || config.kits );
	if ( kits && ( ! existsSync( join( kits, 'blicks-kits.php' ) ) || ! existsSync( join( kits, 'build' ) ) || ! existsSync( join( kits, 'vendor' ) ) ) ) {
		throw new Error( `No built Blicks Kits plugin at ${ kits }. Build it (build/ and vendor/), or name another folder in BLICKS_DESIGN_KITS or config.json.` );
	}
	return { plugin, kits };
}

/** The blueprint's steps: Blicks first, then Kits, which needs it. */
export function blueprintSteps( { plugin, kits }: Plugins ): Record<string, unknown>[] {
	return [
		plugin
			? { step: 'activatePlugin', pluginPath: 'blicks/blicks.php' }
			// Installs and activates the release; a no-op once the plugin folder is there.
			: { step: 'installPlugin', pluginData: { resource: 'wordpress.org/plugins', slug: 'blicks' }, options: { activate: true } },
		...( kits ? [
			{ step: 'activatePlugin', pluginPath: 'blicks-kits/blicks-kits.php' },
			// Kits' demo trips (ids 101–106), so trip blocks have something to show without a travel plugin.
			{ step: 'setSiteOptions', options: { blicks_kits_travel_adapter: 'static' } },
		] : [] ),
	];
}
