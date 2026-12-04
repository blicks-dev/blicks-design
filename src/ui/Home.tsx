import { useEffect, useRef, useState } from 'preact/hooks';
import type { PageRow, SandboxState, SessionSummary, Site } from '../shared/types';
import { api, type ImageSources } from './api';
import { prepare } from './attach';
import { Icon, Logo } from './icons';
import { age } from './Switcher';
import { titleFrom } from './title';

const MOD = /Mac|iPhone|iPad/.test( navigator.platform ) ? '⌘' : 'Ctrl';

/** Prompts to start from. Each fills the box; nothing is sent until asked. */
const STARTERS: { label: string; text: string }[] = [
	{ label: 'Landing page', text: 'A landing page for ' },
	{ label: 'About page', text: 'An about page that tells the story of ' },
	{ label: 'Pricing page', text: 'A pricing page with three plans for ' },
	{ label: 'Contact page', text: 'A contact page with a short intro, a form and the opening hours for ' },
];

export type StartInput = { postId?: number; title: string; restBase?: string; restId?: string };

const key = ( p: PageRow ) => p.restId ? `${ p.restBase }:${ p.restId }` : String( p.id );

/**
 * The first screen: what to build, on which site, and on what. Sending starts the session and
 * passes the message on, in one go. The side lists the sites and every recent session.
 */
