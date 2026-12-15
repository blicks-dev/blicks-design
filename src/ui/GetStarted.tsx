import { useEffect, useRef, useState } from 'preact/hooks';
import type { PageRow, SandboxState, Site } from '../shared/types';
import { Icon } from './icons';
import { SiteBuild } from './SiteBuild';
import { useSitePages, type StartFn, type StartInput } from './Starter';
import { plainTitle } from './title';
import { compose, FEELS, GOALS, KINDS, PAGE_CHANGES, PART_CHANGES, type Answers, type Choice, type Goal } from './questions';

/**
 * The preview side of a new conversation, before there is a page to show: a few questions, each
 * answered with one click, that end in a first message the user can still edit before it is sent.
 * Right after a site is added it also says the site is connected and what the app can do there.
 */

/** Short names for what the site offers, from what the app knows about it. */
function abilities( site: Site ): string[] {
	const builds = 'connect' !== site.kind || site.blicks ? 'Builds with Blicks blocks' : 'Builds with core blocks';
	return [ builds, 'Works on drafts', 'Nothing is public until you publish' ];
}

export function GetStarted( props: {
	site: Site;
	sandbox: SandboxState | null;
	/** True right after the site was added: the panel opens by saying so. */
	justAdded: boolean;
	lead?: preact.ComponentChildren;
	onStart: StartFn;
	/** Opens a chat: used by a whole-site build to show one page's chat. */
	onOpen?: ( sessionId: string ) => void;
} ) {
	const { site } = props;
	const waiting = !! site.builtin && 'ready' !== props.sandbox?.status;
	const pages = useSitePages( site, waiting );
	const [ a, setA ] = useState<Answers>( {} );
	const [ who, setWho ] = useState( '' );
	const [ text, setText ] = useState( '' );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const root = useRef<HTMLElement>( null );
	/** The questions, or the site itself as visitors see it, with no chat needed. */
	const [ view, setView ] = useState<'start' | 'site' | 'build'>( 'start' );
	/** The page shown in View site: '' for the home page, else a page id. */
	const [ shown, setShown ] = useState( '' );

	useEffect( () => {
		setA( {} );
		setWho( '' );
		setError( '' );
		setShown( '' );
	}, [ site.id ] );

	const siteName = site.builtin ? 'The sandbox' : site.name;
	const published = ( pages ?? [] ).filter( ( p ) => 'pages' === p.restBase && 'publish' === p.status );
	// ?page_id= reaches a page whatever the permalinks are; WordPress redirects it to the pretty one.
	const shownUrl = shown ? `${ site.url }/?page_id=${ shown }` : `${ site.url }/`;

	const message = compose( a, site.builtin ? 'the sandbox' : site.name );
	useEffect( () => setText( message ), [ message ] );
	// After an answer the next question takes the focus (its text box, when it has one), so a
	// keyboard user carries on from there. Not on opening: the chat's box keeps that focus.
	const moved = useRef( false );
	const answer = ( next: Answers | ( ( had: Answers ) => Answers ) ) => {
		moved.current = true;
		setA( next );
	};
	useEffect( () => {
		if ( ! moved.current ) {
			return;
		}
		moved.current = false;
		const at = root.current;
		( at?.querySelector<HTMLElement>( '.bd-gs-ask input' ) ?? at?.querySelector<HTMLElement>( '.bd-gs-ask h3' ) ?? at?.querySelector<HTMLElement>( '#bd-gs-text' ) )?.focus();
	}, [ a ] );

	const of = ( restBase: string ) => pages?.filter( ( p ) => p.restBase === restBase && ( 'pages' !== restBase || 'trash' !== p.status ) ) ?? [];
	// Offered while the list is still loading; left out once it is known to be empty.
	const offered = ( g: Goal ) => null === pages || ( 'edit' === g ? of( 'pages' ).length > 0 : 'part' === g ? of( 'template-parts' ).length > 0 : true );

	const start = async () => {
		if ( ! text.trim() || busy ) {
			return;
		}
		if ( waiting ) {
			setError( 'error' === props.sandbox?.status ? props.sandbox.error : 'The sandbox is still starting. Try again in a moment.' );
			return;
		}
		setBusy( true );
		setError( '' );
		const t = a.target;
		const input: StartInput = t
			? ( t.restId ? { title: t.title, restBase: t.restBase, restId: t.restId } : { postId: t.id, title: t.title } )
			: { title: 'ideas' === a.goal ? 'Ideas' : a.kind ? `${ a.kind.label }${ 'landing' === a.kind.id ? '' : ' page' }` : 'New page' };
		try {
			await props.onStart( site, input, text.trim(), [] );
		} catch ( err ) {
			setError( ( err as Error ).message );
			setBusy( false );
		}
	};

	/** One answered question: what was asked and the answer, which reopens the question when clicked. */
	const answered = ( q: string, label: string, reset: Partial<Record<keyof Answers, undefined>> ) => (
		<li class="bd-gs-done">
			<span class="bd-gs-q">{ q }</span>
			<button class="bd-btn is-sm bd-gs-answer" title="Change this answer" onClick={ () => answer( ( had ) => ( { ...had, ...reset } ) ) }>
				<Icon name="check" small /><span>{ label }</span>
			</button>
		</li>
	);

	const ask = ( q: string, body: preact.ComponentChildren, note?: string ) => (
		<li class="bd-gs-ask">
			<h3 tabIndex={ -1 }>{ q }</h3>
			{ note && <p class="bd-gs-note">{ note }</p> }
			{ body }
		</li>
	);

	const chips = ( list: Choice[], pick: ( c: Choice ) => void ) => (
		<div class="bd-gs-chips">
			{ list.map( ( c ) => <button class="bd-btn is-sm bd-home-starter" onClick={ () => pick( c ) }>{ c.label }</button> ) }
		</div>
	);

	const name = ( p: PageRow ) => plainTitle( p.title ) || '(no title)';
	/** The first few as one-click answers, every one of them in the list after. */
	const targets = ( list: PageRow[] ) => null === pages ? <p class="bd-gs-note">Loading what { site.builtin ? 'the sandbox' : site.name } has…</p> : 0 === list.length ? <p class="bd-gs-note">There are none yet. Start over and build a new page instead.</p> : (
		<div class="bd-gs-chips">
			{ list.slice( 0, 8 ).map( ( p ) => (
				<button class="bd-btn is-sm bd-home-starter" title={ p.status && 'publish' !== p.status ? `${ name( p ) } (${ p.status })` : name( p ) }
					onClick={ () => answer( ( had ) => ( { ...had, target: p } ) ) }>{ name( p ) }</button>
			) ) }
			{ list.length > 8 && (
				<select class="bd-fld bd-gs-more" aria-label="Another one" value="" onChange={ ( e ) => {
					const p = list[ Number( ( e.target as HTMLSelectElement ).value ) ];
					p && answer( ( had ) => ( { ...had, target: p } ) );
				} }>
					<option value="">{ `All ${ list.length }…` }</option>
					{ list.map( ( p, i ) => <option value={ i }>{ name( p ) }{ p.status && 'publish' !== p.status ? ` (${ p.status })` : '' }</option> ) }
				</select>
			) }
		</div>
	);

	const steps: preact.JSX.Element[] = [];
	if ( ! a.goal ) {
		steps.push( ask( 'What do you want to do first?', (
			<div class="bd-gs-goals">
				{ GOALS.filter( ( g ) => offered( g.id ) ).map( ( g ) => (
					<button class="bd-gs-goal" onClick={ () => answer( { goal: g.id } ) }>
						<Icon name={ g.icon } />
						<span><strong>{ g.label }</strong><small>{ g.hint }</small></span>
					</button>
				) ) }
			</div>
		) ) );
	} else {
		steps.push( answered( 'What do you want to do first?', GOALS.find( ( g ) => g.id === a.goal )!.label, { goal: undefined, kind: undefined, who: undefined, feel: undefined, target: undefined, change: undefined } ) );
	}

	if ( 'new' === a.goal ) {
		if ( ! a.kind ) {
			steps.push( ask( 'What kind of page?', chips( KINDS, ( c ) => answer( ( had ) => ( { ...had, kind: c } ) ) ) ) );
		} else {
			steps.push( answered( 'What kind of page?', a.kind.label, { kind: undefined, who: undefined, feel: undefined } ) );
			if ( undefined === a.who ) {
				steps.push( ask( 'Who or what is it for?', (
					<form class="bd-gs-who" onSubmit={ ( e ) => {
						e.preventDefault();
						answer( ( had ) => ( { ...had, who } ) );
					} }>
						<input class="bd-fld" value={ who } aria-label="Who or what the page is for" placeholder="A small coffee roaster in Leeds"
							onInput={ ( e ) => setWho( ( e.target as HTMLInputElement ).value ) } />
						<button class="bd-btn is-primary is-sm" type="submit">{ who.trim() ? 'Next' : 'Skip' }</button>
					</form>
				), 'A business, a product, an event. One line is enough.' ) );
			} else {
				steps.push( answered( 'Who or what is it for?', a.who.trim() || 'Skipped', { who: undefined, feel: undefined } ) );
				if ( ! a.feel ) {
					steps.push( ask( 'How should it feel?', chips( FEELS, ( c ) => answer( ( had ) => ( { ...had, feel: c } ) ) ) ) );
				} else {
					steps.push( answered( 'How should it feel?', a.feel.label, { feel: undefined } ) );
				}
			}
		}
	}

	if ( 'edit' === a.goal || 'part' === a.goal ) {
		const which = 'edit' === a.goal ? 'Which page?' : 'Which one?';
		if ( ! a.target ) {
			steps.push( ask( which, targets( of( 'edit' === a.goal ? 'pages' : 'template-parts' ) ),
				'part' === a.goal ? 'The agent works on a draft copy. The site keeps the original until you publish.' : undefined ) );
		} else {
			steps.push( answered( which, name( a.target ), { target: undefined, change: undefined } ) );
			if ( ! a.change ) {
				steps.push( ask( 'What should change?', chips( 'edit' === a.goal ? PAGE_CHANGES : PART_CHANGES, ( c ) => answer( ( had ) => ( { ...had, change: c } ) ) ) ) );
			} else {
				steps.push( answered( 'What should change?', a.change.label, { change: undefined } ) );
			}
		}
	}

	return (
		<section ref={ root } class="bd-panel bd-preview bd-gs" aria-label={ 'site' === view ? `${ siteName } as visitors see it` : 'build' === view ? 'Build a site' : 'Get started' }>
			<div class="bd-bar">
				{ props.lead }
				<div class="bd-seg bd-gs-seg" role="group" aria-label="Show">
					<button aria-pressed={ 'start' === view } onClick={ () => setView( 'start' ) }>Get started</button>
					{ site.builtin && props.onOpen && <button aria-pressed={ 'build' === view } onClick={ () => setView( 'build' ) }>Build a site</button> }
					<button aria-pressed={ 'site' === view } onClick={ () => setView( 'site' ) }>View site</button>
				</div>
				<span class="bd-grow" />
				{ 'site' === view && (
					<>
						<select class="bd-fld bd-gs-more" aria-label="Page to show" value={ shown } onChange={ ( e ) => setShown( ( e.target as HTMLSelectElement ).value ) }>
							<option value="">Home page</option>
							{ published.map( ( p ) => <option value={ String( p.id ) }>{ plainTitle( p.title ) || '(no title)' }</option> ) }
						</select>
						<a class="bd-btn is-quiet is-icon" href={ shownUrl } target="_blank" rel="noreferrer" aria-label="Open in the browser" title="Open in the browser"><Icon name="open_in_new" /></a>
					</>
				) }
			</div>
			{ 'build' === view && props.onOpen ? (
				waiting
					? <p class="bd-variant-note">The sandbox is still starting. Building a site can start as soon as it is up.</p>
					: <div class="bd-gs-build"><SiteBuild site={ site } onOpen={ props.onOpen } /></div>
			) : 'site' === view ? (
				waiting
					? <p class="bd-variant-note">The sandbox is still starting. It shows here as soon as it is up.</p>
					: <iframe class="bd-gs-site" key={ shownUrl } title={ `${ siteName }, as visitors see it` } src={ shownUrl } />
			) : (
			<div class="bd-gs-body">
				<header class="bd-gs-head">
					{ props.justAdded ? (
						<>
							<span class="bd-gs-ok"><Icon name="check_circle" />Connected</span>
							<h2>{ site.name } is ready</h2>
						</>
					) : <h2>Start on { site.builtin ? 'the sandbox' : site.name }</h2> }
					<ul class="bd-gs-can" aria-label="What the app can do here">
						{ abilities( site ).map( ( t ) => <li>{ t }</li> ) }
					</ul>
				</header>

				<ol class="bd-gs-steps">{ steps }</ol>

				{ message && (
					<div class="bd-gs-send">
						<label class="bd-gs-q" for="bd-gs-text">The first message. Change anything before you start.</label>
						<textarea id="bd-gs-text" class="bd-fld" rows={ 4 } value={ text } onInput={ ( e ) => setText( ( e.target as HTMLTextAreaElement ).value ) }
							onKeyDown={ ( e ) => {
								if ( 'Enter' === e.key && ( e.metaKey || e.ctrlKey ) ) {
									e.preventDefault();
									void start();
								}
							} } />
						{ error && <p class="bd-error">{ error }</p> }
						<div class="bd-gs-row">
							<button class="bd-btn is-quiet is-sm" onClick={ () => answer( {} ) }>Start over</button>
							<span class="bd-grow" />
							<button class="bd-btn is-primary" disabled={ ! text.trim() || busy } onClick={ () => void start() }>
								<Icon name={ busy ? 'progress_activity' : 'arrow_upward' } spin={ busy } />{ busy ? 'Starting…' : 'Start' }
							</button>
						</div>
					</div>
				) }

				<p class="bd-gs-foot">Or describe it in your own words in the chat.</p>
			</div>
			) }
		</section>
	);
}
