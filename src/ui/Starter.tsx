import { useEffect, useRef, useState } from 'preact/hooks';
import type { PageRow, SandboxState, Site, TripTemplates } from '../shared/types';
import { api } from './api';
import { prepare } from './attach';
import { Icon } from './icons';
import { plainTitle, titleFrom } from './title';
import { firstPicks, templateStart, type Mode, type TemplatePicks } from './trip-mode';

const MOD = /Mac|iPhone|iPad/.test( navigator.platform ) ? '⌘' : 'Ctrl';

/** Prompts to start from. Each fills the box; nothing is sent until asked. */
const STARTERS: { label: string; text: string }[] = [
	{ label: 'Landing page', text: 'A landing page for ' },
	{ label: 'About page', text: 'An about page that tells the story of ' },
	{ label: 'Pricing page', text: 'A pricing page with three plans for ' },
	{ label: 'Contact page', text: 'A contact page with a short intro, a form and the opening hours for ' },
];

/**
 * Trip pages, on a site with Blicks Kits: three art directions tried and kept (QA/blicks-design/
 * prompts). `t` is what is built: one trip's page (the site's first trip, which the author can
 * change) or, in Trip template mode, the template every trip uses.
 */
const TRIP_STARTERS: { label: string; text: ( trip: string ) => string }[] = [
	{ label: 'Trip · cinematic', text: ( t ) => `${ t }. Cinematic and dark: the brand's deepest colour as the page background, the title over a full-height photo, the trip's photos edge to edge, light type and one bright call to action. The booking stays in view while you read.` },
	{ label: 'Trip · magazine', text: ( t ) => `${ t }, styled like a travel magazine feature: a full-screen cover photo with the title set huge over it, a short standfirst, numbered chapters, a pull quote between chapters, and the booking card pinned beside the story.` },
	{ label: 'Trip · free hand', text: ( t ) => `${ t }, with a free hand: don't follow the site's theme or brand colours. Invent your own art direction for this trip and its place — palette, type and layout — and make it as bold and unexpected as you like: oversized type, broken grids, overlapping photos, full-bleed colour. Keep the booking easy to find and everything readable on a phone.` },
	{ label: 'Trip · field journal', text: ( t ) => `${ t } as a field journal: warm paper background, photos as tilted prints with short handwritten-style captions, a tall photo pinned beside the day-by-day, and the booking panel next to what's included.` },
];

