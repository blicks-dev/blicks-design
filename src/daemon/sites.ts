import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Site } from '../shared/types';
import { dataDir, readJson, writeJson } from './sessions';

const SERVICE = 'Blicks Chat';

/**
 * Saved sites. Name, URL and username sit in sites.json; the application password goes to the
 * macOS Keychain and never to disk.
 */
export class SiteStore {
	private file: string;

	constructor() {
		mkdirSync( dataDir(), { recursive: true } );
		this.file = join( dataDir(), 'sites.json' );
	}

	list(): Site[] {
		return readJson<Site[]>( this.file, [] );
	}

	get( id: string ): Site | null {
		return this.list().find( ( s ) => s.id === id ) ?? null;
	}

	add( input: Omit<Site, 'id'>, password: string ): Site {
		const site: Site = { id: randomUUID(), ...input, url: input.url.replace( /\/+$/, '' ) };
		execFileSync( 'security', [ 'add-generic-password', '-U', '-s', SERVICE, '-a', site.id, '-w', password ] );
		writeJson( this.file, [ ...this.list(), site ] );
		return site;
	}

	remove( id: string ): void {
		try {
			execFileSync( 'security', [ 'delete-generic-password', '-s', SERVICE, '-a', id ], { stdio: 'ignore' } );
		} catch {
			// Already gone from the Keychain; the list entry still has to go.
		}
		writeJson( this.file, this.list().filter( ( s ) => s.id !== id ) );
	}

	password( id: string ): string {
		return execFileSync( 'security', [ 'find-generic-password', '-s', SERVICE, '-a', id, '-w' ], { encoding: 'utf8' } ).replace( /\n$/, '' );
	}
}

export function basicAuth( username: string, password: string ): string {
	return 'Basic ' + Buffer.from( `${ username }:${ password }` ).toString( 'base64' );
}
