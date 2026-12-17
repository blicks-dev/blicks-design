import type { SandboxState, SessionSummary, Site } from '../shared/types';
import { Icon, Logo } from './icons';
import { StartBox } from './StartBox';
import { boxHint, boxLabel, isAddedSandbox } from './title';
import { Starter, type StartFn } from './Starter';
import { useState } from 'preact/hooks';
import { age } from './Switcher';

export type { StartInput } from './Starter';

const RECENT = 'blicks-design:recent-open';
const REMOVED = '';

/**
 * The first screen. The side: Home, the sites (each opens the editor on that site, ready for a
 * new conversation), and every recent session. The middle: what to build.
 */
export function Home( props: {
	sites: Site[];
	sessions: SessionSummary[];
	sandbox: SandboxState | null;
	cli: string;
	onSettings: () => void;
	siteId: string;
	onPickSite: ( id: string ) => void;
	onOpenSite: ( id: string ) => void;
	onAddSite: () => void;
	onAddSandbox: () => void;
	onRemoveSite: ( site: Site ) => void;
	onOpen: ( id: string ) => void;
	onStart: StartFn;
} ) {
	const names = new Map( props.sites.map( ( s ) => [ s.id, s.name ] ) );
	// The daemon sends them newest first. Chats are grouped by site, the site with the latest work
	// first; sub-tasks fold under their chat until it is opened out.
	const ids = new Set( props.sessions.map( ( s ) => s.id ) );
	const kidsOf = ( id: string ) => props.sessions.filter( ( c ) => c.parentId === id );
	const groups = new Map<string, SessionSummary[]>();
	for ( const s of props.sessions ) {
		if ( ! s.parentId || ! ids.has( s.parentId ) ) {
			const key = names.has( s.siteId ) ? s.siteId : REMOVED; // Every removed site in one group.
			groups.set( key, [ ...( groups.get( key ) ?? [] ), s ] );
		}
	}
	if ( groups.has( REMOVED ) ) { // Last: nothing there can run.
		const gone = groups.get( REMOVED ) ?? [];
		groups.delete( REMOVED );
		groups.set( REMOVED, gone );
	}
	// Closed until opened; remembered in this browser only.
	const [ recentOpen, setRecentOpen ] = useState( () => {
		try {
			return '1' === localStorage.getItem( RECENT );
		} catch {
			return false;
		}
	} );
	const showRecent = ( open: boolean ) => {
		setRecentOpen( open );
		try {
			localStorage.setItem( RECENT, open ? '1' : '0' );
		} catch {
			// Storage blocked: it just stays open for this visit.
		}
	};
	const [ unfolded, setUnfolded ] = useState<Set<string>>( new Set() );
	const [ allOf, setAllOf ] = useState<Set<string>>( new Set() );
	const flip = ( set: Set<string>, id: string, put: ( next: Set<string> ) => void ) => {
		const next = new Set( set );
		next.has( id ) ? next.delete( id ) : next.add( id );
		put( next );
	};
	const row = ( s: SessionSummary, depth: number ): preact.JSX.Element => {
		const kids = kidsOf( s.id );
		const open = unfolded.has( s.id );
		const what = `${ kids.length } sub-task${ 1 === kids.length ? '' : 's' }`;
		return (
			<>
				<div class={ `bd-home-row${ depth ? ' is-sub' : '' }` } style={ depth ? { '--depth': depth } : undefined }>
					{ kids.length > 0
						? <button class={ `bd-home-fold${ open ? ' is-open' : '' }` } aria-expanded={ open } aria-label={ `${ open ? 'Hide' : 'Show' } ${ what }` }
							title={ `${ open ? 'Hide' : 'Show' } ${ what }` } onClick={ () => flip( unfolded, s.id, setUnfolded ) }><Icon name="chevron_right" small /></button>
						: <span class="bd-home-fold is-empty" aria-hidden="true" /> }
					<button class="bd-node bd-home-session" title={ s.title } onClick={ () => props.onOpen( s.id ) }>
						<span class="bd-home-title"><span>{ s.title }</span>{ kids.length > 0 && <span class="bd-home-count" title={ what }>{ kids.length }</span> }</span>
						<span class="bd-age">{ age( s.updatedAt ) }</span>
					</button>
				</div>
				{ open && kids.map( ( k ) => row( k, depth + 1 ) ) }
			</>
		);
	};
	const counts = new Map<string, number>();
	for ( const s of props.sessions ) {
		counts.set( s.siteId, ( counts.get( s.siteId ) ?? 0 ) + 1 );
	}

	return (
		<div class="bd-home">
			<nav class="bd-home-side" aria-label="Sites and sessions">
				<div class="bd-home-brand"><Logo /><span>Blicks Design</span><span class="bd-beta" title="Blicks Design is in beta: expect rough edges, and tell us what breaks">Beta</span></div>

				<div class="bd-home-list">
					<button class="bd-node bd-home-add" aria-current="page"><Icon name="home" small /><span>Home</span></button>
				</div>

				<section class="bd-home-sec" aria-label="Sites">
					<h3 class="bd-home-head"><span class="bd-micro">Sites</span></h3>
					<div class="bd-home-list">
						{ props.sites.map( ( s ) => (
							<div class="bd-pop-row">
								<button class="bd-node" title={ `Open ${ s.name } in the editor` } onClick={ () => props.onOpenSite( s.id ) }>
									<span>{ s.name }</span>
									{ s.sandbox && 'starting' === s.sandbox.status
										? <span class="bd-badge is-warn" title={ boxHint( s.sandbox ) }>{ boxLabel( s.sandbox.status, s.sandbox.installed ) }</span>
										: <span class="bd-age">{ counts.get( s.id ) || '' }</span> }
								</button>
								<StartBox site={ s } />
								{ ( ! s.builtin || isAddedSandbox( s ) ) && <button class="bd-btn is-quiet is-icon is-sm" aria-label={ `Remove ${ s.name }` } title="Remove this site" onClick={ () => props.onRemoveSite( s ) }><Icon name="delete" small /></button> }
							</div>
						) ) }
						<button class="bd-node bd-home-add" onClick={ props.onAddSite }><Icon name="add" small /><span>Add a site</span></button>
						<button class="bd-node bd-home-add" onClick={ props.onAddSandbox }><Icon name="desktop_windows" small /><span>New sandbox</span></button>
					</div>
				</section>

				<section class={ `bd-home-sec bd-home-recent${ recentOpen ? ' is-open' : '' }` } aria-label="Recent chats">
					<button class="bd-home-head is-toggle" aria-expanded={ recentOpen } onClick={ () => showRecent( ! recentOpen ) }>
						<span class="bd-micro">Recent chats</span>
						<Icon name="chevron_right" small />
					</button>
					{ recentOpen && <div class="bd-home-scroll">
						{ [ ...groups ].map( ( [ siteId, chats ] ) => {
							const all = allOf.has( siteId );
							const name = REMOVED === siteId ? 'Removed sites' : names.get( siteId ) ?? '';
							return (
								<div class={ `bd-home-group${ REMOVED === siteId ? ' is-gone' : '' }` } role="group" aria-label={ name }>
									<h4 class="bd-home-site"><Icon name={ REMOVED === siteId ? 'delete' : 'public' } small /><span>{ name }</span></h4>
									{ ( all ? chats : chats.slice( 0, 6 ) ).map( ( s ) => row( s, 0 ) ) }
									{ chats.length > 6 && (
										<button class="bd-link bd-home-more" onClick={ () => flip( allOf, siteId, setAllOf ) }>
											{ all ? 'Show fewer' : `Show all ${ chats.length }` }
										</button>
									) }
								</div>
							);
						} ) }
						{ 0 === groups.size && <p class="bd-note bd-home-empty">Nothing yet. What you build shows here.</p> }
					</div> }
				</section>

				<button class="bd-node bd-home-foot" onClick={ props.onSettings } title="The CLI and model that build, your instructions for every chat, and image sources">
					<span class="bd-home-foot-name"><Icon name="settings" small />Settings</span>
					<span class="bd-age">{ props.cli }</span>
				</button>
			</nav>

			<main class="bd-home-main">
				<div class="bd-home-center">
					<h1>What would you like to build?</h1>
					<p class="bd-home-sub">Describe it. It is built on a draft, and nothing is public until you publish.</p>
					<Starter layout="page" sites={ props.sites } siteId={ props.siteId } sandbox={ props.sandbox }
						onPickSite={ props.onPickSite } onAddSite={ props.onAddSite } onStart={ props.onStart } />
				</div>
			</main>
		</div>
	);
}
