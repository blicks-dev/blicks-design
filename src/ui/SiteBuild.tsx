import { useEffect, useState } from 'preact/hooks';
import type { Site, SiteBuild as Build, SiteBuildItem, SitePlan, SitePlanPage, SiteStyle } from '../shared/types';
import { api } from './api';
import { Icon } from './icons';

/**
 * Building a whole site from one brief: a plan to change first, then every page built at once,
 * each in its own chat, all as drafts until the author publishes the lot.
 */

const STATE: Record<SiteBuildItem[ 'state' ], { label: string; tone: string }> = {
	waiting: { label: 'Waiting', tone: 'is-quiet' },
	building: { label: 'Building', tone: 'is-on' },
	done: { label: 'Draft · checked', tone: 'is-on' },
	failed: { label: 'Stopped', tone: 'is-warn' },
	live: { label: 'Live', tone: 'is-ok' },
};

function Swatches( { style }: { style: SiteStyle } ) {
	return (
		<span class="bd-sb-dots" aria-hidden="true">
			{ [ 'background', 'primary', 'accent', 'foreground' ].map( ( k ) => <i style={ { background: style.colors[ k ] } } /> ) }
		</span>
	);
}

function PlanEditor( props: { plan: SitePlan; style: number; busy: boolean; live: string | null; onChange: ( plan: SitePlan ) => void; onStyle: ( i: number ) => void; onBuild: () => void; onBack: () => void } ) {
	const { plan } = props;
	const setPage = ( i: number, change: Partial<SitePlanPage> ) => props.onChange( { ...plan, pages: plan.pages.map( ( p, j ) => ( j === i ? { ...p, ...change } : p ) ) } );
	const setFront = ( i: number ) => props.onChange( { ...plan, pages: plan.pages.map( ( p, j ) => ( { ...p, front: j === i } ) ) } );
	const remove = ( i: number ) => {
		const pages = plan.pages.filter( ( _, j ) => j !== i );
		if ( pages.length && ! pages.some( ( p ) => p.front ) ) {
			pages[ 0 ] = { ...pages[ 0 ], front: true };
		}
		props.onChange( { ...plan, pages } );
	};
	const [ sure, setSure ] = useState( false );
	const ok = plan.pages.length > 0 && plan.pages.every( ( p ) => p.title.trim() ) && ( ! props.live || sure );
	return (
		<div class="bd-sb">
			<header class="bd-sb-head">
				<div>
					<p class="bd-sb-eyebrow">Site plan</p>
					<input class="bd-fld bd-sb-title" aria-label="Site name" value={ plan.title } onInput={ ( e ) => props.onChange( { ...plan, title: ( e.target as HTMLInputElement ).value } ) } />
				</div>
				<span class="bd-grow" />
				<button class="bd-btn is-quiet" onClick={ props.onBack }>Change the brief</button>
				<button class="bd-btn is-primary" disabled={ ! ok || props.busy } onClick={ props.onBuild }>
					<Icon name={ props.busy ? 'progress_activity' : 'check' } spin={ props.busy } />{ props.busy ? 'Starting…' : 'Build site' }
				</button>
			</header>
			<div class="bd-sb-cols">
				<section class="bd-sb-main" aria-label="Pages">
					<h3>Pages <small>{ plan.pages.length } of at most 8</small></h3>
					{ plan.pages.map( ( p, i ) => (
						<div class="bd-sb-page">
							<div class="bd-sb-row">
								<input class="bd-fld" aria-label={ `Page ${ i + 1 } title` } value={ p.title }
									onInput={ ( e ) => setPage( i, { title: ( e.target as HTMLInputElement ).value, slug: '' } ) } />
								<label class="bd-sb-front"><input type="radio" name="bd-sb-front" checked={ p.front } onChange={ () => setFront( i ) } />Front page</label>
								<button class="bd-btn is-quiet is-icon is-sm" aria-label={ `Remove ${ p.title || 'this page' }` } title="Remove" onClick={ () => remove( i ) }><Icon name="close" /></button>
							</div>
							<textarea class="bd-fld" rows={ 2 } aria-label={ `What ${ p.title || 'this page' } holds` } value={ p.sections }
								onInput={ ( e ) => setPage( i, { sections: ( e.target as HTMLTextAreaElement ).value } ) } />
						</div>
					) ) }
					{ plan.pages.length < 8 && (
						<button class="bd-btn is-sm bd-sb-add" onClick={ () => props.onChange( { ...plan, pages: [ ...plan.pages, { title: 'New page', slug: '', sections: '', front: false } ] } ) }>
							<Icon name="add" />Add a page
						</button>
					) }
				</section>
				<section class="bd-sb-side" aria-label="Look and parts">
					<h3>Colours and fonts <small>Set site-wide before the pages are built</small></h3>
					<div class="bd-sb-styles" role="radiogroup" aria-label="Colours and fonts">
						{ plan.styles.map( ( s, i ) => (
							<button role="radio" aria-checked={ i === props.style } class={ `bd-sb-style${ i === props.style ? ' is-on' : '' }` } onClick={ () => props.onStyle( i ) }>
								<Swatches style={ s } />
								<span><strong>{ s.name }{ s.kit && <span class="bd-badge is-on bd-sb-look">Your look</span> }</strong><small>{ s.kit ? 'Saved look, applied whole' : `${ s.heading } headings, ${ s.body } body` }</small></span>
								{ i === props.style && <Icon name="check" /> }
							</button>
						) ) }
					</div>
					<h3>Header</h3>
					<textarea class="bd-fld" rows={ 2 } aria-label="What the header holds" value={ plan.header } onInput={ ( e ) => props.onChange( { ...plan, header: ( e.target as HTMLTextAreaElement ).value } ) } />
					<h3>Footer</h3>
					<textarea class="bd-fld" rows={ 2 } aria-label="What the footer holds" value={ plan.footer } onInput={ ( e ) => props.onChange( { ...plan, footer: ( e.target as HTMLTextAreaElement ).value } ) } />
					<p class="bd-sb-note"><Icon name="image" small />Prices, dates and names are left as placeholders to fill in. Every page is built as a draft.</p>
					{ props.live && (
						<label class="bd-sb-live">
							<input type="checkbox" checked={ sure } onChange={ ( e ) => setSure( ( e.target as HTMLInputElement ).checked ) } />
							<span><strong>Colours, fonts and the site name change on { props.live } straight away.</strong> They are site-wide, so visitors see them before any page is published.</span>
						</label>
					) }
				</section>
			</div>
		</div>
	);
}

