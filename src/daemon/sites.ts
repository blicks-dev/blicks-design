import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Site } from '../shared/types';
import { dataDir, readJson, writeJson } from './sessions';

const SERVICE = 'Blicks Design';
// The app's first name. A site saved back then still has its password under it.
const OLD_SERVICE = 'Blicks Chat';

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

	/** Signs a saved site in again, under the same id so its chats stay with it: new kind, account and password. */
	replace( id: string, input: Omit<Site, 'id'>, password: string ): Site {
		const site: Site = { ...input, id, url: input.url.replace( /\/+$/, '' ) };
		execFileSync( 'security', [ 'add-generic-password', '-U', '-s', SERVICE, '-a', id, '-w', password ] );
		writeJson( this.file, this.list().map( ( s ) => s.id === id ? site : s ) );
		return site;
	}

	/** Changes what is saved about a site; its password stays where it is. */
	update( id: string, patch: Partial<Omit<Site, 'id'>> ): void {
		writeJson( this.file, this.list().map( ( s ) => s.id === id ? { ...s, ...patch } : s ) );
	}

	remove( id: string ): void {
		for ( const service of [ SERVICE, OLD_SERVICE ] ) {
			try {
				execFileSync( 'security', [ 'delete-generic-password', '-s', service, '-a', id ], { stdio: 'ignore' } );
			} catch {
				// Not in the Keychain under that name; the list entry still has to go.
			}
		}
		writeJson( this.file, this.list().filter( ( s ) => s.id !== id ) );
	}

	/** Replaces only the stored secret, as when a site's sign-in is renewed. */
	setPassword( id: string, password: string ): void {
		execFileSync( 'security', [ 'add-generic-password', '-U', '-s', SERVICE, '-a', id, '-w', password ] );
	}

	password( id: string ): string {
		const read = ( service: string ) => execFileSync( 'security', [ 'find-generic-password', '-s', service, '-a', id, '-w' ], { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] } ).replace( /\n$/, '' );
		try {
			return read( SERVICE );
		} catch {
			return read( OLD_SERVICE );
		}
	}
}
