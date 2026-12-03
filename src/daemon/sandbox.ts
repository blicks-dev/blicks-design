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
		const named = process.env.BLICKS_DESIGN_PLUGIN || readJson<{ plugin?: string }>( join( dataDir(), 'config.json' ), {} ).plugin || '';
		const plugin = named ? resolve( named ) : '';
		if ( plugin && ( ! existsSync( join( plugin, 'blicks.php' ) ) || ! existsSync( join( plugin, 'build' ) ) ) ) {
			return this.fail( `No built Blicks plugin at ${ plugin }. Build it, or name another folder in BLICKS_DESIGN_PLUGIN or config.json.` );
		}
		this.source = plugin || 'WordPress.org';
		const wordpress = join( this.root, 'wordpress' );
		const blueprint = join( this.root, 'blueprint.json' );
		mkdirSync( wordpress, { recursive: true } );
		writeFileSync( blueprint, JSON.stringify( {
			$schema: 'https://playground.wordpress.net/blueprint-schema.json',
			steps: plugin
				? [ { step: 'activatePlugin', pluginPath: 'blicks/blicks.php' } ]
				// Installs and activates the release; a no-op once the plugin folder is there.
				: [ { step: 'installPlugin', pluginData: { resource: 'wordpress.org/plugins', slug: 'blicks' }, options: { activate: true } } ],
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
			'--mount', `${ join( TOOL, 'wp', 'mu-plugins' ) }:/wordpress/wp-content/mu-plugins`,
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
