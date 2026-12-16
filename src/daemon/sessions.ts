import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Session, SessionSummary } from '../shared/types';

/** Where everything the app keeps lives. Overridable so tests never touch the real folder. */
export function dataDir(): string {
	return process.env.BLICKS_DESIGN_HOME || join( homedir(), 'Library', 'Application Support', 'Blicks Design' );
}

export function writeJson( file: string, value: unknown ): void {
	// Write-then-rename: a crash mid-write must not leave half a session behind.
	const tmp = `${ file }.tmp`;
	writeFileSync( tmp, JSON.stringify( value, null, '\t' ), { mode: 0o600 } );
	renameSync( tmp, file );
}

export function readJson<T>( file: string, fallback: T ): T {
	try {
		return JSON.parse( readFileSync( file, 'utf8' ) ) as T;
	} catch {
		return fallback;
	}
}

export class SessionStore {
	private root: string;

	constructor( root = join( dataDir(), 'sessions' ) ) {
		this.root = root;
		mkdirSync( root, { recursive: true } );
	}

	/** The folder the agent works in: spec files and attachments, nothing else. */
	workDir( id: string ): string {
		const dir = join( this.root, id, 'work' );
		mkdirSync( dir, { recursive: true } );
		return dir;
	}

	create( input: Pick<Session, 'siteId' | 'postId' | 'restBase' | 'title'> & Pick<Partial<Session>, 'restId' | 'slug' | 'liveId' | 'base' | 'parentId' | 'brief'> ): Session {
		const now = new Date().toISOString();
		const session: Session = { id: randomUUID(), ...input, items: [], turns: [], createdAt: now, updatedAt: now };
		mkdirSync( join( this.root, session.id ), { recursive: true } );
		this.save( session );
		return session;
	}

	get( id: string ): Session | null {
		if ( ! /^[0-9a-f-]{36}$/.test( id ) ) {
			return null;
		}
		const file = join( this.root, id, 'session.json' );
		return existsSync( file ) ? readJson<Session | null>( file, null ) : null;
	}

	save( session: Session ): void {
		session.updatedAt = new Date().toISOString();
		writeJson( join( this.root, session.id, 'session.json' ), session );
	}

	list(): SessionSummary[] {
		return readdirSync( this.root )
			.map( ( id ) => this.get( id ) )
			.filter( ( s ): s is Session => null !== s )
			.sort( ( a, b ) => b.updatedAt.localeCompare( a.updatedAt ) )
			.map( ( s ) => ( { id: s.id, siteId: s.siteId, postId: s.postId, restBase: s.restBase, title: s.title, updatedAt: s.updatedAt, turns: s.turns.length, ...( s.restId ? { restId: s.restId } : {} ), ...( s.parentId ? { parentId: s.parentId } : {} ) } ) );
	}

	/** Forgets a chat: its conversation and its working folder. */
	remove( id: string ): void {
		if ( /^[\w-]+$/.test( id ) ) {
			rmSync( join( this.root, id ), { recursive: true, force: true } );
		}
	}
}
