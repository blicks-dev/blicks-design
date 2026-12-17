import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { SandboxState, SessionSummary, Site } from '../shared/types';
import { Icon, Logo } from './icons';
import { StartBox } from './StartBox';
import { boxHint, boxLabel, isAddedSandbox } from './title';

/** "now", "12m", "3h", "9d": how long since a session was last touched. */
export function age( iso: string, now = Date.now() ): string {
	const minutes = Math.max( 0, Math.round( ( now - Date.parse( iso ) ) / 60000 ) );
	if ( ! Number.isFinite( minutes ) ) {
		return '';
	}
	if ( minutes < 1 ) {
		return 'now';
	}
	if ( minutes < 60 ) {
		return `${ minutes }m`;
	}
	return minutes < 1440 ? `${ Math.round( minutes / 60 ) }h` : `${ Math.round( minutes / 1440 ) }d`;
}

/**
 * Sessions with each chat's sub-tasks right under it, newest first at every level. A sub-task
 * whose parent is not in the list stands on its own.
 */
export function nest( list: SessionSummary[] ): { s: SessionSummary; depth: number }[] {
	const ids = new Set( list.map( ( s ) => s.id ) );
	const out: { s: SessionSummary; depth: number }[] = [];
	const walk = ( s: SessionSummary, depth: number ) => {
		out.push( { s, depth } );
		for ( const child of list.filter( ( c ) => c.parentId === s.id ) ) {
			walk( child, depth + 1 );
		}
	};
	for ( const s of list.filter( ( x ) => ! x.parentId || ! ids.has( x.parentId ) ) ) {
		walk( s, 0 );
	}
	return out;
}

/** A menu that hangs under the header. Escape, or a click anywhere else, closes it. */
export function Pop( props: { label: string; side?: 'right'; onClose: () => void; children: ComponentChildren } ) {
	const box = useRef<HTMLDivElement>( null );
	useEffect( () => {
		box.current?.querySelector<HTMLElement>( 'input, button' )?.focus();
		const onKey = ( e: KeyboardEvent ) => 'Escape' === e.key && props.onClose();
		const onDown = ( e: MouseEvent ) => {
			const at = e.target as HTMLElement;
			if ( ! box.current?.contains( at ) && ! at.closest( '[data-pop-toggle]' ) ) {
				props.onClose();
			}
		};
		window.addEventListener( 'keydown', onKey );
		window.addEventListener( 'mousedown', onDown );
		return () => {
			window.removeEventListener( 'keydown', onKey );
			window.removeEventListener( 'mousedown', onDown );
		};
	}, [] );
	return <div ref={ box } class={ `bd-pop${ props.side ? ' is-right' : '' }` } role="dialog" aria-label={ props.label }>{ props.children }</div>;
}

/**
 * The top of the chat column: which site, which session, and nothing else. Both lists stay
 * folded away until asked for.
 */