export type StartInput = { postId?: number; title: string; restBase?: string; restId?: string; previewWith?: number };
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
	const waiting = !! site?.builtin && 'ready' !== props.sandbox?.status;
	const pages = useSitePages( site, waiting );
	const [ target, setTarget ] = useState( 'new' );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const box = useRef<HTMLTextAreaElement>( null );
	const picker = useRef<HTMLInputElement>( null );
	// Trip template mode: the templates the site opens and the trips to preview them with.
	const [ mode, setMode ] = useState<Mode>( 'page' );
	const [ found, setFound ] = useState<TripTemplates | null>( null );
	const [ picks, setPicks ] = useState<TemplatePicks>( { template: '', trip: '' } );

	useEffect( () => setTarget( 'new' ), [ site?.id ] );

	// A site with trips (Blicks Kits) also gets the trip-page starters, its first trip filled in.
	const [ trip, setTrip ] = useState( '' );
	useEffect( () => {
		setTrip( '' );
		if ( 'page' !== mode || ! site || waiting ) {
			return;
		}
		let live = true;
		api.tripTemplates( site.id ).then( ( r ) => live && setTrip( r.trips[ 0 ] ? `${ r.trips[ 0 ].title } (trip ${ r.trips[ 0 ].id })` : '' ) ).catch( () => undefined );
		return () => {
			live = false;
		};
	}, [ mode, site?.id, waiting ] );

	useEffect( () => {
		setFound( null );
		if ( 'template' !== mode || ! site || waiting ) {
			return;
		}
		let live = true;
		api.tripTemplates( site.id ).then( ( r ) => {
			if ( live ) {
				setFound( r );
				setPicks( firstPicks( r ) );
			}
		} ).catch( ( e ) => live && setFound( { templates: [], trips: [], error: ( e as Error ).message } ) );
		return () => {
			live = false;
		};
	}, [ mode, site?.id, waiting ] );

	useEffect( () => box.current?.focus(), [ site?.id ] );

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
			const chosen = 'template' === mode ? templateStart( found, picks ) : null;
			if ( chosen && 'error' in chosen ) {
				throw new Error( chosen.error );
			}
			const input: StartInput = chosen ? chosen.input
				: ! picked ? { title: titleFrom( text ) }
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
				placeholder={ 'template' === mode ? 'What should change on every trip page?' : picked ? `What should change on ${ picked.title }?` : chat ? 'Describe the page, or paste a screenshot…' : 'A landing page for a small coffee roaster, warm and simple…' }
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

	const tpl = found?.templates.find( ( t ) => t.id === picks.template );
	const where = (
		<>
			<div class="bd-seg bd-gs-seg bd-mode" role="group" aria-label="Work on">
				<button aria-pressed={ 'page' === mode } onClick={ () => setMode( 'page' ) }>Page</button>
				<button aria-pressed={ 'template' === mode } onClick={ () => setMode( 'template' ) }>Trip template</button>
			</div>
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
				{ 'template' === mode && found && found.templates.length > 0 && <>
					<label class="bd-home-pick">
						<Icon name="draft" small />
						<span class="bd-sr">Template</span>
						<select class="bd-fld" value={ picks.template } onChange={ ( e ) => setPicks( { ...picks, template: ( e.target as HTMLSelectElement ).value } ) }>
							{ found.templates.map( ( t ) => <option value={ t.id }>{ plainTitle( t.title ) }</option> ) }
						</select>
					</label>
					<label class="bd-home-pick">
						<Icon name="image" small />
						<span class="bd-sr">Preview with trip</span>
						<select class="bd-fld" value={ picks.trip } disabled={ 0 === found.trips.length } onChange={ ( e ) => setPicks( { ...picks, trip: ( e.target as HTMLSelectElement ).value } ) }>
							{ 0 === found.trips.length && <option value="">No trips</option> }
							{ found.trips.map( ( t ) => <option value={ String( t.id ) }>Preview with { plainTitle( t.title ) }</option> ) }
						</select>
					</label>
				</> }
				{ 'page' === mode && <label class="bd-home-pick">
					<Icon name="draft" small />
					<span class="bd-sr">Build on</span>
					<select class="bd-fld" value={ target } disabled={ null === pages } onChange={ ( e ) => setTarget( ( e.target as HTMLSelectElement ).value ) }>
						<option value="new">{ null === pages ? ( waiting ? 'New page (sandbox starting)' : 'New page (loading…)' ) : 'New page' }</option>
						{ of( 'pages' ).length > 0 && <optgroup label="Pages">{ of( 'pages' ).map( ( p ) => <option value={ key( p ) }>{ plainTitle( p.title ) } ({ p.status })</option> ) }</optgroup> }
						{ of( 'template-parts' ).length > 0 && <optgroup label="Headers and footers">{ of( 'template-parts' ).map( ( p ) => <option value={ key( p ) }>{ plainTitle( p.title ) }</option> ) }</optgroup> }
						{ of( 'templates' ).length > 0 && <optgroup label="Templates">{ of( 'templates' ).map( ( p ) => <option value={ key( p ) }>{ plainTitle( p.title ) }</option> ) }</optgroup> }
					</select>
				</label> }
			</div>
			{ 'template' === mode && ! found && <p class="bd-caption">{ waiting ? 'The sandbox is still starting.' : 'Asking the site for its trip templates…' }</p> }
			{ 'template' === mode && found?.error && <p class="bd-home-warn" role="status"><Icon name="error" small />{ found.error }</p> }
			{ 'template' === mode && tpl && found && found.trips.length > 0 && <p class="bd-home-warn"><Icon name="draft" small />No draft: each change is live at once on every trip that uses “{ plainTitle( tpl.title ) }”. Undo is in the turns menu.</p> }
			{ 'page' === mode && sitewide && <p class="bd-home-warn"><Icon name="draft" small />The agent works on a draft copy of this { 'templates' === picked!.restBase ? 'template' : 'header or footer' }. { site?.builtin ? 'The sandbox' : site?.name } keeps the original until you press Publish.</p> }
		</>
	);

	const fill = ( value: string ) => {
		setText( value );
		requestAnimationFrame( () => {
			box.current?.focus();
			box.current?.setSelectionRange( value.length, value.length );
		} );
	};

	// Trip template mode: the same directions, for the template every trip page uses.
	const templateStarters = 'template' === mode && !! found?.templates.length && (
		<div class="bd-home-starters" role="group" aria-label="Start from">
			{ TRIP_STARTERS.map( ( s ) => {
				const value = s.text( 'Redesign this trip template, used by every trip page' );
				return <button class="bd-btn is-sm bd-home-starter" title={ value } onClick={ () => fill( value ) }>{ s.label.replace( 'Trip · ', '' ) }</button>;
			} ) }
		</div>
	);

	const starters = ! picked && 'page' === mode && (
		<div class="bd-home-starters" role="group" aria-label="Start from">
			{ [ ...STARTERS, ...( trip ? TRIP_STARTERS.map( ( s ) => ( { label: s.label, text: s.text( `A single trip page for ${ trip }` ) } ) ) : [] ) ].map( ( s ) => (
				<button class="bd-btn is-sm bd-home-starter" title={ s.text } onClick={ () => {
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
					{ starters }{ templateStarters }{ templateStarters }
				</div>
				{ composer }
			</div>
		);
	}
	return (
		<>
			{ composer }
			{ where }
			{ starters }{ templateStarters }
		</>
	);
}
