import { useEffect, useRef, useState } from 'preact/hooks';
import type { PageRow, SandboxState, Site } from '../shared/types';
import { api } from './api';
import { refreshSoon, StartBox } from './StartBox';
import { prepare } from './attach';
import { Icon } from './icons';
import { plainTitle, titleFrom } from './title';

const MOD = /Mac|iPhone|iPad/.test( navigator.platform ) ? '⌘' : 'Ctrl';

/** Prompts to start from. Each fills the box; nothing is sent until asked. */
const STARTERS: { label: string; text: string }[] = [
	{ label: 'Landing page', text: 'A landing page for ' },
	{ label: 'About page', text: 'An about page that tells the story of ' },
	{ label: 'Pricing page', text: 'A pricing page with three plans for ' },
	{ label: 'Contact page', text: 'A contact page with a short intro, a form and the opening hours for ' },
];

export type StartInput = { postId?: number; title: string; restBase?: string; restId?: string };
export type StartFn = ( site: Site, input: StartInput, text: string, files: { name: string; data: string }[] ) => Promise<void>;

const key = ( p: PageRow ) => p.restId ? `${ p.restBase }:${ p.restId }` : String( p.id );

/** What each site has to build on, kept for the app's lifetime so switching back is instant. */
const known = new Map<string, PageRow[]>();

/** A site's pages, headers, footers and templates: from memory at once, then brought up to date. Null while unknown. */
export function useSitePages( site: Site | null, waiting: boolean ): PageRow[] | null {
	const [ pages, setPages ] = useState<PageRow[] | null>( () => ( site && known.get( site.id ) ) ?? null );
	useEffect( () => {
		setPages( ( site && known.get( site.id ) ) ?? null );
		if ( ! site || waiting ) {
			return;
		}
		let live = true;
		api.pages( site.id ).then( ( r ) => {
			known.set( site.id, r.pages );
			live && setPages( r.pages );
		} ).catch( () => live && setPages( ( had ) => had ?? [] ) );
		return () => {
			live = false;
		};
	}, [ site?.id, waiting ] );
	return pages;
}

/**
 * Starting a conversation: what to build, on which site, and on what. Sending creates the
 * session and passes the message on in one go. Used on Home (`page`) and in the editor's chat
 * column when a new conversation is opened there (`chat`).
 */