function Progress( props: { build: Build; site: Site; busy: boolean; onOpen: ( id: string ) => void; onPublish: () => void; onNew: () => void } ) {
	const { build } = props;
	const items = [ ...build.parts, ...build.pages ];
	const finished = items.filter( ( i ) => 'done' === i.state || 'live' === i.state ).length;
	const title = 'published' === build.status ? `${ build.plan.title } is live`
		: 'building' === build.status ? `Building ${ build.plan.title }` : build.plan.title;
	const eyebrow = 'building' === build.status ? `${ finished } of ${ items.length } built`
		: 'publishing' === build.status ? 'Publishing…' : 'published' === build.status ? 'Published' : 'Review · all drafts';
	return (
		<div class="bd-sb">
			<header class="bd-sb-head">
				<div>
					<p class="bd-sb-eyebrow">{ eyebrow }</p>
					<h2>{ title }</h2>
				</div>
				<span class="bd-grow" />
				{ ( 'published' === build.status || 'failed' === build.status ) && <button class="bd-btn is-quiet" onClick={ props.onNew }>Build another site</button> }
				{ 'review' === build.status && (
					<button class="bd-btn is-primary" disabled={ props.busy || ! items.some( ( i ) => 'done' === i.state ) } onClick={ props.onPublish }>
						<Icon name={ props.busy ? 'progress_activity' : 'public' } spin={ props.busy } />{ props.busy ? 'Publishing…' : 'Publish site' }
					</button>
				) }
				{ 'published' === build.status && <a class="bd-btn is-primary" href={ `${ props.site.url }/` } target="_blank" rel="noreferrer">View site<Icon name="open_in_new" /></a> }
			</header>
			{ build.error && <p class="bd-error">{ build.error }</p> }
			{ build.steps.length > 0 && (
				<ul class="bd-sb-steps" aria-label="Done so far">
					{ build.steps.map( ( s ) => <li><Icon name="check_circle" small />{ s }</li> ) }
				</ul>
			) }
			<ul class="bd-sb-grid" aria-label="Pages and parts">
				{ items.map( ( item ) => {
					const s = STATE[ item.state ];
					return (
						<li class={ `bd-sb-card is-${ item.state }` }>
							<div class="bd-sb-card-top">
								<strong>{ item.title }</strong>
								{ item.front && <span class="bd-badge is-on" title="The home page once published"><Icon name="home" small />Front</span> }
								<span class="bd-grow" />
								<span class={ `bd-badge ${ s.tone }` }>{ 'building' === item.state && <Icon name="progress_activity" small spin /> }{ s.label }</span>
							</div>
							<div class="bd-sb-bar" aria-hidden="true"><i style={ { width: 'waiting' === item.state ? '0' : 'building' === item.state ? '55%' : '100%' } } /></div>
							{ item.error && <p class="bd-sb-why">{ item.error }</p> }
							{ item.sessionId && 'waiting' !== item.state && (
								<button class="bd-btn is-sm is-quiet bd-sb-open" onClick={ () => props.onOpen( item.sessionId! ) }>
									<Icon name="forum" />{ 'building' === item.state ? 'Watch' : 'Open and refine' }
								</button>
							) }
						</li>
					);
				} ) }
			</ul>
			{ 'building' === build.status && <p class="bd-sb-note">Pages build three at a time, each in its own chat. You can open one to watch it, or leave this running.</p> }
		</div>
	);
}

