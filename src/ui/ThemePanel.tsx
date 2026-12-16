import { useState } from 'preact/hooks';
import type { ThemeChange, ThemeState } from '../shared/types';
import { Icon } from './icons';
import { Dialog } from './Dialogs';

/** The panel's tabs, each with the one line that says what it is for. */
const TABS = [
	[ 'styles', 'Styles', 'Colours, fonts and the design language every page uses. Click one to change it.' ],
	[ 'pages', 'Pages', 'Which layout each kind of page uses: the home page, posts, search results, 404. Change one, or add one the theme lacks.' ],
	[ 'parts', 'Parts', 'The header, footer and saved sections that repeat on every page. Each part opens in a chat of its own, and stays there.' ],
	[ 'menus', 'Menus', 'The links in the header and footer. Menus have no draft: a change goes live, so it is asked first.' ],
	[ 'looks', 'Looks', 'Saved sets of colours, fonts and design language. Try one on every page; nothing is live until you publish.' ],
] as const;
type Tab = typeof TABS[ number ][ 0 ];

/** Said before a menu change is asked for: menus have no draft. */
export const MENU_CONFIRM = 'Change this menu on the live site?\n\nMenus have no draft, so the change the agent makes shows to visitors at once, before you publish anything else. WordPress keeps the old menu as a revision.';

/** Said before a chat is removed: what goes with it and what stays. */
export const removeChatConfirm = ( title: string, part: boolean ) => `Remove the chat “${ title }”?\n\n${ part ? 'Its draft copy is thrown away. What is live on the site stays as it is.' : 'The page stays on the site as it is now; only the conversation goes.' }`;

