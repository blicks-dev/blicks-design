import { useState } from 'preact/hooks';
import type { PreviewInfo, Turn } from '../shared/types';
import { Icon } from './icons';

const WIDTHS = [ [ 'Desktop', '100%', 'desktop_windows' ], [ 'Tablet', '782px', 'tablet_mac' ], [ 'Phone', '390px', 'smartphone' ] ] as const;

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
		<section class="bd-panel" aria-label="Preview">
			<div class="bd-bar">
				<div class="bd-seg" role="group" aria-label="Preview width">
					{ WIDTHS.map( ( [ label, w, icon ] ) => (
						<button aria-label={ label } title={ label } aria-pressed={ w === width } onClick={ () => setWidth( w ) }><Icon name={ icon } /></button>
					) ) }
				</div>
				<button class="bd-btn is-quiet is-icon" aria-label="Reload the preview" title="Reload the preview" onClick={ props.onReload }><Icon name="refresh" /></button>
				<span class="bd-grow" />
				{ info && <span class={ `bd-badge ${ info.previewUrl ? 'is-ok' : 'is-warn' }` }>{ info.previewUrl ? 'Live draft' : 'No inline preview' }</span> }
				{ info && <a class="bd-btn is-quiet is-sm" href={ info.draftUrl } target="_blank" rel="noreferrer"><Icon name="open_in_new" small />Open draft</a> }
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
						<a class="bd-btn" href={ info.draftUrl } target="_blank" rel="noreferrer"><Icon name="open_in_new" />Open draft in browser</a>
					</div>
				) }
			</div>
			<div class="bd-turns">
				<div class="bd-turns-head"><h3 class="bd-micro">Turns</h3></div>
				{ 0 === props.turns.length && <p class="bd-note">Nothing written yet. Each write the agent makes shows here, with an undo.</p> }
				{ [ ...props.turns ].reverse().map( ( turn ) => (
					<div class={ `bd-turn ${ turn.undone ? 'is-undone' : '' }` }>
						<span class="bd-turn-n">{ turn.n }</span>
						<div class="bd-turn-text">
							<span title={ turn.prompt }>{ turn.prompt }</span>
							<span class="bd-caption">{ turn.blockCount } blocks{ turn.seconds ? ` · ${ turn.seconds }s` : '' } · before: revision { turn.revisionId }{ turn.undone ? ' · undone' : '' }</span>
						</div>
						<button class="bd-btn is-quiet is-sm" disabled={ props.busy || turn.undone || ! turn.revisionId } onClick={ () => props.onUndo( turn.n ) }>
							<Icon name="undo" small />Undo
						</button>
					</div>
				) ) }
			</div>
		</section>
	);
}