export function Starter( props: {
	layout: 'page' | 'chat';
	sites: Site[];
	siteId: string;
	sandbox: SandboxState | null;
	onPickSite: ( id: string ) => void;
	onAddSite: () => void;
	onStart: StartFn;
	/** Starting a sub-task of this chat. */
	parentTitle?: string;
} ) {
	const [ text, setText ] = useState( '' );
	const [ files, setFiles ] = useState<File[]>( [] );
	const site = props.sites.find( ( s ) => s.id === props.siteId ) ?? props.sites[ 0 ] ?? null;
	const wp = site?.sandbox ?? null;
	const waiting = !! site?.builtin && 'ready' !== wp?.status;
	const pages = useSitePages( site, waiting );
	const [ target, setTarget ] = useState( 'new' );
	const [ busy, setBusy ] = useState( false );
	const [ retrying, setRetrying ] = useState( false );
	const [ error, setError ] = useState( '' );
	const box = useRef<HTMLTextAreaElement>( null );
	const picker = useRef<HTMLInputElement>( null );

	useEffect( () => setTarget( 'new' ), [ site?.id ] );

	useEffect( () => box.current?.focus(), [ site?.id ] );

	const of = ( restBase: string ) => pages?.filter( ( p ) => p.restBase === restBase ) ?? [];
	const picked = pages?.find( ( p ) => key( p ) === target ) ?? null;
	const sitewide = !! picked && 'pages' !== picked.restBase;

	const start = async () => {
		if ( ! site || ! text.trim() || busy ) {
			return;
		}
		if ( waiting ) {
			setError( 'error' === wp?.status ? wp.error : `${ site?.name ?? 'The sandbox' } is still starting. Try again in a moment.` );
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
	const chat = 'chat' === props.layout;

	const composer = (
		<div class={ `bd-composer${ chat ? '' : ' bd-home-box' }` }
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
				placeholder={ picked ? `What should change on ${ picked.title }?` : chat ? 'Describe the page, or paste a screenshot…' : 'A landing page for a small coffee roaster, warm and simple…' }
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
	);

	const where = (
		<>
			<div class="bd-home-where">
				{ ! chat && (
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
				) }
				{ site && 'error' === wp?.status && (
					<p class="bd-home-warn">{ wp.error || `${ site.name } did not start.` } <button class="bd-link" disabled={ retrying } onClick={ () => {
						setRetrying( true );
						void api.startSandbox( site.id ).then( refreshSoon, ( err ) => setError( ( err as Error ).message ) ).finally( () => setRetrying( false ) );
					} }>{ retrying ? 'Starting…' : 'Try again' }</button></p>
				) }
				{ site && 'stopped' === wp?.status && (
					<p class="bd-home-note">{ false === wp.installed ? `${ site.name } is not set up yet. Setting it up takes about a minute the first time.` : `${ site.name } is stopped.` } <StartBox site={ site } onError={ setError } /></p>
				) }
				<label class="bd-home-pick">
					<Icon name="draft" small />
					<span class="bd-sr">Build on</span>
					<select class="bd-fld" value={ target } disabled={ null === pages } onChange={ ( e ) => setTarget( ( e.target as HTMLSelectElement ).value ) }>
						<option value="new">{ null === pages ? ( 'error' === wp?.status ? 'New page (sandbox did not start)' : 'stopped' === wp?.status ? ( false === wp.installed ? 'New page (sandbox not set up)' : 'New page (sandbox not started)' ) : waiting ? 'New page (sandbox starting)' : 'New page (loading…)' ) : 'New page' }</option>
						{ of( 'pages' ).length > 0 && <optgroup label="Pages">{ of( 'pages' ).map( ( p ) => <option value={ key( p ) }>{ plainTitle( p.title ) } ({ p.status })</option> ) }</optgroup> }
						{ of( 'template-parts' ).length > 0 && <optgroup label="Headers and footers">{ of( 'template-parts' ).map( ( p ) => <option value={ key( p ) }>{ plainTitle( p.title ) }</option> ) }</optgroup> }
						{ of( 'templates' ).length > 0 && <optgroup label="Templates">{ of( 'templates' ).map( ( p ) => <option value={ key( p ) }>{ plainTitle( p.title ) }</option> ) }</optgroup> }
					</select>
				</label>
			</div>
			{ sitewide && <p class="bd-home-warn"><Icon name="draft" small />The agent works on a draft copy of this { 'templates' === picked!.restBase ? 'template' : 'header or footer' }. { site?.name } keeps the original until you press Publish.</p> }
		</>
	);

	const starters = ! picked && (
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
	);

	if ( chat ) {
		return (
			<div class="bd-chat bd-new">
				<div class="bd-msgs bd-new-body">
					{ props.parentTitle ? (
						<div class="bd-new-intro">
							<span class="bd-micro bd-new-kicker"><Icon name="subdirectory_arrow_right" small />Sub-task of “{ props.parentTitle }”</span>
							<h2>What should the sub-task do?</h2>
							<p>Pick what it works on: a header, footer, template, another page or a new one. It has its own draft and Publish, and starts knowing what was decided in “{ props.parentTitle }”.</p>
						</div>
					) : (
						<div class="bd-new-intro">
							<h2>What do you want to do?</h2>
							<p>Describe a new page for { site?.name ?? 'this site' }, or pick one to change. It is built on a draft; nothing is public until you publish.</p>
						</div>
					) }
					{ where }
					{ starters }
				</div>
				{ composer }
			</div>
		);
	}
	return (
		<>
			{ composer }
			{ where }
			{ starters }
		</>
	);
}
