import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ChatItem, PageRow, PreviewInfo, SandboxState, Session, SessionSummary, Site, Turn } from '../shared/types';
import { api } from './api';
import { Chat } from './Chat';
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

	const newSession = () => {
		if ( ! site ) {
			setDialog( 'site' );
			return;
		}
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
		<div class="bc">
			<header class="bd-top">
				<b>Blicks Design</b>
				<select aria-label="Site" value={ siteId } onChange={ ( e ) => setSiteId( ( e.target as HTMLSelectElement ).value ) }>
					{ 0 === sites.length && <option value="">No sites yet</option> }
					{ sites.map( ( s ) => <option value={ s.id }>{ s.name }</option> ) }
				</select>
				{ site && ! site.builtin && <button title="Remove this site" onClick={ () => void removeSite() }>Remove</button> }
				<button onClick={ () => setDialog( 'site' ) }>+ Site</button>
				<button onClick={ newSession }>+ Session</button>
				{ sandbox && 'ready' !== sandbox.status && (
					<span class={ `bd-tag ${ 'error' === sandbox.status ? 'err' : 'warn' }` } title={ sandbox.error }>
						{ 'error' === sandbox.status ? 'Sandbox failed' : 'Sandbox starting…' }
					</span>
				) }
				<span class="bd-grow" />
				{ notice && <button class="bd-tag warn" title="Dismiss" onClick={ () => setNotice( '' ) }>{ notice } ✕</button> }
				{ session && <span class={ `bd-tag ${ running ? 'warn' : 'ok' }` }>{ running ? 'Building…' : 'Idle' }</span> }
				{ session && (
					<button onClick={ () => {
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
					} }>Open in editor</button>
				) }
				{ session && <button disabled={ running } onClick={ () => setDialog( 'send' ) }>Send to site…</button> }
				{ session && <button class="pri" disabled={ running } onClick={ () => setDialog( 'publish' ) }>Publish</button> }
			</header>
			<div class="bd-body">
				<nav class="bd-sessions" aria-label="Sessions">
					<h3>Sessions</h3>
					{ list.map( ( s ) => (
						<button class={ s.id === session?.id ? 'on' : '' } onClick={ () => open( s.id ) }>
							{ s.title }
							<small>{ sites.find( ( x ) => x.id === s.siteId )?.name ?? 'removed site' } · { s.turns } turn{ 1 === s.turns ? '' : 's' }</small>
						</button>
					) ) }
					{ 0 === list.length && <p class="bd-note">No sessions yet.</p> }
				</nav>
				{ session ? (
					<>
						<Chat items={ items } streaming={ streaming } running={ running } startedAt={ startedAt }
							onSend={ async ( text, files ) => { await api.send( session.id, text, files ); } }
							onStop={ () => void api.stop( session.id ) } />
						<Preview info={ info } error={ previewError } nonce={ nonce } turns={ turns } busy={ running }
							onReload={ () => void loadPreview( session.id ) }
							onUndo={ ( turn ) => void api.undo( session.id, turn ).catch( ( err ) => setNotice( ( err as Error ).message ) ) } />
					</>
				) : (
					<div class="bd-blank">
						<p>Start a session to build a page. The built-in sandbox is a private WordPress that runs inside this app.</p>
						<button class="pri" onClick={ newSession }>New session</button>
					</div>
				) }
			</div>
			{ 'site' === dialog && (
				<AddSite onClose={ () => setDialog( '' ) } onAdded={ ( added ) => {
					setDialog( '' );
					setSiteId( added.id );
					void refresh();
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
