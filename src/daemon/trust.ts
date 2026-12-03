import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as tls from 'node:tls';

/**
 * Local sites (lerd, Caddy) serve certificates from a private CA. A shell usually exports
 * NODE_EXTRA_CA_CERTS for that, but an app that launches the daemon does not read the shell's
 * profile — and the variable is only honoured at process start. So when it is missing and a CA
 * bundle is known, the daemon starts itself again with it set; Claude Code, which the daemon
 * spawns, inherits it too. Returns true when this process is only the relay.
 */
export function relaunchWithTrust(): boolean {
	if ( process.env.NODE_EXTRA_CA_CERTS ) {
		return false;
	}
	const bundle = [ process.env.BLICKS_DESIGN_CA, join( homedir(), '.caddy-ca-bundle.crt' ) ].find( ( f ) => f && existsSync( f ) );
	if ( ! bundle ) {
		return false;
	}
	const child = spawn( process.execPath, process.argv.slice( 1 ), { stdio: 'inherit', env: { ...process.env, NODE_EXTRA_CA_CERTS: bundle } } );
	for ( const signal of [ 'SIGINT', 'SIGTERM' ] as const ) {
		process.on( signal, () => child.kill( signal ) );
	}
	child.on( 'exit', ( code ) => process.exit( code ?? 0 ) );
	return true;
}

/** Also trust the macOS Keychain's CAs, on a Node new enough to read them. */
export function trustSystemCas(): void {
	const api = tls as unknown as { getCACertificates?: ( type: string ) => string[]; setDefaultCACertificates?: ( certs: string[] ) => void };
	try {
		if ( api.getCACertificates && api.setDefaultCACertificates ) {
			api.setDefaultCACertificates( [ ...new Set( [ ...api.getCACertificates( 'default' ), ...api.getCACertificates( 'system' ) ] ) ] );
		}
	} catch {
		// Older Node, or no readable store: the bundle above is the fallback.
	}
}
