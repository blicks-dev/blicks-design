import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ThemeChange, ThemeState } from '../shared/types';
import { Icon } from './icons';
import { Dialog } from './Dialogs';

/** The panel's tabs, each with its icon and the one line that says what it is for. */
const TABS = [
	[ 'styles', 'Styles', 'palette', 'Colours, fonts and the design language every page uses. Click one to change it.' ],
	[ 'pages', 'Pages', 'web', 'Which layout each kind of page uses: the home page, posts, search results, 404. Change one, or add one the theme lacks.' ],
	[ 'parts', 'Parts', 'view_day', 'The header, footer and saved sections that repeat on every page. Say what to change: the agent gives that part a chat of its own, starting with what you asked.' ],
	[ 'menus', 'Menus', 'menu', 'The links in the header and footer. Menus have no draft: a change goes live, so it is asked first.' ],
	[ 'looks', 'Looks', 'style', 'Saved sets of colours, fonts and design language. Try one on every page; nothing is live until you publish.' ],
] as const;
type Tab = typeof TABS[ number ][ 0 ];

/** What removing a chat throws away and what it keeps. */
export const removeChatNote = ( part: boolean ) => part ? 'Its draft is thrown away. What is live on the site stays as it is.' : 'The page stays on the site as it is now; only the conversation goes.';

/** The page chips of a theme preview: which real page of the site the draft theme is shown on. */
export const CHIPS = [ [ 'home', 'Home' ], [ 'post', 'A post' ], [ '404', '404' ] ] as const;
export type Chip = typeof CHIPS[ number ][ 0 ];

/** How long ago, said short: `2 h ago`. */
const ago = ( at: string ) => {
	const min = Math.max( 0, Math.round( ( Date.now() - Date.parse( at ) ) / 60000 ) );
	return min < 1 ? 'just now' : min < 60 ? `${ min } min ago` : min < 1440 ? `${ Math.round( min / 60 ) } h ago` : `${ Math.round( min / 1440 ) } d ago`;
};

/** An inline question, in place of a browser dialog: what happens, and the two answers. */
export function Ask( props: { warn?: boolean; title: string; children: preact.ComponentChildren; yes: string; no: string; danger?: boolean; onYes: () => void; onNo: () => void } ) {
	return (
		<div class="bd-ask" role="alertdialog" aria-label={ props.title }>
			<p>
				{ props.warn ? <span class="bd-ask-warn"><Icon name="warning" small />{ props.title }</span> : <b>{ props.title } </b> }
				{ props.children }
			</p>
			<div class="bd-ask-row">
				<button class={ `bd-btn is-sm ${ props.danger ? 'is-danger' : 'is-primary' }` } onClick={ props.onYes }>{ props.yes }</button>
				<button class="bd-btn is-sm" onClick={ props.onNo }>{ props.no }</button>
			</div>
		</div>
	);
}

/**
 * The theme chat's panel, above the conversation: what the site's theme holds now, with the draft
 * applied. Reading it is free; changing it is a message to the agent, or a look tried on.
 */