export function Home( props: {
	sites: Site[];
	sessions: SessionSummary[];
	sandbox: SandboxState | null;
	images: ImageSources | null;
	onImageSources: () => void;
	cli: string;
	onSettings: () => void;
	siteId: string;
	onPickSite: ( id: string ) => void;
	onAddSite: () => void;
	onRemoveSite: ( site: Site ) => void;
	onOpen: ( id: string ) => void;
	onStart: ( site: Site, input: StartInput, text: string, files: { name: string; data: string }[] ) => Promise<void>;
} ) {
	const [ text, setText ] = useState( '' );
	const [ files, setFiles ] = useState<File[]>( [] );
	const [ pages, setPages ] = useState<PageRow[] | null>( null );
	const [ target, setTarget ] = useState( 'new' );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const box = useRef<HTMLTextAreaElement>( null );
	const picker = useRef<HTMLInputElement>( null );

	const site = props.sites.find( ( s ) => s.id === props.siteId ) ?? props.sites[ 0 ] ?? null;
	const waiting = !! site?.builtin && 'ready' !== props.sandbox?.status;
	const names = new Map( props.sites.map( ( s ) => [ s.id, s.name ] ) );
	const recent = props.sessions.slice().sort( ( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt ) ).slice( 0, 12 );

	// What the site has to build on. The sandbox has nothing to list until it is up.
	useEffect( () => {
		setTarget( 'new' );
		setPages( null );
		if ( ! site || waiting ) {
			return;
		}
		let live = true;
		api.pages( site.id ).then( ( r ) => live && setPages( r.pages ) )
			.catch( () => live && setPages( [] ) );
		return () => {
			live = false;
		};
	}, [ site?.id, waiting ] );

	useEffect( () => box.current?.focus(), [] );

	const of = ( restBase: string ) => pages?.filter( ( p ) => p.restBase === restBase ) ?? [];
	const picked = pages?.find( ( p ) => key( p ) === target ) ?? null;
	const sitewide = !! picked && 'pages' !== picked.restBase;

	const start = async () => {
		if ( ! site || ! text.trim() || busy ) {
			return;
		}
		if ( waiting ) {
			setError( 'error' === props.sandbox?.status ? props.sandbox.error : 'The sandbox is still starting. Try again in a moment.' );
			return;
		}
		setBusy( true );
		setError( '' );
		try {
			const input: StartInput = ! picked ? { title: titleFrom( text ) }
				: picked.restId ? { title: picked.title, restBase: picked.restBase, restId: picked.restId }
				: { postId: picked.id, title: picked.title };
			await props.onStart( site, input, text.trim(), ( await Promise.all( files.map( prepare ) ) ).flat() );
		} catch ( err ) {
			setError( ( err as Error ).message );
			setBusy( false );
		}
	};

	const attach = ( added: File[] ) => setFiles( ( had ) => [ ...had, ...added ].slice( 0, 8 ) );

	return (
		<div class="bd-home">
			<nav class="bd-home-side" aria-label="Sites and sessions">
				<div class="bd-home-brand"><Logo /><span>Blicks Design</span></div>

				<h3 class="bd-micro bd-home-label">Sites</h3>
				<div class="bd-home-list">
					{ props.sites.map( ( s ) => (
						<div class="bd-pop-row">
							<button class="bd-node" aria-current={ s.id === site?.id ? 'true' : undefined } onClick={ () => props.onPickSite( s.id ) }>
								<span>{ s.name }</span>
								{ s.builtin && props.sandbox && 'ready' !== props.sandbox.status
									? <span class={ `bd-badge ${ 'error' === props.sandbox.status ? 'is-err' : 'is-warn' }` } title={ props.sandbox.error }>{ 'error' === props.sandbox.status ? 'Failed' : 'Starting' }</span>
									: <span class="bd-age">{ props.sessions.filter( ( x ) => x.siteId === s.id ).length || '' }</span> }
							</button>
							{ ! s.builtin && <button class="bd-btn is-quiet is-icon is-sm" aria-label={ `Remove ${ s.name }` } title="Remove this site" onClick={ () => props.onRemoveSite( s ) }><Icon name="delete" small /></button> }
						</div>
					) ) }
					<button class="bd-node bd-home-add" onClick={ props.onAddSite }><Icon name="add" small /><span>Add a site</span></button>
				</div>

				<h3 class="bd-micro bd-home-label">Recent</h3>
				<div class="bd-home-list is-grow">
					{ recent.map( ( s ) => (
						<button class="bd-node bd-home-session" title={ s.title } onClick={ () => props.onOpen( s.id ) }>
							<span>{ s.title }<small>{ names.get( s.siteId ) ?? 'Removed site' }</small></span>
							<span class="bd-age">{ age( s.updatedAt ) }</span>
						</button>
					) ) }
					{ 0 === recent.length && <p class="bd-note bd-home-empty">Nothing yet. What you build shows here.</p> }
				</div>

				<button class="bd-node bd-home-foot" onClick={ props.onImageSources } title="Where the agent gets photos for a build">
					<span class="bd-home-foot-name"><Icon name="image" small />Image sources</span>
					{ props.images && <span class="bd-age">{ [ props.images.pexels && 'Pexels', props.images.pixabay && 'Pixabay' ].filter( Boolean ).join( ' + ' ) || 'Openverse' }</span> }
				</button>
				<button class="bd-node bd-home-foot" onClick={ props.onSettings } title="The CLI and model that build, and your instructions for every chat">
					<span class="bd-home-foot-name"><Icon name="settings" small />Settings</span>
					<span class="bd-age">{ props.cli }</span>
				</button>
			</nav>

			<main class="bd-home-main">
				<div class="bd-home-center">
					<h1>What would you like to build?</h1>
					<p class="bd-home-sub">Describe it. It is built on a draft, and nothing is public until you publish.</p>

					<div class="bd-composer bd-home-box"
						onDragOver={ ( e ) => e.preventDefault() }
						onDrop={ ( e ) => {
							e.preventDefault();
							attach( Array.from( e.dataTransfer?.files ?? [] ) );
						} }>
						{ files.length > 0 && (
							<div class="bd-composer-files">
								{ files.map( ( f, i ) => (
									<button class="bd-badge is-quiet" title="Remove this file" onClick={ () => setFiles( files.filter( ( _, j ) => j !== i ) ) }>
										{ f.name }<Icon name="close" />
									</button>
								) ) }
							</div>
						) }
						<textarea ref={ box } value={ text } aria-label="What to build"
							placeholder={ picked ? `What should change on ${ picked.title }?` : 'A landing page for a small coffee roaster, warm and simple…' }
							onInput={ ( e ) => setText( ( e.target as HTMLTextAreaElement ).value ) }
							onPaste={ ( e ) => {
								const pasted = Array.from( e.clipboardData?.files ?? [] );
								if ( pasted.length ) {
									e.preventDefault();
									attach( pasted );
								}
							} }
							onKeyDown={ ( e ) => {
								if ( 'Enter' === e.key && ( e.metaKey || e.ctrlKey ) ) {
									e.preventDefault();
									void start();
								}
							} } />
						{ error && <p class="bd-error">{ error }</p> }
						<div class="bd-composer-row">
							<input ref={ picker } type="file" accept="image/*,.html,.json,.css,.md,.txt" multiple hidden
								onChange={ ( e ) => {
									const input = e.target as HTMLInputElement;
									attach( Array.from( input.files ?? [] ) );
									input.value = '';
								} } />
							<button class="bd-btn is-quiet is-icon" aria-label="Attach a file" title="Attach a file. You can also paste or drop a screenshot." onClick={ () => picker.current?.click() }>
								<Icon name="attach_file" />
							</button>
							<span class="bd-grow" />
							<span class="bd-caption">{ busy ? 'Starting…' : `${ MOD } Enter to send` }</span>
							<button class="bd-btn is-primary is-icon" aria-label="Start" title="Start" disabled={ ! text.trim() || ! site || busy } onClick={ () => void start() }>
								<Icon name={ busy ? 'progress_activity' : 'arrow_upward' } spin={ busy } />
							</button>
						</div>
					</div>

					<div class="bd-home-where">
						<label class="bd-home-pick">
							<Icon name="language" small />
							<span class="bd-sr">Site</span>
							<select class="bd-fld" value={ site?.id ?? '' } onChange={ ( e ) => {
								const id = ( e.target as HTMLSelectElement ).value;
								'+' === id ? props.onAddSite() : props.onPickSite( id );
							} }>
								{ props.sites.map( ( s ) => <option value={ s.id }>{ s.name }</option> ) }
								<option value="+">Add a site…</option>
							</select>
						</label>
						<label class="bd-home-pick">
							<Icon name="draft" small />
							<span class="bd-sr">Build on</span>
							<select class="bd-fld" value={ target } disabled={ null === pages } onChange={ ( e ) => setTarget( ( e.target as HTMLSelectElement ).value ) }>
								<option value="new">{ null === pages ? ( waiting ? 'New page (sandbox starting)' : 'New page (loading…)' ) : 'New page' }</option>
								{ of( 'pages' ).length > 0 && <optgroup label="Pages">{ of( 'pages' ).map( ( p ) => <option value={ key( p ) }>{ p.title } ({ p.status })</option> ) }</optgroup> }
								{ of( 'template-parts' ).length > 0 && <optgroup label="Headers and footers">{ of( 'template-parts' ).map( ( p ) => <option value={ key( p ) }>{ p.title }</option> ) }</optgroup> }
								{ of( 'templates' ).length > 0 && <optgroup label="Templates">{ of( 'templates' ).map( ( p ) => <option value={ key( p ) }>{ p.title }</option> ) }</optgroup> }
							</select>
						</label>
					</div>
					{ sitewide && <p class="bd-home-warn"><Icon name="warning" small />A { 'templates' === picked!.restBase ? 'template' : 'header or footer' } has no draft: each write shows on { site?.builtin ? 'the sandbox' : site?.name } at once. Every write can be undone.</p> }

					{ ! picked && (
						<div class="bd-home-starters" role="group" aria-label="Start from">
							{ STARTERS.map( ( s ) => (
								<button class="bd-btn is-sm bd-home-starter" onClick={ () => {
									setText( s.text );
									requestAnimationFrame( () => {
										box.current?.focus();
										box.current?.setSelectionRange( s.text.length, s.text.length );
									} );
								} }>{ s.label }</button>
							) ) }
						</div>
					) }
				</div>
			</main>
		</div>
	);
}
