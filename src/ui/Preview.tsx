import { useState } from 'preact/hooks';
import type { PreviewInfo, Turn } from '../shared/types';

const WIDTHS = [ [ 'Desktop', '100%' ], [ 'Tablet', '782px' ], [ 'Phone', '390px' ] ] as const;

export function Preview( props: {
	info: PreviewInfo | null;
	error: string;
	nonce: number;
	turns: Turn[];
	busy: boolean;
	onReload: () => void;
	onUndo: ( turn: number ) => void;
} ) {
	const [ width, setWidth ] = useState<string>( '100%' );
	const { info } = props;
	return (
		<section class="bd-preview" aria-label="Preview">
			<div class="bd-bar">
				{ WIDTHS.map( ( [ label, w ] ) => (
					<button class={ w === width ? 'on' : '' } onClick={ () => setWidth( w ) }>{ label }</button>
				) ) }
				<button onClick={ props.onReload }>Reload</button>
				<span class="bd-grow" />
				{ info && <span class={ `bd-tag ${ info.previewUrl ? 'ok' : 'warn' }` }>{ info.previewUrl ? 'Live draft' : 'Preview helper missing' }</span> }
				{ info && <a class="bd-btn" href={ info.draftUrl } target="_blank" rel="noreferrer">Open draft</a> }
			</div>
			<div class="bd-stage">
				{ props.error && <div class="bd-fallback"><b>Preview unavailable</b><p>{ props.error }</p></div> }
				{ info?.previewUrl && (
					// The key remounts the frame after each write, which is the reload.
					<iframe key={ props.nonce } title="Draft preview" src={ info.previewUrl } style={ { width } } />
				) }
				{ info && ! info.previewUrl && (
					<div class="bd-fallback">
						<b>No inline preview on this site</b>
						<p>This site's Blicks cannot hand out draft preview links yet, so a draft cannot load here. Update Blicks, or copy <code>wp/mu-plugins/blicks-design-preview.php</code> from this app into the site's <code>wp-content/mu-plugins/</code>, then Reload.</p>
						<a class="bd-btn pri" href={ info.draftUrl } target="_blank" rel="noreferrer">Open draft in browser</a>
					</div>
				) }
			</div>
			<div class="bd-turns">
				<h3>Turns</h3>
				{ 0 === props.turns.length && <p class="bd-note">Nothing written yet.</p> }
				{ [ ...props.turns ].reverse().map( ( turn ) => (
					<div class={ `bd-turn ${ turn.undone ? 'is-undone' : '' }` }>
						<div class="bd-grow">
							<span>{ turn.n } · { turn.prompt.slice( 0, 70 ) }</span>
							<small>{ turn.blockCount } blocks{ turn.seconds ? ` · ${ turn.seconds }s` : '' } · before: rev { turn.revisionId }{ turn.undone ? ' · undone' : '' }</small>
						</div>
						<button disabled={ props.busy || turn.undone || ! turn.revisionId } onClick={ () => props.onUndo( turn.n ) }>Undo</button>
					</div>
				) ) }
			</div>
		</section>
	);
}
