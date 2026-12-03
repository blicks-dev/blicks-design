import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ChatItem, PageRef, PageRow, PreviewInfo, SandboxState, Session, SessionSummary, Site, Turn } from '../shared/types';
import { api } from './api';
import { Chat } from './Chat';
import { Icon, Logo } from './icons';
import { Preview } from './Preview';
import { AddSite, ConfirmPublish, NewSession, SendToSite } from './Dialogs';

const LAST = 'blicks-design:last-session';

export function App() {
	const [ sites, setSites ] = useState<Site[]>( [] );
	const [ list, setList ] = useState<SessionSummary[]>( [] );
	const [ siteId, setSiteId ] = useState( '' );
	const [ session, setSession ] = useState<Session | null>( null );
	const [ items, setItems ] = useState<ChatItem[]>( [] );
	const [ turns, setTurns ] = useState<Turn[]>( [] );
	const [ streaming, setStreaming ] = useState( '' );
	const [ running, setRunning ] = useState( false );
	const [ startedAt, setStartedAt ] = useState( 0 );
	const [ info, setInfo ] = useState<PreviewInfo | null>( null );
	const [ previewError, setPreviewError ] = useState( '' );
	const [ nonce, setNonce ] = useState( 0 );
	const [ dialog, setDialog ] = useState<'' | 'site' | 'session' | 'publish' | 'send'>( '' );
	const [ pages, setPages ] = useState<PageRow[] | null>( null );
	const [ notice, setNotice ] = useState( '' );
	const [ sandbox, setSandbox ] = useState<SandboxState | null>( null );
	const [ refs, setRefs ] = useState<PageRef[]>( [] );
	const close = useRef<() => void>( () => {} );

	const refresh = useCallback( async () => {
		const state = await api.state();
		setSites( state.sites );
		setList( state.sessions );
		setSandbox( state.sandbox );
		return state;
	}, [] );

	/** A fresh signed URL, then a reload. The token is short-lived, so it is re-minted every time. */
	const loadPreview = useCallback( async ( id: string ) => {
		try {
			setInfo( await api.preview( id ) );
			setPreviewError( '' );
			setNonce( ( n ) => n + 1 );
		} catch ( err ) {
			setPreviewError( ( err as Error ).message );
		}
	}, [] );

	const open = useCallback( ( id: string ) => {
		close.current();
		setSession( null );
		setItems( [] );
		setTurns( [] );
		setStreaming( '' );
		setInfo( null );
		setRefs( [] );
		close.current = api.listen( id, ( event ) => {
			switch ( event.t ) {
				case 'hello':
					setSession( event.session );
					setSiteId( event.session.siteId );
					setItems( event.session.items );
					setTurns( event.session.turns );
					setRunning( event.running );
					break;
				case 'item':
					setItems( ( prev ) => {
						const next = prev.slice();
						next[ event.index ] = event.item;
						return next;
					} );
					if ( 'assistant' === event.item.kind ) {
						setStreaming( '' );
					}
					break;
				case 'delta':
					setStreaming( ( s ) => s + event.text );
					break;
				case 'status':
					setRunning( event.running );
					if ( event.running ) {
						setStartedAt( Date.now() );
					} else {
						setStreaming( '' );
						void refresh();
					}
					break;
				case 'turns':
					setTurns( event.turns );
					break;
				case 'reload':
					void loadPreview( id );
					break;
			}
		} );
		localStorage.setItem( LAST, id );
		void loadPreview( id );
	}, [ loadPreview, refresh ] );

	useEffect( () => {
		void refresh().then( ( state ) => {
			const last = localStorage.getItem( LAST );
			const found = state.sessions.find( ( s ) => s.id === last ) ?? state.sessions[ 0 ];
			if ( found ) {
				open( found.id );
			} else {
				setSiteId( state.sites[ 0 ]?.id ?? '' );
			}
		} );
		return () => close.current();
	}, [] );

	// The bundled WordPress takes a few seconds (a minute on first launch); watch until it is up.
	useEffect( () => {
		if ( 'starting' !== sandbox?.status ) {
			return;
		}
		const timer = setInterval( () => void refresh(), 2000 );
		return () => clearInterval( timer );
	}, [ sandbox?.status, refresh ] );

	// A session opened while the sandbox was still starting has no preview yet: load it once it is up.
	useEffect( () => {
		if ( 'ready' === sandbox?.status && session && previewError ) {
			void loadPreview( session.id );
		}
	}, [ sandbox?.status ] );

	const removeSite = async () => {
		if ( ! site || site.builtin || ! confirm( `Remove ${ site.name }? Its sessions stay in the list but can no longer run.` ) ) {
			return;
		}
		await api.removeSite( site.id );
		const state = await refresh();
		setSiteId( state.sites[ 0 ]?.id ?? '' );
	};

	const site = sites.find( ( s ) => s.id === siteId ) ?? null;
	const sessionSite = session ? sites.find( ( s ) => s.id === session.siteId ) : null;

	// The list shows the selected site's sessions. Sessions of a site that has since been removed
	// stay readable in a last group of their own.
	const groups = [
		...( site ? [ { site: site as Site | null, name: site.name, rows: list.filter( ( x ) => x.siteId === site.id ) } ] : [] ),
		{ site: null, name: 'Removed sites', rows: list.filter( ( x ) => ! sites.some( ( s ) => s.id === x.siteId ) ) },
	].filter( ( g ) => g.site || g.rows.length );

	/** Choosing a site shows its sessions and opens the latest one, or the empty state if it has none. */
	const pickSite = ( id: string ) => {
		setSiteId( id );
		if ( session?.siteId === id ) {
			return;
		}
		const latest = list.find( ( s ) => s.siteId === id );
		if ( latest ) {
			open( latest.id );
		} else {
			close.current();
			close.current = () => {};
			setSession( null );
			setRunning( false );
		}
	};

	const newSession = ( on?: Site ) => {
		const site = on ?? sites.find( ( s ) => s.id === siteId ) ?? null;
		if ( ! site ) {
			setDialog( 'site' );
			return;
		}
		setSiteId( site.id );
		if ( site.builtin && 'ready' !== sandbox?.status ) {
			setNotice( 'error' === sandbox?.status ? sandbox.error : 'The sandbox is still starting.' );
			return;
		}
		setPages( null );
		setDialog( 'session' );
		api.pages( site.id ).then( ( r ) => setPages( r.pages ) ).catch( ( err ) => {
			setPages( [] );
			setNotice( ( err as Error ).message );
		} );
	};

	return (
		<div class="bd">
			<header class="bd-top">
				<span class="bd-brand"><Logo />Blicks Design</span>
				<select class="bd-fld" aria-label="Site" value={ siteId } onChange={ ( e ) => pickSite( ( e.target as HTMLSelectElement ).value ) }>
					{ 0 === sites.length && <option value="">No sites yet</option> }
					{ sites.map( ( s ) => <option value={ s.id }>{ s.name }</option> ) }
				</select>
				{ site && ! site.builtin && (
					<button class="bd-btn is-quiet is-icon" aria-label={ `Remove ${ site.name }` } title="Remove this site" onClick={ () => void removeSite() }><Icon name="delete" /></button>
				) }
				<button class="bd-btn is-quiet" onClick={ () => setDialog( 'site' ) }><Icon name="add" />Add site</button>
				{ sandbox && 'ready' !== sandbox.status && (
					<span class={ `bd-badge ${ 'error' === sandbox.status ? 'is-err' : 'is-warn' }` } title={ sandbox.error }>
						{ 'error' === sandbox.status ? 'Sandbox failed' : 'Sandbox starting' }
					</span>
				) }
				<span class="bd-grow" />
				{ session && <span class={ `bd-badge ${ running ? '' : 'is-quiet' }` } role="status">{ running ? 'Building' : 'Idle' }</span> }
				{ session && (
					<button class="bd-btn is-quiet" onClick={ () => {
						// Opened first, filled after: a window opened later than the click is blocked.
						const tab = window.open( 'about:blank', '_blank' );
						api.editor( session.id ).then( ( r ) => {
							if ( tab ) {
								tab.location.href = r.url;
							}
						} ).catch( ( err ) => {
							tab?.close();
							setNotice( ( err as Error ).message );
						} );
					} }><Icon name="edit_square" />Open in editor</button>
				) }
				{ session && <button class="bd-btn is-quiet" disabled={ running } onClick={ () => setDialog( 'send' ) }><Icon name="ios_share" />Send to site</button> }
				{ session && <button class="bd-btn is-primary" disabled={ running } onClick={ () => setDialog( 'publish' ) }>Publish</button> }
			</header>
			{ notice ? (
				<div class="bd-notice" role="status">
					<span class="bd-grow">{ notice }</span>
					<button class="bd-btn is-quiet is-icon is-sm" aria-label="Dismiss" onClick={ () => setNotice( '' ) }><Icon name="close" small /></button>
				</div>
			) : <div /> }
			<div class="bd-body">
				<nav class="bd-sessions" aria-label="Sessions">
					{ groups.map( ( group ) => (
						<section class="bd-group" aria-label={ `Sessions on ${ group.name }` }>
							<div class="bd-sessions-head">
								<h3 class="bd-micro" title={ group.name }>{ group.name }</h3>
								{ group.site
									? <button class="bd-btn is-quiet is-icon is-sm" aria-label={ `New session on ${ group.name }` } title={ `New session on ${ group.name }` } onClick={ () => newSession( group.site! ) }><Icon name="add" /></button>
									: <span class="bd-head-gap" /> }
							</div>
							{ group.rows.map( ( s ) => (
								<button class="bd-node" aria-current={ s.id === session?.id ? 'true' : undefined } onClick={ () => open( s.id ) }>
									<span>{ s.title }</span>
									<span class="bd-caption">{ s.turns } turn{ 1 === s.turns ? '' : 's' }</span>
								</button>
							) ) }
							{ 0 === group.rows.length && <p class="bd-note bd-group-empty">No sessions yet.</p> }
						</section>
					) ) }
					{ 0 === groups.length && <p class="bd-note bd-group-empty">No sites yet. Add one to start.</p> }
				</nav>
				{ session ? (
					<>
						<Chat items={ items } streaming={ streaming } running={ running } startedAt={ startedAt }
							refs={ refs } onRemoveRef={ ( id ) => setRefs( refs.filter( ( r ) => r.id !== id ) ) }
							onSend={ async ( text, files ) => {
								await api.send( session.id, text, files, refs );
								setRefs( [] );
							} }
							onStop={ () => void api.stop( session.id ) } />
						<Preview info={ info } error={ previewError } nonce={ nonce } turns={ turns } busy={ running }
							onPick={ ( ref ) => setRefs( ( prev ) => [ ...prev.filter( ( r ) => r.id !== ref.id ), ref ].slice( -8 ) ) }
							onReload={ () => void loadPreview( session.id ) }
							onUndo={ ( turn ) => void api.undo( session.id, turn ).catch( ( err ) => setNotice( ( err as Error ).message ) ) } />
					</>
				) : (
					<div class="bd-blank">
						<h2>Build a page by describing it</h2>
						{ site && ! site.builtin
							? <p>Start a session on { site.name } and say what you want. The agent writes to a draft there; nothing is public until you publish it.</p>
							: <p>Start a session and say what you want. The built-in sandbox is a private WordPress that runs inside this app, so nothing reaches a real site until you send it there.</p> }
						<button class="bd-btn is-primary" onClick={ () => newSession() }><Icon name="add" />New session</button>
					</div>
				) }
			</div>
			{ 'site' === dialog && (
				<AddSite onClose={ () => setDialog( '' ) } onAdded={ ( added ) => {
					setDialog( '' );
					void refresh().then( () => pickSite( added.id ) );
				} } />
			) }
			{ 'session' === dialog && site && (
				<NewSession site={ site } pages={ pages } onClose={ () => setDialog( '' ) } onCreate={ async ( input ) => {
					const created = await api.createSession( { siteId: site.id, ...input } );
					setDialog( '' );
					await refresh();
					open( created.session.id );
				} } />
			) }
			{ 'send' === dialog && session && (
				<SendToSite title={ session.title } sites={ sites.filter( ( s ) => s.id !== session.siteId ) } onClose={ () => setDialog( '' ) } onSend={ async ( input ) => {
					const sent = await api.sendTo( session.id, input );
					const where = sites.find( ( s ) => s.id === input.siteId )?.name ?? 'the site';
					const links = sent.localLinks.length;
					setDialog( '' );
					await refresh();
					open( sent.session.id );
					setNotice( `Sent ${ sent.blockCount } blocks to ${ where } as a draft${ links ? ` — ${ links } file${ 1 === links ? '' : 's' } still point${ 1 === links ? 's' : '' } at the old site` : '' }` );
				} } />
			) }
			{ 'publish' === dialog && session && (
				<ConfirmPublish title={ session.title } site={ sessionSite?.name ?? 'the site' } onClose={ () => setDialog( '' ) } onConfirm={ async () => {
					const { link } = await api.publish( session.id );
					setDialog( '' );
					setNotice( `Published: ${ link }` );
				} } />
			) }
		</div>
	);
}
