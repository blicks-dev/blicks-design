import type { SandboxState, SessionSummary, Site } from '../shared/types';
import { Icon, Logo } from './icons';
import { Starter, type StartFn } from './Starter';
import { useState } from 'preact/hooks';
import { age } from './Switcher';

export type { StartInput } from './Starter';

const RECENT = 'blicks-design:recent-open';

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
			groups.set( s.siteId, [ ...( groups.get( s.siteId ) ?? [] ), s ] );
		}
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
		return (
			<>
				<div class={ `bd-pop-row bd-home-row${ depth ? ' is-sub' : '' }` } style={ depth ? { '--depth': depth } : undefined }>
					<button class={ `bd-node bd-home-session${ depth ? ' is-sub' : '' }` } title={ s.title } onClick={ () => props.onOpen( s.id ) }>
						{ depth > 0 && <Icon name="subdirectory_arrow_right" small /> }
						<span class="bd-home-title">{ s.title }</span>
						<span class="bd-age">{ age( s.updatedAt ) }</span>
					</button>
					{ kids.length > 0 && (
						<button class={ `bd-home-fold${ open ? ' is-open' : '' }` } aria-expanded={ open }
							aria-label={ `${ open ? 'Hide' : 'Show' } ${ kids.length } sub-task${ 1 === kids.length ? '' : 's' }` }
							title={ `${ open ? 'Hide' : 'Show' } ${ kids.length } sub-task${ 1 === kids.length ? '' : 's' }` }
							onClick={ () => flip( unfolded, s.id, setUnfolded ) }>
							{ kids.length }<Icon name="expand_more" small />
						</button>
					) }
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
				<div class="bd-home-brand"><Logo /><span>Blicks Design</span></div>

				<div class="bd-home-list">
					<button class="bd-node bd-home-add" aria-current="page"><Icon name="home" small /><span>Home</span></button>
				</div>

				<h3 class="bd-micro bd-home-label">Sites</h3>
				<div class="bd-home-list">
					{ props.sites.map( ( s ) => (
						<div class="bd-pop-row">
							<button class="bd-node" title={ `Open ${ s.name } in the editor` } onClick={ () => props.onOpenSite( s.id ) }>
								<span>{ s.name }</span>
								{ s.builtin && props.sandbox && 'ready' !== props.sandbox.status
									? <span class={ `bd-badge ${ 'error' === props.sandbox.status ? 'is-err' : 'is-warn' }` } title={ props.sandbox.error }>{ 'error' === props.sandbox.status ? 'Failed' : 'Starting' }</span>
									: <span class="bd-age">{ counts.get( s.id ) || '' }</span> }
							</button>
							{ ! s.builtin && <button class="bd-btn is-quiet is-icon is-sm" aria-label={ `Remove ${ s.name }` } title="Remove this site" onClick={ () => props.onRemoveSite( s ) }><Icon name="delete" small /></button> }
						</div>
					) ) }
					<button class="bd-node bd-home-add" onClick={ props.onAddSite }><Icon name="add" small /><span>Add a site</span></button>
				</div>

				<button class={ `bd-home-label bd-home-toggle${ recentOpen ? ' is-open' : '' }` } aria-expanded={ recentOpen } onClick={ () => showRecent( ! recentOpen ) }>
					<span class="bd-micro">Recent chats</span><Icon name="expand_more" small />
				</button>
				{ recentOpen && <div class="bd-home-list is-grow">
					{ [ ...groups ].map( ( [ siteId, chats ] ) => {
						const all = allOf.has( siteId );
						return (
							<section class="bd-home-group" aria-label={ names.get( siteId ) ?? 'Removed site' }>
								<h3 class="bd-micro bd-home-label">{ names.get( siteId ) ?? 'Removed site' }</h3>
								{ ( all ? chats : chats.slice( 0, 6 ) ).map( ( s ) => row( s, 0 ) ) }
								{ chats.length > 6 && (
									<button class="bd-link bd-home-more" onClick={ () => flip( allOf, siteId, setAllOf ) }>
										{ all ? 'Show fewer' : `Show all ${ chats.length }` }
									</button>
								) }
							</section>
						);
					} ) }
					{ 0 === groups.size && <p class="bd-note bd-home-empty">Nothing yet. What you build shows here.</p> }
				</div> }
				{ ! recentOpen && <div class="is-grow bd-home-spacer" /> }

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