export function Switcher( props: {
	sites: Site[];
	site: Site | null;
	sessions: SessionSummary[];
	current: string;
	sandbox: SandboxState | null;
	onPickSite: ( id: string ) => void;
	onAddSite: () => void;
	onAddSandbox: () => void;
	onRemoveSite: ( site: Site ) => void;
	onOpen: ( id: string ) => void;
	/** Removes a chat the author said yes to. */
	onRemove: ( s: SessionSummary ) => void;
	/** What removing this chat throws away. */
	removeNote: ( s: SessionSummary ) => string;
	onNew: () => void;
	onHome: () => void;
	onCollapse: () => void;
	/** On a Blicks Connect site: which mode the open chat is in, and the switch between them. */
	mode?: 'pages' | 'theme';
	onMode?: ( mode: 'pages' | 'theme' ) => void;
} ) {
	const [ open, setOpen ] = useState<'' | 'sites' | 'sessions'>( '' );
	/** The chat whose remove button was pressed, waiting on yes or no. */
	const [ asking, setAsking ] = useState( '' );
	const [ query, setQuery ] = useState( '' );
	const toggle = ( which: 'sites' | 'sessions' ) => {
		setQuery( '' );
		setOpen( open === which ? '' : which );
	};
	const known = new Set( props.sites.map( ( s ) => s.id ) );
	const match = ( s: SessionSummary ) => s.title.toLowerCase().includes( query.trim().toLowerCase() );
	const mine = props.sessions.filter( ( s ) => s.siteId === props.site?.id && match( s ) );
	const orphans = props.sessions.filter( ( s ) => ! known.has( s.siteId ) && match( s ) );
	const row = ( { s, depth }: { s: SessionSummary; depth: number } ) => (
		<>
		<div class="bd-node-row">
			<button class={ `bd-node${ depth ? ' is-sub' : '' }` } style={ depth ? { '--depth': depth } : undefined } aria-current={ s.id === props.current ? 'true' : undefined } onClick={ () => { setOpen( '' ); props.onOpen( s.id ); } }>
				{ depth > 0 && <Icon name="subdirectory_arrow_right" small /> }
				<span>{ s.title }</span>
				<span class="bd-age">{ age( s.updatedAt ) }</span>
			</button>
			<button class="bd-btn is-quiet is-icon is-sm bd-node-x" aria-label={ `Remove the chat ${ s.title }` } title="Remove this chat" onClick={ () => setAsking( s.id ) }><Icon name="close" small /></button>
		</div>
		{ asking === s.id && (
			<div class="bd-node-ask" role="alertdialog" aria-label={ `Remove the chat ${ s.title }` }>
				<span class="bd-grow" title={ props.removeNote( s ) }>Remove “{ s.title }”? { props.removeNote( s ) }</span>
				<button class="bd-btn is-sm is-danger" onClick={ () => { setAsking( '' ); setOpen( '' ); props.onRemove( s ); } }>Remove</button>
				<button class="bd-btn is-sm" onClick={ () => setAsking( '' ) }>Keep</button>
			</div>
		) }
		</>
	);
	const box = props.site?.sandbox;
	const sandboxDown = !! box && 'ready' !== box.status;

	return (
		<header class="bd-side-head">
			<button class="bd-btn is-quiet is-icon" aria-label="Home" title="Home" onClick={ props.onHome }><Icon name="home" /></button>
			<button class="bd-site" data-pop-toggle aria-haspopup="dialog" aria-expanded={ 'sites' === open } onClick={ () => toggle( 'sites' ) }>
				<Logo />
				<span>{ props.site?.name ?? 'No site yet' }</span>
				<Icon name="expand_more" small />
			</button>
			{ sandboxDown && (
				<span class={ `bd-badge ${ 'error' === box!.status ? 'is-err' : 'stopped' === box!.status ? 'is-quiet' : 'is-warn' }` } title={ boxHint( box! ) }>
					{ boxLabel( box!.status, box!.installed ) }
				</span>
			) }
			{ props.site && <StartBox site={ props.site } /> }
			<span class="bd-grow" />
			{ props.mode && props.onMode && (
				<div class="bd-seg is-text" role="group" aria-label="Mode">
					<button aria-pressed={ 'pages' === props.mode } title="Build and change pages" onClick={ () => props.onMode!( 'pages' ) }>Pages</button>
					<button aria-pressed={ 'theme' === props.mode } title="Work on the whole site's theme: colours, type, templates, header, footer and menus, as one draft" onClick={ () => props.onMode!( 'theme' ) }>Theme</button>
				</div>
			) }
			<button class="bd-btn is-quiet is-icon" aria-label="New chat" title="New chat on this site" disabled={ ! props.site } onClick={ props.onNew }><Icon name="add" /></button>
			<button class={ `bd-btn is-icon ${ 'sessions' === open ? 'is-on' : 'is-quiet' }` } data-pop-toggle aria-haspopup="dialog" aria-expanded={ 'sessions' === open }
				aria-label="Sessions" title="Sessions" onClick={ () => toggle( 'sessions' ) }><Icon name="forum" /></button>
			<button class="bd-btn is-quiet is-icon" aria-label="Hide the chat" title="Hide the chat" onClick={ props.onCollapse }><Icon name="left_panel_close" /></button>

			{ 'sites' === open && (
				<Pop label="Sites" onClose={ () => setOpen( '' ) }>
					<div class="bd-pop-list">
						{ props.sites.map( ( s ) => (
							<div class="bd-pop-row">
								<button class="bd-node" aria-current={ s.id === props.site?.id ? 'true' : undefined } onClick={ () => { setOpen( '' ); props.onPickSite( s.id ); } }>
									<span>{ s.name }</span>
									{ s.sandbox && 'starting' === s.sandbox.status
										? <span class="bd-badge is-warn" title={ boxHint( s.sandbox ) }>{ boxLabel( s.sandbox.status, s.sandbox.installed ) }</span>
										: <span class="bd-age">{ props.sessions.filter( ( x ) => x.siteId === s.id ).length || '' }</span> }
								</button>
								<StartBox site={ s } />
								{ ( ! s.builtin || isAddedSandbox( s ) ) && (
									<button class="bd-btn is-quiet is-icon is-sm" aria-label={ `Remove ${ s.name }` } title="Remove this site" onClick={ () => { setOpen( '' ); props.onRemoveSite( s ); } }><Icon name="delete" small /></button>
								) }
							</div>
						) ) }
					</div>
					<button class="bd-node bd-pop-add" onClick={ () => { setOpen( '' ); props.onAddSite(); } }><Icon name="add" />Add a site</button>
					<button class="bd-node bd-pop-add" onClick={ () => { setOpen( '' ); props.onAddSandbox(); } }><Icon name="desktop_windows" />New sandbox</button>
				</Pop>
			) }
			{ 'sessions' === open && (
				<Pop label="Sessions" onClose={ () => setOpen( '' ) }>
					<div class="bd-pop-top">
						<label class="bd-search">
							<Icon name="search" />
							<input value={ query } placeholder="Search sessions" aria-label="Search sessions" onInput={ ( e ) => setQuery( ( e.target as HTMLInputElement ).value ) } />
						</label>
						<button class="bd-btn is-quiet is-icon" aria-label="New session" title="New session" onClick={ () => { setOpen( '' ); props.onNew(); } }><Icon name="add" /></button>
					</div>
					<div class="bd-pop-list">
						{ ( query.trim() ? mine.map( ( s ) => ( { s, depth: 0 } ) ) : nest( mine ) ).map( row ) }
						{ 0 === mine.length && <p class="bd-note bd-pop-empty">{ query.trim() ? 'No session matches.' : 'No sessions on this site yet.' }</p> }
						{ orphans.length > 0 && <h3 class="bd-micro bd-pop-label">Removed sites</h3> }
						{ nest( orphans ).map( row ) }
					</div>
				</Pop>
			) }
		</header>
	);
}
