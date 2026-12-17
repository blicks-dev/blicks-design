import { useState } from 'preact/hooks';
import type { Site } from '../shared/types';
import { api } from './api';
import { boxHint } from './title';

/** Asks the app to read the state again, now rather than at its next poll. */
export const refreshSoon = (): void => void window.dispatchEvent( new Event( 'bd-refresh' ) );

/**
 * Start, for a sandbox that sits stopped, or Try again, for one that failed. Nothing while it
 * is starting or up. A sandbox never started is set up by its first start.
 */
export function StartBox( { site, onError }: { site: Site; onError?: ( message: string ) => void } ) {
	const [ busy, setBusy ] = useState( false );
	const box = site.sandbox;
	if ( ! box || ( 'stopped' !== box.status && 'error' !== box.status ) ) {
		return null;
	}
	const label = 'error' === box.status ? 'Try again' : false === box.installed ? 'Set up' : 'Start';
	return (
		<button class={ `bd-btn is-sm${ 'error' === box.status ? ' is-danger' : '' }` } disabled={ busy } title={ boxHint( box ) }
			onClick={ ( e ) => {
				e.stopPropagation();
				setBusy( true );
				void api.startSandbox( site.id ).then( refreshSoon, ( err ) => onError?.( ( err as Error ).message ) ).finally( () => setBusy( false ) );
			} }>{ busy ? 'Starting…' : label }</button>
	);
}
