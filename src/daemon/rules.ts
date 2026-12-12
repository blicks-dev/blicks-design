import { join } from 'node:path';
import { buildsBlicks, tripTemplate, type Session, type Site } from '../shared/types';
import { hasKits } from './catalog';

/** The agent's instruction sets, each a list of files in `agent/`. */
export const RULE_FILES = {
	blicks: [ 'CLAUDE.md', join( 'references', 'spec.md' ), join( 'references', 'mapping.md' ) ],
	connect: [ join( 'connect', 'CLAUDE.md' ) ],
	kits: [ join( 'references', 'kits.md' ) ],
	template: [ join( 'references', 'trip-template.md' ) ],
} as const;

export type RuleSet = keyof typeof RULE_FILES;

/**
 * Which sets a session's agent reads: Blicks' rules (or Connect's), Kits' trip-page guide on a
 * site with Blicks Kits, and the trip template rules in Trip template mode only.
 */
export function ruleSets( site: Pick<Site, 'kind' | 'blicks'>, catalog: string | null | undefined, session?: Session ): RuleSet[] {
	const blicks = buildsBlicks( site, session );
	return [
		blicks ? 'blicks' : 'connect',
		...( blicks && hasKits( catalog ) ? [ 'kits' as const ] : [] ),
		...( session && tripTemplate( session ) ? [ 'template' as const ] : [] ),
	];
}
