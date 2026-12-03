import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { PageRef, PreviewInfo, Turn, VariantSet } from '../shared/types';
import { Icon } from './icons';
import { Pop } from './Switcher';
import { Variants } from './Variants';

const WIDTHS = [ [ 'Desktop', '100%', 'desktop_windows' ], [ 'Tablet', '782px', 'tablet_mac' ], [ 'Phone', '390px', 'smartphone' ] ] as const;

export function Preview( props: {
	info: PreviewInfo | null;
	error: string;
	nonce: number;
	turns: Turn[];
	busy: boolean;
	onReload: () => void;
	onUndo: ( turn: number ) => void;
	onPick: ( ref: PageRef ) => void;
	/** The session's page title, and what sits at either end of the bar. */
	title: string;
	lead?: ComponentChildren;
	actions?: ComponentChildren;
	/** Takes waiting to be chosen between: shown in place of the page until one is kept. */
	variants: VariantSet | null;
	/** The variant being written to the page right now, or 0. */
	keeping: number;
	onKeep: ( n: number ) => void;
	onDiscard: () => void;
} ) {
	const [ width, setWidth ] = useState<string>( '100%' );
	const [ canPick, setCanPick ] = useState( false );
	const [ picking, setPicking ] = useState( false );
	const [ showTurns, setShowTurns ] = useState( false );
	const frame = useRef<HTMLIFrameElement>( null );
	const { info } = props;
	const origin = info?.previewUrl ? new URL( info.previewUrl ).origin : '';

	// The page answers only if it carries the picker script. Until it says so, the button stays off.
	const tell = ( type: 'hello' | 'pick' | 'cancel' ) => {
		if ( origin ) {
			frame.current?.contentWindow?.postMessage( { source: 'blicks-design', type }, origin );
		}
	};
	useEffect( () => {
		setCanPick( false );
		setPicking( false );
		const onMessage = ( e: MessageEvent ) => {
			const d = e.data;
			if ( e.origin !== origin || e.source !== frame.current?.contentWindow || 'blicks-design-frame' !== d?.source ) {
				return;
			}
			if ( 'ready' === d.type ) {
				setCanPick( true );
			} else if ( 'picked' === d.type || 'cancelled' === d.type ) {
				setPicking( false );
				if ( 'picked' === d.type && d.ref && 'string' === typeof d.ref.id ) {
					props.onPick( { id: d.ref.id, block: String( d.ref.block ?? '' ), text: String( d.ref.text ?? '' ) } );
				}
			}
		};
		window.addEventListener( 'message', onMessage );
		return () => window.removeEventListener( 'message', onMessage );
	}, [ props.nonce, origin ] );
	return (
		<section class="bd-panel bd-preview" aria-label="Preview">
			<div class="bd-bar">
				{ props.lead }
				{ ! props.variants && <>
					<div class="bd-seg" role="group" aria-label="Preview width">
						{ WIDTHS.map( ( [ label, w, icon ] ) => (
							<button aria-label={ label } title={ label } aria-pressed={ w === width } onClick={ () => setWidth( w ) }><Icon name={ icon } /></button>
						) ) }
					</div>
					<button class={ `bd-btn is-icon ${ picking ? 'is-on' : 'is-quiet' }` } aria-pressed={ picking } disabled={ ! canPick }
						aria-label="Point at a block" title={ canPick ? 'Point at a block to refer to it in your message' : 'This site\'s preview cannot be pointed at yet' }
						onClick={ () => {
							tell( picking ? 'cancel' : 'pick' );
							setPicking( ! picking );
						} }><Icon name="arrow_selector_tool" /></button>
					<button class="bd-btn is-quiet is-icon" aria-label="Reload the preview" title="Reload the preview" onClick={ props.onReload }><Icon name="refresh" /></button>
				</> }
				<span class="bd-bar-title" title={ props.variants ? props.variants.prompt : props.title }>{ props.variants ? `${ props.variants.options.length } variants · ${ props.variants.prompt }` : props.title }</span>
				{ props.variants && <button class="bd-btn is-quiet is-sm" disabled={ props.busy || props.keeping > 0 } title="Throw all the variants away and keep the page as it is" onClick={ props.onDiscard }>Discard all</button> }
				{ props.busy
					? <span class="bd-badge" role="status">Building</span>
					: info && ! info.previewUrl && <span class="bd-badge is-warn">No inline preview</span> }
				<button class={ `bd-btn is-icon ${ showTurns ? 'is-on' : 'is-quiet' }` } data-pop-toggle aria-haspopup="dialog" aria-expanded={ showTurns }
					aria-label="Turns and undo" title="Turns and undo" onClick={ () => setShowTurns( ! showTurns ) }><Icon name="history" /></button>
				{ info && <a class="bd-btn is-quiet is-icon" href={ info.draftUrl } target="_blank" rel="noreferrer" aria-label="Open the draft in a new tab" title="Open the draft in a new tab"><Icon name="open_in_new" /></a> }
				{ props.actions }
			</div>
			{ props.variants
				? <Variants set={ props.variants } busy={ props.busy || props.keeping > 0 } keeping={ props.keeping } onKeep={ props.onKeep } onDiscard={ props.onDiscard } />
				: (
				<div class={ `bd-stage${ '100%' === width ? '' : ' is-device' }` }>
					{ props.error && <div class="bd-fallback"><b>Preview unavailable</b><p>{ props.error }</p></div> }
					{ info?.previewUrl && (
						// The key remounts the frame after each write, which is the reload.
						<iframe key={ props.nonce } ref={ frame } title="Draft preview" src={ info.previewUrl } style={ { width } } onLoad={ () => tell( 'hello' ) } />
					) }
					{ info && ! info.previewUrl && (
						<div class="bd-fallback">
							<b>No inline preview on this site</b>
							<p>This site's Blicks cannot hand out draft preview links yet, so a draft cannot load here. Update Blicks, or copy <code>wp/mu-plugins/blicks-design-preview.php</code> from this app into the site's <code>wp-content/mu-plugins/</code>, then Reload.</p>
							<a class="bd-btn" href={ info.draftUrl } target="_blank" rel="noreferrer"><Icon name="open_in_new" />Open draft in browser</a>
						</div>
					) }
				</div>
				) }
			{ showTurns && (
				<Pop label="Turns" side="right" onClose={ () => setShowTurns( false ) }>
					<div class="bd-pop-list bd-turns">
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
				</Pop>
			) }
		</section>
	);
}