/** The page chips of a theme preview: which real page of the site the draft theme is shown on. */
export const CHIPS = [ [ 'home', 'Home' ], [ 'post', 'A post' ], [ '404', '404' ] ] as const;
export type Chip = typeof CHIPS[ number ][ 0 ];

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
	/** Asks for a live menu change, after the author confirms it. */
	onMenu: ( text: string ) => void;
	/** Template part ids that already have a chat. */
	partChats: string[];
	/** The look tried on and not kept yet, if any. */
	trying: { id: string; name: string } | null;
	onKeepLook: () => void;
	onUndoLook: () => void;
	/** The site's address, for links into its Site Editor. */
	siteUrl: string;
} ) {
	const [ tab, setTab ] = useState<Tab>( 'styles' );
	const [ open, setOpen ] = useState( true );
	const { state } = props;
	return (
		<section class={ `bd-theme${ open ? '' : ' is-folded' }` } aria-label="Theme">
			<div class="bd-theme-head">
				<div class="bd-seg is-text" role="tablist" aria-label="Theme">
					{ TABS.map( ( [ id, label ] ) => (
						<button role="tab" aria-selected={ id === tab } aria-pressed={ id === tab && open } onClick={ () => {
							setTab( id );
							setOpen( true );
						} }>{ label }</button>
					) ) }
				</div>
				<span class="bd-grow" />
				<button class="bd-btn is-quiet is-icon is-sm" aria-label={ open ? 'Fold the theme panel' : 'Show the theme panel' } aria-expanded={ open } onClick={ () => setOpen( ! open ) }>
					<span class={ open ? 'bd-flip' : '' }><Icon name="expand_more" small /></span>
				</button>
			</div>
			{ open && (
				<div class="bd-theme-body" role="tabpanel">
					<p class="bd-theme-desc">{ TABS.find( ( t ) => t[ 0 ] === tab )![ 2 ] }</p>
					{ props.trying && (
						<div class="bd-trying">
							<Icon name="visibility" small />
							<span class="bd-grow">Trying <strong>{ props.trying.name }</strong> on every page</span>
							<button class="bd-btn is-sm is-primary" disabled={ props.busy } onClick={ props.onKeepLook }>Keep in draft</button>
							<button class="bd-btn is-sm" disabled={ props.busy } onClick={ props.onUndoLook }>Undo</button>
						</div>
					) }
					{ props.error && <p class="bd-error">{ props.error }</p> }
					{ ! state && ! props.error && <p class="bd-theme-note">Reading the theme…</p> }
					{ state && 'styles' === tab && <Styles state={ state } busy={ props.busy } onSync={ props.onSync } onAsk={ props.onAsk } /> }
					{ state && 'pages' === tab && <Pages state={ state } busy={ props.busy } onAsk={ props.onAsk } /> }
					{ state && 'parts' === tab && (
						<>
						<ul class="bd-theme-list">
							{ state.parts.map( ( p ) => (
								<li>
									<span class="bd-grow">{ p.title }<small>{ p.area ?? p.id }</small></span>
									{ p.drafting && <span class="bd-badge is-on">Draft</span> }
									<button class="bd-btn is-sm" onClick={ () => props.onPart( p.id, p.title ) }>{ props.partChats.includes( p.id ) ? 'Open its chat' : 'Start a chat' }</button>
								</li>
							) ) }
							{ 0 === state.parts.length && <li class="bd-theme-note">The theme has no template parts.</li> }
						</ul>
						<p class="bd-theme-label">Patterns</p>
						<ul class="bd-theme-list">
							{ state.patterns.map( ( p ) => (
								<li>
									<span class="bd-grow">{ p.title || `Pattern ${ p.id }` }<small>{ p.synced ? ( p.uses ? `synced · on ${ p.uses } page${ 1 === p.uses ? '' : 's' }` : 'synced · not used yet' ) : 'not synced' }</small></span>
									<a class="bd-btn is-sm" href={ `${ props.siteUrl.replace( /\/$/, '' ) }/wp-admin/site-editor.php?postType=wp_block&postId=${ p.id }&canvas=edit` } target="_blank" rel="noopener noreferrer">Edit in Site Editor</a>
								</li>
							) ) }
							{ 0 === state.patterns.length && <li class="bd-theme-note">No patterns yet. In a page chat, point at a section and choose Save as pattern.</li> }
						</ul>
						{ state.patterns.length > 0 && <p class="bd-theme-note">A pattern edit reaches every page that uses it, so it is made in the Site Editor.</p> }
						</>
					) }
					{ state && 'menus' === tab && (
						<>
							<ul class="bd-theme-list">
								{ state.menus.map( ( m ) => (
									<li>
										<span class="bd-grow">{ m.title || `Menu ${ m.id }` }</span>
										<span class="bd-live"><Icon name="warning" small />Live</span>
										<button class="bd-btn is-sm" disabled={ props.busy } onClick={ () => props.onMenu( `Change the menu “${ m.title || m.id }”: ` ) }>Change</button>
									</li>
								) ) }
								{ 0 === state.menus.length && <li class="bd-theme-note">No menus yet: the header shows the site's pages.</li> }
							</ul>

						</>
					) }
					{ state && 'looks' === tab && (
						<>
							<div class="bd-looks">
								{ state.kits.map( ( k ) => (
									<button class="bd-look" disabled={ props.busy } title={ `Try ${ k.name }: it goes into the draft theme, on every page in the preview` } onClick={ () => props.onLook( k.id ) }>
										<span class="bd-look-swatch" style={ { background: k.colors.background ?? '#fff', color: k.colors.foreground ?? '#111' } }>
											<b style={ { fontFamily: k.fonts.heading ?? undefined } }>Aa</b>
											<i style={ { background: k.colors.primary } } /><i style={ { background: k.colors.accent } } /><i style={ { background: k.colors.secondary } } />
										</span>
										<span class="bd-look-name">{ k.name }</span>
										<small>{ state.system.language.languages.find( ( l ) => l.id === k.language )?.name ?? k.language }</small>
									</button>
								) ) }
							</div>
							{ 0 === state.kits.length && <p class="bd-theme-note">No saved looks yet.</p> }
							<button class="bd-btn is-sm" disabled={ props.busy } onClick={ () => props.onSend( 'Make three looks for this site, each different in mood, and save each as a look. Follow "Making looks".' ) }>Make three new looks</button>
						</>
					) }
				</div>
			) }
		</section>
	);
}

/** A preset reference or a value, as a short name: `var(--wp--preset--font-size--large)` reads `large`. */
const presetName = ( value?: string ) => value?.replace( /^var\(--wp--preset--[\w-]+?--([\w-]+)\)$/, '$1' );
/** The first family of a font stack, or the preset's slug. */
const fontName = ( value?: string ) => presetName( value )?.split( ',' )[ 0 ].replace( /['"]/g, '' ).trim();

function Styles( props: { state: ThemeState; busy: boolean; onSync: () => void; onAsk: ( text: string ) => void } ) {
	const { system } = props.state;
	const colors = Object.entries( system.values.color ?? {} );
	const lang = system.language.languages.find( ( l ) => l.id === system.language.active );
	const unreadable = system.contrast.filter( ( c ) => ! c.readable );
	return (
		<div class="bd-theme-styles">
			{ ! system.themeSync.on && <SyncNote supported={ system.themeSync.supported } busy={ props.busy } onSync={ props.onSync } /> }
			<p class="bd-theme-label">Colours · click one to change it</p>
			<div class="bd-swatches">
				{ colors.map( ( [ slug, value ] ) => (
					<button class="bd-swatch" title={ `Change ${ slug }: ${ value }` } disabled={ props.busy } onClick={ () => props.onAsk( `Change the ${ slug } colour (now ${ value }) to ` ) }><i style={ { background: value } } /><small>{ slug }</small></button>
				) ) }
			</div>
			<p class="bd-theme-label">Type and shape</p>
			<button class="bd-theme-row" disabled={ props.busy } onClick={ () => props.onAsk( `Change the design language (now ${ lang?.name || system.language.active || 'none' }) to ` ) }><span>Design language</span><strong>{ lang?.name || system.language.active || 'None' }</strong><Icon name="edit" small /></button>
			{ Object.entries( system.typeRoles ).slice( 0, 4 ).map( ( [ role, type ] ) => {
				const now = [ fontName( type.fontFamily ), presetName( type.fontSize ) ].filter( Boolean ).join( ' · ' );
				return <button class="bd-theme-row" disabled={ props.busy } onClick={ () => props.onAsk( `Change ${ role } text (now ${ now || 'the default' }) to ` ) }><span>{ role }</span><strong>{ now || '—' }</strong><Icon name="edit" small /></button>;
			} ) }
			{ unreadable.length > 0 && (
				<p class="bd-home-warn">{ unreadable.length } colour pair{ 1 === unreadable.length ? ' reads' : 's read' } below 4.5:1: { unreadable.map( ( c ) => `${ c.text } on ${ c.fill } (${ c.ratio.toFixed( 1 ) })` ).join( ', ' ) }.</p>
			) }
			{ props.state.draft && <p class="bd-theme-note">Shown with the draft theme. Visitors see the live one until you publish.</p> }
		</div>
	);
}

function Pages( props: { state: ThemeState; busy: boolean; onAsk: ( text: string ) => void } ) {
	const have = props.state.templates.filter( ( t ) => t.exists );
	const could = props.state.templates.filter( ( t ) => ! t.exists );
	const [ adding, setAdding ] = useState( '' );
	return (
		<>
			<ul class="bd-theme-list">
				{ have.map( ( t ) => (
					<li>
						<span class="bd-grow">{ t.for }<small>{ t.slug }</small></span>
						{ 'draft' === t.source && <span class="bd-badge is-on">New</span> }
						{ 'custom' === t.source && <span class="bd-badge is-quiet">Edited</span> }
						<button class="bd-btn is-sm" disabled={ props.busy } onClick={ () => props.onAsk( `Change the ${ t.for } layout (the ${ t.slug } template): ` ) }>Change</button>
					</li>
				) ) }
			</ul>
			{ could.length > 0 && (
				<form class="bd-theme-add" onSubmit={ ( e ) => {
					e.preventDefault();
					const t = could.find( ( c ) => c.slug === adding );
					if ( t ) {
						props.onAsk( `Make the ${ t.slug } template (${ t.for }), in the style of the rest of the theme.` );
						setAdding( '' );
					}
				} }>
					<select class="bd-input is-sm" value={ adding } onChange={ ( e ) => setAdding( ( e.target as HTMLSelectElement ).value ) } aria-label="Template to add">
						<option value="">Add a page type the theme lacks…</option>
						{ could.map( ( t ) => <option value={ t.slug }>{ t.for } ({ t.slug })</option> ) }
					</select>
					<button class="bd-btn is-sm" disabled={ ! adding || props.busy }>Add</button>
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
