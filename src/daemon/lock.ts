import type { LockState } from '../shared/types';
import type { SiteApi } from './wp';

/** The site's mark lapses after three minutes; refreshed well inside that. */
const REFRESH_MS = 60_000;

/**
 * Holds a post's lock for as long as a turn runs: taken at once, refreshed every minute, lifted
 * when the turn ends. Best effort throughout — a site without a lock helper, or one that refuses,
 * never stops the turn. `first` is what the site said when the lock was taken.
 */
export function holdLock( api: SiteApi, postId: number ): { first: Promise<LockState | null>; release: () => Promise<void> } {
	const first = api.lock( postId, 'take' ).catch( () => null );
	const timer = setInterval( () => void api.lock( postId, 'take' ).catch( () => null ), REFRESH_MS );
	timer.unref();
	let released = false;
	return {
		first,
		release: async () => {
			if ( released ) {
				return;
			}
			released = true;
			clearInterval( timer );
			// Only after the take has answered, so a quick turn cannot lift the lock before it lands.
			if ( await first ) {
				await api.lock( postId, 'release' ).catch( () => null );
			}
		},
	};
}

/** What the author is told when the page is open in WordPress's editor while the agent works. */
export function editorNotice( state: LockState | null ): string {
	const editor = state?.editor;
	if ( ! editor ) {
		return '';
	}
	return editor.self
		? 'This page is open in the WordPress editor. It now says the agent is working and holds saving there; reload it when the agent is done, or saving it would undo the agent\'s changes.'
		: `${ editor.user } has this page open in the WordPress editor. They are told the agent is working on it, and saving there would overwrite its changes.`;
}
