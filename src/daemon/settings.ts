import { join } from 'node:path';
import type { AppSettings, ProviderId } from '../shared/types';
import { dataDir, readJson, writeJson } from './sessions';

export const PROVIDER_IDS: ProviderId[] = [ 'claude', 'codex', 'gemini', 'opencode' ];
export const INSTRUCTIONS_MAX = 8000;

const DEFAULTS: AppSettings = { provider: 'claude', models: {}, instructions: '' };

/** What is kept from whatever was saved or sent: known keys, right types, sane sizes. */
export function cleanSettings( given: unknown, base: AppSettings = DEFAULTS ): AppSettings {
	const g = ( given && 'object' === typeof given ? given : {} ) as Record<string, unknown>;
	const models: AppSettings[ 'models' ] = { ...base.models };
	if ( g.models && 'object' === typeof g.models ) {
		for ( const id of PROVIDER_IDS ) {
			const model = ( g.models as Record<string, unknown> )[ id ];
			if ( 'string' === typeof model ) {
				// A model name, never a flag: it is passed to a command line.
				const name = model.trim();
				if ( '' === name ) {
					delete models[ id ];
				} else if ( /^[\w][\w./:@-]{0,79}$/.test( name ) ) {
					models[ id ] = name;
				}
			}
		}
	}
	return {
		provider: PROVIDER_IDS.includes( g.provider as ProviderId ) ? g.provider as ProviderId : base.provider,
		models,
		instructions: 'string' === typeof g.instructions ? g.instructions.replace( /\r\n/g, '\n' ).trim().slice( 0, INSTRUCTIONS_MAX ) : base.instructions,
	};
}

/** The app's own settings, in settings.json beside the sessions. Nothing secret is kept here. */
export class SettingsStore {
	private file: string;
	private now: AppSettings | null = null;

	constructor( file = join( dataDir(), 'settings.json' ) ) {
		this.file = file;
	}

	get(): AppSettings {
		return ( this.now ??= cleanSettings( readJson<unknown>( this.file, {} ) ) );
	}

	/** Changes only what is given. */
	update( given: unknown ): AppSettings {
		this.now = cleanSettings( given, this.get() );
		writeJson( this.file, this.now );
		return this.now;
	}
}

/** The author's standing instructions as the agent is given them, or nothing. */
export function standing( instructions: string ): string {
	const text = instructions.trim();
	return text ? `<standing-instructions>\nThe author set these in the app's settings. They apply to every message, this one included. Follow them unless they would break one of your rules (writing only to this session's post, never publishing) or the message below says otherwise.\n\n${ text }\n</standing-instructions>` : '';
}
