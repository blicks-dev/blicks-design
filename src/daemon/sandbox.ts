import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SandboxState, Site } from '../shared/types';
import { dataDir, readJson, writeJson } from './sessions';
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
	readonly url: string;
	private child: ChildProcess | null = null;
	private status: SandboxState[ 'status' ] = 'stopped';
	private error = '';
	private log = '';
	private source = '';
	private credentials: { username: string; password: string } | null = null;
	/** Called once the site is up and signed in. */
	onReady: () => void = () => {};

	constructor( readonly id: string, public name: string, readonly root: string, readonly port: number ) {
		this.url = `http://127.0.0.1:${ port }`;
	}

	state(): SandboxState {
		return { status: this.status, error: this.error, url: this.url, installed: existsSync( join( this.root, 'wordpress', 'wp-config.php' ) ) };
	}

	site(): Site {
		return { id: this.id, name: this.name, url: this.url, username: this.credentials?.username ?? 'admin', builtin: true, sandbox: this.state() };
	}

	/** Started, starting or failed: anything but sitting idle. */
	get running(): boolean {
		return 'stopped' !== this.status;
	}

	/** The sandbox's application password, or a reason it is not there yet. */
	password(): string {
		if ( ! this.credentials ) {
			throw new Error( 'error' === this.status ? `${ this.name } did not start: ${ this.error }` : `${ this.name } is still starting. Give it a moment.` );
		}
		return this.credentials.password;
	}

	start(): void {
		if ( this.child || 'starting' === this.status || 'ready' === this.status ) {
			return;
		}
		this.status = 'starting';
		this.error = '';
		this.log = '';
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
			'--port', String( this.port ),
			'--php', '8.3',
			'--blueprint', blueprint,
			// First launch downloads and installs WordPress into the folder; later ones reuse it.
			'--wordpress-install-mode', installed ? 'install-from-existing-files-if-needed' : 'download-and-install',
			'--define-bool', 'BLICKS_DESIGN_SANDBOX', 'true',
			'--mount-before-install', `${ wordpress }:/wordpress`,
			...( plugin ? [ '--mount', `${ plugin }:/wordpress/wp-content/plugins/blicks` ] : [] ),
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
			this.credentials = null;
			if ( this.stopping ) {
				this.stopping = false;
				this.status = 'stopped';
				return;
			}
			if ( 'error' !== this.status ) {
				this.fail( this.log.includes( 'EADDRINUSE' )
					// Kept: WordPress stores its address, so links on its pages need the same port.
					? `Port ${ this.port } is used by another program, so ${ this.name } could not start. Close that program, then Try again.`
					: `WordPress Playground stopped (exit ${ code }). ${ this.log.trim().split( '\n' ).slice( -3 ).join( ' ' ) }` );
			}
		} );
	}

	private stopping = false;

	stop(): Promise<void> {
		const child = this.child;
		if ( ! child ) {
			this.status = 'stopped';
			return Promise.resolve();
		}
		this.stopping = true;
		return new Promise( ( done ) => {
			child.once( 'exit', () => done() );
			child.kill();
		} );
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
					console.log( `${ this.name } WordPress → ${ this.url }` );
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
		console.error( `${ this.name }: ${ message }` );
	}
}

/** Is this port free to listen on, on 127.0.0.1? */
function portFree( port: number ): Promise<boolean> {
	return new Promise( ( done ) => {
		const probe = createServer();
		probe.once( 'error', () => done( false ) );
		probe.listen( port, '127.0.0.1', () => probe.close( () => done( true ) ) );
	} );
}

/** First port from `from` up that no sandbox holds and nothing listens on. */
export async function nextPort( from: number, taken: number[], free: ( port: number ) => Promise<boolean> = portFree ): Promise<number> {
	for ( let port = from; port < from + 200; port++ ) {
		if ( ! taken.includes( port ) && await free( port ) ) {
			return port;
		}
	}
	throw new Error( 'No free port for another sandbox.' );
}

type SavedSandbox = { id: string; name: string; port: number };

/**
 * Every sandbox: the built-in one, which starts with the app, and any the author adds, each a
 * WordPress of its own in its own folder on its own port. An added one starts when it is first
 * used, so sandboxes nobody opens cost nothing. Its port is kept, since WordPress stores its
 * address in its database.
 */
export class Sandboxes {
	readonly main: Sandbox;
	private extra = new Map<string, Sandbox>();
	private file = join( dataDir(), 'sandboxes.json' );
	/** Called with each sandbox once it is up. */
	onReady: ( box: Sandbox ) => void = () => {};

	constructor() {
		this.main = this.wire( new Sandbox( SANDBOX_ID, 'Built-in sandbox', join( dataDir(), 'sandbox' ), PORT ) );
		for ( const saved of readJson<SavedSandbox[]>( this.file, [] ) ) {
			if ( isExtra( saved.id ) && saved.port > 0 ) {
				this.extra.set( saved.id, this.wire( new Sandbox( saved.id, saved.name, join( dataDir(), 'sandboxes', saved.id ), saved.port ) ) );
			}
		}
	}

	private wire( box: Sandbox ): Sandbox {
		box.onReady = () => this.onReady( box );
		return box;
	}

	private save(): void {
		writeJson( this.file, [ ...this.extra.values() ].map( ( b ): SavedSandbox => ( { id: b.id, name: b.name, port: b.port } ) ) );
	}

	get( id: string ): Sandbox | undefined {
		return SANDBOX_ID === id ? this.main : this.extra.get( id );
	}

	has( id: string ): boolean {
		return undefined !== this.get( id );
	}

	/** The built-in one first, then the others in the order they were added. */
	all(): Sandbox[] {
		return [ this.main, ...this.extra.values() ];
	}

	/** A new, empty WordPress, started at once. */
	async add( name: string ): Promise<Sandbox> {
		const clean = name.trim().replace( /\s+/g, ' ' ).slice( 0, 60 ) || `Sandbox ${ this.extra.size + 2 }`;
		const id = `sandbox-${ randomUUID().slice( 0, 8 ) }`;
		const port = await nextPort( PORT + 100, this.all().map( ( b ) => b.port ) );
		const box = this.wire( new Sandbox( id, clean, join( dataDir(), 'sandboxes', id ), port ) );
		this.extra.set( id, box );
		this.save();
		box.start();
		return box;
	}

	rename( id: string, name: string ): Sandbox {
		const box = this.extra.get( id );
		if ( ! box ) {
			throw new Error( 'The built-in sandbox keeps its name.' );
		}
		box.name = name.trim().replace( /\s+/g, ' ' ).slice( 0, 60 ) || box.name;
		this.save();
		return box;
	}

	/** Stops it and deletes its folder: its pages, pictures and database are gone. */
	async remove( id: string ): Promise<void> {
		const box = this.extra.get( id );
		if ( ! box ) {
			throw new Error( 'The built-in sandbox cannot be removed.' );
		}
		await box.stop();
		this.extra.delete( id );
		this.save();
		rmSync( box.root, { recursive: true, force: true } );
	}

	stopAll(): void {
		for ( const box of this.all() ) {
			void box.stop();
		}
	}
}

/** An added sandbox's id, as opposed to a saved site's (a UUID) or the built-in one. */
export const isExtra = ( id: string ) => /^sandbox-[0-9a-f]{8}$/.test( id );
