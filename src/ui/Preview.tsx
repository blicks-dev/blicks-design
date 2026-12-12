import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { PageRef, PreviewInfo, TextEdit, Turn, VariantSet } from '../shared/types';
import { Icon } from './icons';
import { Pop } from './Switcher';
import { Variants } from './Variants';
import { inShell, onCommand, post } from './shell';

const WIDTHS = [ [ 'Desktop', '100%', 'desktop_windows' ], [ 'Tablet', '782px', 'tablet_mac' ], [ 'Phone', '390px', 'smartphone' ] ] as const;

export function Preview( props: {
	info: PreviewInfo | null;
	error: string;
	nonce: number;
	turns: Turn[];
	busy: boolean;
	onReload: () => void;
	/** Opens the site setup, for a site that was added without Blicks Connect. */
	onSetup?: () => void;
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
	/** Wording changed in the page and not saved yet. */
	edits: TextEdit[];
	savingEdits: boolean;
	onEdit: ( edit: TextEdit ) => void;
	onLocked: () => void;
	onKeepEdits: () => void;
	onDiscardEdits: () => void;
} ) {
	const [ width, setWidth ] = useState<string>( '100%' );
	const [ canPick, setCanPick ] = useState( false );
	const [ canEdit, setCanEdit ] = useState( false );
	const [ mode, setMode ] = useState<'' | 'pick' | 'edit'>( '' );
	const picking = 'pick' === mode;
	const [ showTurns, setShowTurns ] = useState( false );
	const frame = useRef<HTMLIFrameElement>( null );
	const { info } = props;
	const origin = info?.previewUrl ? new URL( info.previewUrl ).origin : '';

	// The page answers only if it carries the picker script. Until it says so, the button stays off.
	const tell = ( type: 'hello' | 'pick' | 'edit' | 'cancel' | 'preview' | 'revert', extra: Record<string, string> = {} ) => {
		if ( origin ) {
			frame.current?.contentWindow?.postMessage( { ...extra, source: 'blicks-design', type }, origin );
		}
	};
	const toggle = ( next: 'pick' | 'edit' ) => {
		tell( mode === next ? 'cancel' : next );
		setMode( mode === next ? '' : next );
	};
	// The page shows every unsaved wording: after a reload, and when the fast model suggests one.
	useEffect( () => {
		if ( canEdit ) {
			props.edits.forEach( ( e ) => tell( 'preview', { id: e.id, text: e.text } ) );
		}
	}, [ props.edits, canEdit ] );
	useEffect( () => {
		setCanPick( false );
		setCanEdit( false );
		setMode( '' );
		const onMessage = ( e: MessageEvent ) => {
			const d = e.data;
			if ( e.origin !== origin || e.source !== frame.current?.contentWindow || 'blicks-design-frame' !== d?.source ) {
				return;
			}
			const text = ( value: unknown ) => String( value ?? '' ).slice( 0, 2000 );
			if ( 'ready' === d.type ) {
				setCanPick( true );
				setCanEdit( Array.isArray( d.can ) && d.can.includes( 'edit' ) );
			} else if ( 'edited' === d.type && d.ref && 'string' === typeof d.ref.id ) {
				props.onEdit( { id: d.ref.id, block: text( d.ref.block ), before: text( d.ref.before ), text: text( d.ref.text ) } );
			} else if ( 'locked' === d.type ) {
				props.onLocked();
			} else if ( 'picked' === d.type || 'cancelled' === d.type ) {
				setMode( '' );
				if ( 'picked' === d.type && d.ref && 'string' === typeof d.ref.id ) {
					props.onPick( { id: d.ref.id, block: String( d.ref.block ?? '' ), text: String( d.ref.text ?? '' ) } );
				}
			}
		};
		window.addEventListener( 'message', onMessage );
		return () => window.removeEventListener( 'message', onMessage );
	}, [ props.nonce, origin ] );

	// The Mac app draws these controls in its toolbar: tell it their state, and take its clicks.
	useEffect( () => {
		post( { t: 'preview', width, mode, canPick, canEdit, turns: showTurns, draftUrl: info?.draftUrl ?? '', with: info?.with ?? [] } );
	}, [ width, mode, canPick, canEdit, showTurns, info?.draftUrl, ( info?.with ?? [] ).join() ] );
	const command = useRef<( cmd: string, arg?: string ) => void>( () => {} );
	command.current = ( cmd, arg = '' ) => {
		switch ( cmd ) {
			case 'width':
				return WIDTHS.some( ( [ , w ] ) => w === arg ) && setWidth( arg );
			case 'pick':
				return canPick && ! props.variants && toggle( 'pick' );
			case 'edit':
				return canEdit && ! props.variants && toggle( 'edit' );
			case 'reload':
				return props.onReload();
			case 'turns':
				return setShowTurns( ( was ) => ! was );
			case 'draft':
				return info?.draftUrl && post( { t: 'open', url: info.draftUrl } );
		}
	};
	useEffect( () => onCommand( ( c ) => command.current( c.cmd, c.arg ) ), [] );

	return (
		<section class="bd-panel bd-preview" aria-label="Preview">
			<div class="bd-bar">
				{ props.lead }
				{ ! props.variants && <>
					<div class="bd-seg bd-dup" role="group" aria-label="Preview width">
						{ WIDTHS.map( ( [ label, w, icon ] ) => (
							<button aria-label={ label } title={ label } aria-pressed={ w === width } onClick={ () => setWidth( w ) }><Icon name={ icon } /></button>
						) ) }
					</div>
					<button class={ `bd-btn bd-dup is-icon ${ picking ? 'is-on' : 'is-quiet' }` } aria-pressed={ picking } disabled={ ! canPick }
						aria-label="Point at a block" title={ canPick ? 'Point at a block to refer to it in your message' : 'This site\'s preview cannot be pointed at yet' }
						onClick={ () => toggle( 'pick' ) }><Icon name="arrow_selector_tool" /></button>
					<button class={ `bd-btn bd-dup is-icon ${ 'edit' === mode ? 'is-on' : 'is-quiet' }` } aria-pressed={ 'edit' === mode } disabled={ ! canEdit }
						aria-label="Edit text in the page" title={ canEdit ? 'Edit text in the page: click a heading, paragraph, list item or button and type. Double-click works too.' : 'This site\'s preview cannot be edited in place yet' }
						onClick={ () => toggle( 'edit' ) }><Icon name="text_fields" /></button>
					<button class="bd-btn bd-dup is-quiet is-icon" aria-label="Reload the preview" title="Reload the preview" onClick={ props.onReload }><Icon name="refresh" /></button>
				</> }
				<span class="bd-bar-title" title={ props.variants ? props.variants.prompt : props.title }>{ props.variants ? `${ props.variants.options.length } variants · ${ props.variants.prompt }` : props.title }</span>
				{ ! props.variants && props.edits.length > 0 && <>
					<span class="bd-badge is-warn" role="status">{ props.edits.length } unsaved { 1 === props.edits.length ? 'edit' : 'edits' }</span>
					<button class="bd-btn is-quiet is-sm" disabled={ props.savingEdits } title="Put the page's wording back as it was" onClick={ () => {
						tell( 'revert' );
						props.onDiscardEdits();
					} }>Discard</button>
					<button class="bd-btn is-primary is-sm" disabled={ props.busy || props.savingEdits } title="Save this wording to the page. One undo step." onClick={ props.onKeepEdits }>
						{ props.savingEdits ? <Icon name="progress_activity" small spin /> : <Icon name="check" small /> }Keep
					</button>
				</> }
				{ props.variants && <button class="bd-btn is-quiet is-sm" disabled={ props.busy || props.keeping > 0 } title="Throw all the variants away and keep the page as it is" onClick={ props.onDiscard }>Discard all</button> }
				{ props.busy
					? <span class="bd-badge" role="status">Building</span>
					: info && ! info.previewUrl && <span class="bd-badge is-warn">No inline preview</span> }
				<button class={ `bd-btn bd-dup is-icon ${ showTurns ? 'is-on' : 'is-quiet' }` } data-pop-toggle aria-haspopup="dialog" aria-expanded={ showTurns }
					aria-label="Turns and undo" title="Turns and undo" onClick={ () => setShowTurns( ! showTurns ) }><Icon name="history" /></button>
				{ info && <a class="bd-btn bd-dup is-quiet is-icon" href={ info.draftUrl } target="_blank" rel="noreferrer" aria-label="Open the draft in a new tab" title="Open the draft in a new tab"><Icon name="open_in_new" /></a> }
				{ ! inShell && props.actions }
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
						<div class="bd-fallback bd-setup-need">
							<b>The live preview needs Blicks Connect</b>
							<p>This site was added without it, so drafts cannot show here. Setting it up takes about 3 minutes, and this chat keeps its page.</p>
							<ol class="bd-setup-todo">
								<li><span>Install and activate Blicks Connect on the site.</span></li>
								<li><span>Add a connection for Blicks Design there.</span></li>
								<li><span>Paste its username and password here.</span></li>
							</ol>
							<div class="bd-actions">
								<a class="bd-btn is-quiet" href={ info.draftUrl } target="_blank" rel="noreferrer"><Icon name="open_in_new" />Open the draft in WordPress</a>
								{ props.onSetup && <button class="bd-btn is-primary" onClick={ props.onSetup }>Set up Blicks Connect</button> }
							</div>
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
								<span class="bd-caption">{ turn.blockCount } blocks{ turn.seconds ? ` · ${ turn.seconds }s` : '' } · before: { turn.snapshot ? 'kept copy' : `revision ${ turn.revisionId }` }{ turn.undone ? ' · undone' : '' }</span>
							</div>
							<button class="bd-btn is-quiet is-sm" disabled={ props.busy || turn.undone || ( ! turn.revisionId && ! turn.snapshot ) } onClick={ () => props.onUndo( turn.n ) }>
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
