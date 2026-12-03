// Builds the daemon (dist/daemon.mjs) and the UI (dist/ui/). With --watch it rebuilds on change
// and keeps the daemon running, restarting it whenever its bundle is rewritten.
import { build, context } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const watch = process.argv.includes( '--watch' );
const at = ( ...p ) => join( root, ...p );

mkdirSync( at( 'dist', 'ui' ), { recursive: true } );
const copy = () => {
	cpSync( at( 'static', 'index.html' ), at( 'dist', 'ui', 'index.html' ) );
	cpSync( at( 'static', 'app.css' ), at( 'dist', 'ui', 'app.css' ) );
};

let child = null;
const restart = () => {
	child?.kill();
	child = spawn( process.execPath, [ at( 'dist', 'daemon.mjs' ) ], { stdio: 'inherit' } );
};

const daemon = {
	entryPoints: [ at( 'src', 'daemon', 'server.ts' ) ],
	outfile: at( 'dist', 'daemon.mjs' ),
	bundle: true, platform: 'node', format: 'esm', target: 'node22',
	// The SDK ships its own CLI binary beside its entry file; bundling it would lose that. zod stays
	// outside with it, so the tool schemas the SDK reads are made by the copy it uses itself.
	external: [ '@anthropic-ai/claude-agent-sdk', 'playwright-core', 'zod' ],
	plugins: watch ? [ { name: 'restart', setup: ( b ) => b.onEnd( ( r ) => { if ( ! r.errors.length ) { copy(); restart(); } } ) } ] : [],
};
const ui = {
	entryPoints: [ at( 'src', 'ui', 'main.tsx' ) ],
	outfile: at( 'dist', 'ui', 'app.js' ),
	bundle: true, format: 'esm', target: 'es2022', sourcemap: true, minify: ! watch,
	jsx: 'automatic', jsxImportSource: 'preact',
	plugins: watch ? [ { name: 'copy', setup: ( b ) => b.onEnd( copy ) } ] : [],
};

if ( watch ) {
	await Promise.all( [ ( await context( daemon ) ).watch(), ( await context( ui ) ).watch() ] );
	process.on( 'SIGINT', () => { child?.kill(); process.exit( 0 ); } );
} else {
	await Promise.all( [ build( daemon ), build( ui ) ] );
	copy();
}