export function ThemePanel( props: {
	state: ThemeState | null;
	error: string;
	busy: boolean;
	onAsk: ( text: string ) => void;
	onLook: ( id: string ) => void;
	onPart: ( id: string, title: string ) => void;
	/** Turns on Blicks' Sync with Global Styles, after asking. */
	onSync: () => void;
	/** Sends a message to the theme agent straight away. */
	onSend: ( text: string ) => void;
	/** Arms a live menu change for the next message: the author confirmed it here. */
	onMenu: ( text: string ) => void;
	/** Template part ids that already have a chat, with when it was last used. */
	partChats: Record<string, string>;
	/** The look tried on and not kept yet, if any. */
	trying: { id: string; name: string } | null;
	onKeepLook: () => void;
	onUndoLook: () => void;
	/** The site's address, for links into its Site Editor. */
	siteUrl: string;
} ) {
	const [ tab, setTab ] = useState<Tab>( 'styles' );
	// A tab opens the panel over the chat; the same tab, a click outside or Escape folds it.
	const [ open, setOpen ] = useState( false );
	/** The question waiting on an answer: a live menu change, or a look over draft changes. */
	const [ asking, setAsking ] = useState<{ kind: 'menu'; title: string } | { kind: 'look'; id: string; name: string } | null>( null );
	const root = useRef<HTMLElement>( null );
	const tabs = useRef<HTMLDivElement>( null );
	const timer = useRef( 0 );
	const askingNow = useRef( false );
	askingNow.current = null !== asking;
	const show = ( id?: Tab ) => {
		clearTimeout( timer.current );
		id && setTab( id );
		setOpen( true );
	};
	const hide = () => {
		clearTimeout( timer.current );
		setOpen( false );
	};
	// A click anywhere outside the panel folds it, unless a question there waits on an answer.
	useEffect( () => {
		if ( ! open ) {
			return;
		}
		const away = ( e: PointerEvent ) => {
			! askingNow.current && ! root.current?.contains( e.target as Node ) && setOpen( false );
		};
		document.addEventListener( 'pointerdown', away );
		return () => document.removeEventListener( 'pointerdown', away );
	}, [ open ] );
	/** The sliding thumb under the tab pills: where the chosen tab is. */
	const [ thumb, setThumb ] = useState<{ x: number; w: number } | null>( null );
	useLayoutEffect( () => {
		const measure = () => {
			const on = tabs.current?.querySelector<HTMLElement>( '[aria-selected="true"]' );
			on && setThumb( { x: on.offsetLeft, w: on.offsetWidth } );
		};
		measure();
		const watch = new ResizeObserver( measure );
		tabs.current && watch.observe( tabs.current );
		return () => watch.disconnect();
	}, [ tab ] );
	/** A row clicked: its sentence goes to the message box, and the panel gets out of the way. */
	const ask = ( text: string ) => {
		props.onAsk( text );
		hide();
	};
	const { state } = props;
	const styleChanges = state?.changes.filter( ( c ) => 'color' === c.kind || 'type' === c.kind || 'language' === c.kind ).length ?? 0;
	const tryLook = ( id: string, name: string ) => {
		if ( styleChanges > 0 && ! props.trying ) {
			setAsking( { kind: 'look', id, name } );
		} else {
			props.onLook( id );
		}
	};
	const editor = ( id: number ) => `${ props.siteUrl.replace( /\/$/, '' ) }/wp-admin/site-editor.php?postType=wp_block&postId=${ id }&canvas=edit`;
	return (
		<section ref={ root } class={ `bd-tp${ open ? ' is-open' : '' }` } aria-label="Theme"
			onKeyDown={ ( e ) => 'Escape' === e.key && open && ( setAsking( null ), hide() ) }>
			<div class="bd-tp-tabs" role="tablist" aria-label="Theme" ref={ tabs }>
				{ thumb && <span class="bd-tp-thumb" aria-hidden="true" style={ { transform: `translateX(${ thumb.x - 3 }px)`, width: `${ thumb.w }px` } } /> }
				{ TABS.map( ( [ id, label, icon ] ) => (
					<button role="tab" aria-selected={ id === tab } aria-expanded={ id === tab ? open : undefined }
						onClick={ () => ( id === tab && open ? hide() : show( id ) ) }><Icon name={ icon } small />{ label }</button>
				) ) }
			</div>
			{ props.trying && (
				<div class="bd-tp-trying">
					<Icon name="visibility" small />
					<span class="bd-grow">Trying <b>{ props.trying.name }</b> on every page</span>
					<button class="bd-btn is-sm is-primary" disabled={ props.busy } onClick={ props.onKeepLook }>Keep in draft</button>
					<button class="bd-btn is-sm is-plain" disabled={ props.busy } onClick={ props.onUndoLook }>Undo</button>
				</div>
			) }
			{ open && (
			<div class="bd-tp-pop">
			<p class="bd-tp-desc">{ TABS.find( ( t ) => t[ 0 ] === tab )![ 3 ] }</p>
			{ asking && 'menu' === asking.kind && (
				<Ask warn title="This one goes live" yes="Change the live menu" no="Not now"
					onYes={ () => {
						setAsking( null );
						askingNow.current = false;
						props.onMenu( `Change the menu “${ asking.title }”: ` );
						hide();
					} } onNo={ () => setAsking( null ) }>
					Menus have no draft: the change to “{ asking.title }” shows to visitors as soon as the agent makes it. WordPress keeps the old menu as a revision.
				</Ask>
			) }
			{ asking && 'look' === asking.kind && (
				<Ask title={ `Try ${ asking.name }?` } yes="Try it" no="Keep my changes"
					onYes={ () => {
						setAsking( null );
						props.onLook( asking.id );
					} } onNo={ () => setAsking( null ) }>
					A look sets every colour, font and the design language, so it replaces the { styleChanges } change{ 1 === styleChanges ? '' : 's' } in your draft.
				</Ask>
			) }
				<div class="bd-tp-body" role="tabpanel">
					{ props.error && <p class="bd-error">{ props.error }</p> }
					{ ! state && ! props.error && <p class="bd-tp-note">Reading the theme…</p> }
					{ state && 'styles' === tab && <Styles state={ state } busy={ props.busy } onSync={ props.onSync } onAsk={ ask } /> }
					{ state && 'pages' === tab && <Pages state={ state } busy={ props.busy } onAsk={ ask } /> }
					{ state && 'parts' === tab && (
						<>
							{ state.parts.map( ( p ) => {
								const had = props.partChats[ p.id ];
								return (
									<div class="bd-tp-row is-tall">
										<Icon name={ 'header' === p.area ? 'top_panel_open' : 'footer' === p.area ? 'bottom_panel_open' : 'view_day' } />
										<span class="bd-grow">{ p.title }<small>{ [ p.area ?? 'part', had ? `in its chat · ${ ago( had ) }` : '', p.drafting ? 'draft' : '' ].filter( Boolean ).join( ' · ' ) }</small></span>
										{ had
											? <button class="bd-btn is-sm is-pill" onClick={ () => ( props.onPart( p.id, p.title ), hide() ) }>Open its chat</button>
											: <button class="bd-btn is-sm is-pill" disabled={ props.busy } onClick={ () => ask( `Change the ${ p.area && 'uncategorized' !== p.area ? p.area : 'part' } “${ p.title }” (${ p.id }): ` ) }>Change</button> }
									</div>
								);
							} ) }
							{ 0 === state.parts.length && <p class="bd-tp-note">The theme has no template parts.</p> }
							<span class="bd-tp-label">Saved sections (patterns)</span>
							{ state.patterns.map( ( p ) => (
								<div class="bd-tp-row is-tall">
									<Icon name="widgets" />
									<span class="bd-grow">{ p.title || `Pattern ${ p.id }` }<small>{ p.synced ? ( p.uses ? `Synced · on ${ p.uses } page${ 1 === p.uses ? '' : 's' }` : 'Synced · not used yet' ) : 'Not synced' }</small></span>
									<a class="bd-tp-link" href={ editor( p.id ) } target="_blank" rel="noopener noreferrer">Edit in Site Editor</a>
								</div>
							) ) }
							<p class="bd-tp-note">{ state.patterns.length ? 'A pattern edit reaches every page that uses it, so it is made in the Site Editor. ' : '' }To make one, point at a section in a page chat and choose Save as pattern.</p>
						</>
					) }
					{ state && 'menus' === tab && (
						<>
							{ state.menus.map( ( m ) => (
								<div class="bd-tp-row is-tall">
									<Icon name="menu" />
									<span class="bd-grow">{ m.title || `Menu ${ m.id }` }<small>On the live site</small></span>
									<span class="bd-tp-live"><Icon name="warning" small />Live</span>
									<button class="bd-btn is-sm is-pill" disabled={ props.busy } onClick={ () => setAsking( { kind: 'menu', title: m.title || String( m.id ) } ) }>Change</button>
								</div>
							) ) }
							{ 0 === state.menus.length && <p class="bd-tp-note">No menus yet: the header shows the site's pages.</p> }
						</>
					) }
					{ state && 'looks' === tab && (
						<>
							<div class="bd-tp-looks">
								{ state.kits.map( ( k ) => (
									<button class="bd-tp-look" aria-pressed={ props.trying?.id === k.id } disabled={ props.busy } title={ `Try ${ k.name } on every page` } onClick={ () => tryLook( k.id, k.name ) }>
										<span class="bd-tp-look-swatch" style={ { background: k.colors.background ?? '#fff', color: k.colors.foreground ?? '#111' } }>
											<b style={ { fontFamily: k.fonts.heading ?? undefined } }>Aa</b>
											<i style={ { background: k.colors.primary } } /><i style={ { background: k.colors.accent } } />
										</span>
										<span class="bd-tp-look-name">{ k.name }</span>
										<small>{ state.system.language.languages.find( ( l ) => l.id === k.language )?.name ?? k.language }</small>
									</button>
								) ) }
							</div>
							{ 0 === state.kits.length && <p class="bd-tp-note">No saved looks yet.</p> }
							<button class="bd-btn is-sm is-pill bd-tp-start" disabled={ props.busy } onClick={ () => ( hide(), props.onSend( 'Make three looks for this site, each different in mood, and save each as a look. Follow "Making looks".' ) ) }><Icon name="add" small />Make three new looks</button>
						</>
					) }
				</div>
			</div>
			) }
		</section>
	);
}

/** A preset reference or a value, as a short name: `var(--wp--preset--font-size--large)` reads `large`. */
const presetName = ( value?: string ) => value?.replace( /^var\(--wp--preset--[\w-]+?--([\w-]+)\)$/, '$1' );
/** The first family of a font stack, or the preset's slug. */
const fontName = ( value?: string ) => presetName( value )?.split( ',' )[ 0 ].replace( /['"]/g, '' ).trim();
/** A token slug as words: `primary-foreground` reads `primary foreground`. */
const words = ( slug: string ) => slug.replace( /[-_]/g, ' ' );

function Styles( props: { state: ThemeState; busy: boolean; onSync: () => void; onAsk: ( text: string ) => void } ) {
	const { system } = props.state;
	const all = Object.entries( system.values.color ?? {} );
	const [ every, setEvery ] = useState( false );
	// The colours a site is recognised by first; the rest behind one click.
	const main = MAIN.filter( ( m ) => all.some( ( [ slug ] ) => slug === m ) );
	const colors = every || main.length < 4 ? all : all.filter( ( [ slug ] ) => main.includes( slug ) ).sort( ( a, b ) => main.indexOf( a[ 0 ] ) - main.indexOf( b[ 0 ] ) );
	const lang = system.language.languages.find( ( l ) => l.id === system.language.active );
	const unreadable = system.contrast.filter( ( c ) => ! c.readable );
	const langName = lang?.name || system.language.active || 'None';
	return (
		<>
			{ ! system.themeSync.on && <SyncNote supported={ system.themeSync.supported } busy={ props.busy } onSync={ props.onSync } /> }
			<span class="bd-tp-label">Colours · click one to change it</span>
			<div class="bd-tp-swatches">
				{ colors.map( ( [ slug, value ] ) => (
					<button class="bd-tp-swatch" title={ `Change ${ words( slug ) }: ${ value }` } disabled={ props.busy } onClick={ () => props.onAsk( `Change the ${ slug } colour (now ${ value }) to ` ) }>
						<i style={ { background: value } } /><span>{ words( slug ) }</span>
					</button>
				) ) }
			</div>
			{ all.length > colors.length && <button class="bd-tp-more" onClick={ () => setEvery( true ) }>Show all { all.length } colours</button> }
			<span class="bd-tp-label">Type and shape</span>
			{ ( [ [ 'Headings', [ 'h1', 'display', 'h2' ] ], [ 'Body text', [ 'body', 'text', 'p' ] ] ] as const ).map( ( [ label, keys ] ) => {
				const found = Object.entries( system.typeRoles ).find( ( [ role ] ) => ( keys as readonly string[] ).includes( role.toLowerCase() ) );
				return found ? [ label, found[ 1 ] ] as const : null;
			} ).filter( ( r ) => null !== r ).map( ( [ role, type ] ) => {
				const now = [ fontName( type.fontFamily ), presetName( type.fontSize ) ].filter( Boolean ).join( ', ' );
				return (
					<button class="bd-tp-type" disabled={ props.busy } onClick={ () => props.onAsk( `Change the ${ role.toLowerCase() } (now ${ now || 'the default' }) to ` ) }>
						<span class="bd-tp-type-label">{ role }</span><span class="bd-grow">{ now || '—' }</span><Icon name="edit" small />
					</button>
				);
			} ) }
			<button class="bd-tp-type" disabled={ props.busy } onClick={ () => props.onAsk( `Change the design language (now ${ langName }) to ` ) }>
				<span class="bd-tp-type-label">Design language</span><span class="bd-grow">{ langName }</span><Icon name="edit" small />
			</button>
			{ unreadable.length > 0 && (
				<p class="bd-home-warn">{ unreadable.length } colour pair{ 1 === unreadable.length ? ' reads' : 's read' } below 4.5:1: { unreadable.map( ( c ) => `${ c.text } on ${ c.fill } (${ c.ratio.toFixed( 1 ) })` ).join( ', ' ) }.</p>
			) }
		</>
	);
}

/** The colours shown before Show all: the ones a reader notices. */
const MAIN = [ 'background', 'foreground', 'primary', 'secondary', 'accent', 'muted', 'border', 'card' ];

const SOURCE: Record<string, string> = { draft: 'New · draft', custom: 'Edited', theme: 'From theme' };

function Pages( props: { state: ThemeState; busy: boolean; onAsk: ( text: string ) => void } ) {
	const have = props.state.templates.filter( ( t ) => t.exists );
	const could = props.state.templates.filter( ( t ) => ! t.exists );
	const [ adding, setAdding ] = useState( '' );
	return (
		<>
			{ have.map( ( t ) => (
				<div class="bd-tp-row">
					<span class="bd-grow">{ t.for }<em>{ t.slug }</em></span>
					<span class={ `bd-tp-source${ 'draft' === t.source ? ' is-on' : '' }` }>{ SOURCE[ t.source ?? 'theme' ] ?? 'From theme' }</span>
					<button class="bd-btn is-sm is-pill" disabled={ props.busy } onClick={ () => props.onAsk( `Change the ${ t.for } layout (the ${ t.slug } template): ` ) }>Change</button>
				</div>
			) ) }
			{ could.length > 0 && (
				<form class="bd-tp-add" onSubmit={ ( e ) => {
					e.preventDefault();
					const t = could.find( ( c ) => c.slug === adding );
					if ( t ) {
						props.onAsk( `Make the ${ t.slug } template (${ t.for }), in the style of the rest of the theme.` );
						setAdding( '' );
					}
				} }>
					<select value={ adding } onChange={ ( e ) => setAdding( ( e.target as HTMLSelectElement ).value ) } aria-label="Page type to add">
						<option value="">Add a missing page type…</option>
						{ could.map( ( t ) => <option value={ t.slug }>{ t.for } ({ t.slug })</option> ) }
					</select>
					<button class="bd-btn is-sm is-pill" disabled={ ! adding || props.busy }>Add</button>
				</form>
			) }
		</>
	);
}

const LABEL: Record<ThemeChange[ 'kind' ], string> = { color: 'Colour', type: 'Type', language: 'Language', part: 'Part', template: 'Template' };

/**
 * Said wherever colours and fonts are changed: with Global Styles sync off, the design system
 * reaches Blicks blocks only, so a core theme and core blocks keep their own look.
 */
export function SyncNote( props: { supported: boolean; busy?: boolean; onSync?: () => void } ) {
	return (
		<div class="bd-sync">
			<p class="bd-home-warn">
				<Icon name="warning" small />
				<span>{ props.supported
					? 'Colours and fonts reach Blicks blocks only: this site does not copy the Blicks design system into its theme, so the theme and core blocks keep their own look.'
					: 'Colours and fonts reach Blicks blocks only: the active theme has no theme.json, so its own styles stay as they are.' }</span>
			</p>
			{ props.supported && props.onSync && <button class="bd-btn is-sm" disabled={ props.busy } onClick={ props.onSync }>Turn on sync</button> }
		</div>
	);
}

/** What turning sync on does, asked before it is done: it writes into the site's own Global Styles. */
export const SYNC_CONFIRM = 'Turn on Sync with Global Styles?\n\nBlicks will copy its colours, fonts and sizes into the theme\'s Global Styles, so the whole site follows the design system. Colours and fonts of the same names set in the Site Editor are replaced, and the live site changes now, not when you publish.\n\nYou can turn it off again under Blicks → Settings; the values already written stay.';

/** What Publish would put live, and the button that does it. */
export function ReviewTheme( props: { state: ThemeState; site: string; onClose: () => void; onPublish: () => Promise<void>; onDiscard: () => Promise<void>; onSync: () => void } ) {
	const [ busy, setBusy ] = useState( '' );
	const [ error, setError ] = useState( '' );
	const run = async ( what: 'publish' | 'discard', fn: () => Promise<void> ) => {
		setBusy( what );
		setError( '' );
		try {
			await fn();
		} catch ( err ) {
			setError( ( err as Error ).message );
			setBusy( '' );
		}
	};
	return (
		<Dialog title={ `Publish the theme on ${ props.site }?` } onClose={ props.onClose }>
			<ul class="bd-theme-changes">
				{ props.state.changes.map( ( c ) => (
					<li>
						<span class="bd-badge is-quiet">{ LABEL[ c.kind ] }</span>
						<span class="bd-grow">{ c.label }</span>
						{ 'color' === c.kind
							? <span class="bd-theme-diff">{ c.before && <i style={ { background: c.before } } /> }<Icon name="chevron_right" small /><i style={ { background: c.after } } /></span>
							: <small>{ c.before ? `${ c.before } → ${ c.after }` : c.after }</small> }
					</li>
				) ) }
			</ul>
			{ ! props.state.system.themeSync.on && props.state.changes.some( ( c ) => 'part' !== c.kind && 'template' !== c.kind ) && <SyncNote supported={ props.state.system.themeSync.supported } busy={ !! busy } onSync={ props.onSync } /> }
			<p>Every page changes at once. Colours, type and the language go first; if they are refused, nothing else is published.</p>
			{ error && <p class="bd-error">{ error }</p> }
			<div class="bd-actions">
				<button class="bd-btn is-quiet" disabled={ !! busy } onClick={ () => void run( 'discard', props.onDiscard ) }>{ 'discard' === busy ? 'Discarding…' : 'Discard draft' }</button>
				<span class="bd-grow" />
				<button class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
				<button class="bd-btn is-primary" disabled={ !! busy } onClick={ () => void run( 'publish', props.onPublish ) }>{ 'publish' === busy ? 'Publishing…' : 'Publish' }</button>
			</div>
		</Dialog>
	);
}
