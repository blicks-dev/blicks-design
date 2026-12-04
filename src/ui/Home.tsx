import type { SandboxState, SessionSummary, Site } from '../shared/types';
import { Icon, Logo } from './icons';
import { Starter, type StartFn } from './Starter';
import { age, nest } from './Switcher';

export type { StartInput } from './Starter';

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
	// The daemon sends them newest first. Sub-tasks sit under their chat.
	const recent = nest( props.sessions ).slice( 0, 16 );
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

				<h3 class="bd-micro bd-home-label">Recent chats</h3>
				<div class="bd-home-list is-grow">
					{ recent.map( ( { s, depth } ) => (
						<button class={ `bd-node bd-home-session${ depth ? ' is-sub' : '' }` } style={ depth ? { '--depth': depth } : undefined } title={ s.title } onClick={ () => props.onOpen( s.id ) }>
							{ depth > 0 && <Icon name="subdirectory_arrow_right" small /> }
							<span>{ s.title }<small>{ depth ? 'Sub-task' : names.get( s.siteId ) ?? 'Removed site' }</small></span>
							<span class="bd-age">{ age( s.updatedAt ) }</span>
						</button>
					) ) }
					{ 0 === recent.length && <p class="bd-note bd-home-empty">Nothing yet. What you build shows here.</p> }
				</div>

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