export function SiteBuild( props: { site: Site; onOpen: ( sessionId: string ) => void } ) {
	const { site } = props;
	const [ brief, setBrief ] = useState( '' );
	const [ plan, setPlan ] = useState<SitePlan | null>( null );
	const [ style, setStyle ] = useState( 0 );
	const [ build, setBuild ] = useState<Build | null>( null );
	const [ busy, setBusy ] = useState<'' | 'plan' | 'build' | 'publish'>( '' );
	const [ error, setError ] = useState( '' );

	// A build that is running or waiting for review opens where it is.
	useEffect( () => {
		void api.builds().then( ( r ) => {
			const open = r.builds.find( ( b ) => b.siteId === site.id && 'published' !== b.status );
			if ( open ) {
				setBuild( open );
			}
		} ).catch( () => null );
	}, [ site.id ] );

	const moving = build && ( 'building' === build.status || 'publishing' === build.status );
	useEffect( () => {
		if ( ! build || ! moving ) {
			return;
		}
		const timer = setInterval( () => void api.build( build.id ).then( ( r ) => setBuild( r.build ) ).catch( () => null ), 2000 );
		return () => clearInterval( timer );
	}, [ build?.id, moving ] );

	const act = async ( kind: 'plan' | 'build' | 'publish', work: () => Promise<void> ) => {
		setBusy( kind );
		setError( '' );
		try {
			await work();
		} catch ( e ) {
			setError( ( e as Error ).message );
		} finally {
			setBusy( '' );
		}
	};

	if ( build ) {
		return (
			<>
				{ error && <p class="bd-error bd-sb-error">{ error }</p> }
				<Progress build={ build } site={ site } busy={ 'publish' === busy } onOpen={ props.onOpen }
					onPublish={ () => void act( 'publish', async () => setBuild( ( await api.publishBuild( build.id ) ).build ) ) }
					onNew={ () => {
						setBuild( null );
						setPlan( null );
						setBrief( '' );
					} } />
			</>
		);
	}

	if ( plan ) {
		return (
			<>
				{ error && <p class="bd-error bd-sb-error">{ error }</p> }
				<PlanEditor plan={ plan } style={ style } busy={ 'build' === busy } live={ site.builtin ? null : site.name } onChange={ setPlan } onStyle={ setStyle } onBack={ () => setPlan( null ) }
					onBuild={ () => void act( 'build', async () => setBuild( ( await api.buildSite( site.id, brief, plan, style, ! site.builtin ) ).build ) ) } />
			</>
		);
	}

	return (
		<div class="bd-sb bd-sb-brief">
			<h2>Build a whole site</h2>
			<p>Describe the business or project. You get a plan of pages, header, footer and colours to change before anything is built. Every page is built as a draft.</p>
			{ ! site.builtin && <p class="bd-sb-note"><Icon name="warning" small />Made for a new site: the build adds pages and sets the colours, fonts and name of { site.name }.</p> }
			<label class="bd-gs-q" for="bd-sb-brief">What is the site for, and who is it for?</label>
			<textarea id="bd-sb-brief" class="bd-fld" rows={ 6 } value={ brief } placeholder="A site for a small pottery studio in Leeds: weekend wheel classes, a shop for mugs and bowls, private bookings. Warm and calm."
				onInput={ ( e ) => setBrief( ( e.target as HTMLTextAreaElement ).value ) } />
			{ error && <p class="bd-error">{ error }</p> }
			<div class="bd-gs-row">
				<span class="bd-grow" />
				<button class="bd-btn is-primary" disabled={ brief.trim().length < 10 || '' !== busy }
					onClick={ () => void act( 'plan', async () => {
						const made = await api.planSite( site.id, brief.trim() );
						setPlan( made.plan );
						setStyle( 0 );
					} ) }>
					<Icon name={ 'plan' === busy ? 'progress_activity' : 'add_task' } spin={ 'plan' === busy } />{ 'plan' === busy ? 'Planning… about 30 seconds' : 'Make a plan' }
				</button>
			</div>
		</div>
	);
}
