import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { buildsBlicks, isTheme, onDraft, siteWide, type ThemeState, type TextEdit, type ChatItem, type ImageCredit, type PageRef, type VariantSet, type PreviewInfo, type SandboxState, type Session, type SessionSummary, type Site, type Turn } from '../shared/types';
import { api, type ImageSources } from './api';
import { Chat } from './Chat';
import { Icon } from './icons';
import { age, Switcher } from './Switcher';
import { clampWidth, DEFAULT_WIDTH, MIN_WIDTH } from './width';
import { Preview } from './Preview';
import { GetStarted } from './GetStarted';
import { markWelcomed, Welcome, welcomed } from './Setup';
import { AddSite, ConfirmPublish, CreditsDialog, NewSandbox, SendToSite } from './Dialogs';
import { isAddedSandbox } from './title';
import { Home } from './Home';
import { Starter, type StartFn } from './Starter';
import { SettingsScreen, type SettingsTab } from './Settings';
import { inShell, onCommand, post } from './shell';
import { Ask, CHIPS, ReviewTheme, SYNC_CONFIRM, ThemePanel, removeChatNote, type Chip } from './ThemePanel';

/** The open session lives in the address, so a reload keeps it and a fresh start shows Home. */
const hashId = () => /^#s=([\w-]+)$/.exec( location.hash )?.[ 1 ] ?? '';
const hashDraft = () => /^#new=([\w-]+)$/.exec( location.hash )?.[ 1 ] ?? '';
const hashSettings = (): SettingsTab | null => {
	const m = /^#settings(?:\/(providers|instructions|images))?$/.exec( location.hash );
	return m ? ( m[ 1 ] as SettingsTab | undefined ) ?? 'providers' : null;
};
const FOLDED = 'blicks-design:chat-folded';
/** The sub-tasks of a chat whose agent is at work. */
const runningIdsOf = ( list: SessionSummary[], parentId?: string ) => parentId ? list.filter( ( s ) => s.parentId === parentId && s.running ).map( ( s ) => s.id ) : [];
/** "Header draft", "Footer and Header drafts", "404, Footer and Header drafts". */
const draftsLabel = ( titles: string[] ) => ( titles.length > 1 ? `${ titles.slice( 0, -1 ).join( ', ' ) } and ${ titles[ titles.length - 1 ] } drafts` : `${ titles[ 0 ] } draft` );
const links = new Map<string, { info: PreviewInfo; at: number }>();
const WIDTH = 'blicks-design:chat-width';

export function App() {
	const [ sites, setSites ] = useState<Site[]>( [] );
	const [ list, setList ] = useState<SessionSummary[]>( [] );
	const [ siteId, setSiteId ] = useState( '' );
	const [ session, setSession ] = useState<Session | null>( null );
	/** A chat asked for that the server no longer has: removed, say, while a card still linked to it. */
	const [ missing, setMissing ] = useState( '' );
	const [ items, setItems ] = useState<ChatItem[]>( [] );
	const [ turns, setTurns ] = useState<Turn[]>( [] );
	const [ streaming, setStreaming ] = useState( '' );
	const [ running, setRunning ] = useState( false );
	const [ startedAt, setStartedAt ] = useState( 0 );
	const [ info, setInfo ] = useState<PreviewInfo | null>( null );
	const [ previewError, setPreviewError ] = useState( '' );
	const [ nonce, setNonce ] = useState( 0 );
	const [ dialog, setDialog ] = useState<'' | 'site' | 'sandbox' | 'publish' | 'send' | 'credits' | 'review'>( '' );
	/** A site the editor is open on for a new conversation, before there is a session. */
	const [ draft, setDraft ] = useState( hashDraft );
	/** The site added last in this visit, so its first panel says it is connected. */
	const [ added, setAdded ] = useState( '' );
	/** The first-run welcome: open until it is finished or skipped once in this browser. */
	const [ welcome, setWelcome ] = useState( () => ! welcomed() );
	/** The address the site setup opens with, when it was opened for a known site. */
	const [ setupUrl, setSetupUrl ] = useState( '' );
	/** The chat a new conversation will be a sub-task of, when it is one. */
	const [ draftParent, setDraftParent ] = useState( '' );
	/** The session being opened: the editor stays on screen while its first event is on the way. */
	const [ openId, setOpenId ] = useState( hashId );
	const [ images, setImages ] = useState<ImageSources | null>( null );
	const [ cli, setCli ] = useState( '' );
	const [ settingsTab, setSettingsTab ] = useState<SettingsTab | null>( hashSettings );
	const [ credits, setCredits ] = useState<ImageCredit[]>( [] );
	const [ notice, setNotice ] = useState( '' );
	const [ sandbox, setSandbox ] = useState<SandboxState | null>( null );
	const [ refs, setRefs ] = useState<PageRef[]>( [] );
	const [ variants, setVariants ] = useState<VariantSet | null>( null );
	const [ keeping, setKeeping ] = useState( 0 );
	const [ edits, setEdits ] = useState<TextEdit[]>( [] );
	const [ savingEdits, setSavingEdits ] = useState( false );
	// The theme chat: the theme as it is now (with the draft), and which page the preview shows.
	const [ theme, setTheme ] = useState<ThemeState | null>( null );
	const [ themeError, setThemeError ] = useState( '' );
	const [ themeBusy, setThemeBusy ] = useState( false );
	const [ chip, setChip ] = useState<Chip>( 'home' );
	const [ prefill, setPrefill ] = useState<{ text: string; at: number } | undefined>( undefined );
	/** The author confirmed a live menu change: the next message may make it. */
	const [ liveMenus, setLiveMenus ] = useState( false );
	/** A look tried on from the Looks tab and not kept or undone yet. */
	const [ trying, setTrying ] = useState<{ id: string; name: string } | null>( null );
	/** The chat waiting on the author's yes before it is removed. */
	const [ removing, setRemoving ] = useState<SessionSummary | null>( null );
	/** One entry per block: the latest wording, against what the page read before any of it. */
	const addEdits = ( added: TextEdit[] ) => setEdits( ( had ) => {
		let next = had;
		for ( const edit of added ) {
			const before = next.find( ( e ) => e.id === edit.id )?.before ?? edit.before;
			next = next.filter( ( e ) => e.id !== edit.id );
			if ( edit.text !== before ) {
				next = [ ...next, { ...edit, before } ];
			}
		}
		return next;
	} );
	const [ collapsed, setCollapsed ] = useState( () => {
		try {
			return '1' === localStorage.getItem( FOLDED );
		} catch {
			return false;
		}
	} );
	const [ sideWidth, setSideWidth ] = useState( () => {
		try {
			// The width asked for, as it was left. The stylesheet holds it to what the window allows, so a
			// narrow window never shrinks what is remembered.
			return Number( localStorage.getItem( WIDTH ) ) || DEFAULT_WIDTH;
		} catch {
			return DEFAULT_WIDTH;
		}
	} );
	const [ dragging, setDragging ] = useState( false );
	const resize = ( px: number ) => {
		const next = clampWidth( px, window.innerWidth );
		setSideWidth( next );
		try {
			localStorage.setItem( WIDTH, String( next ) );
		} catch { /* not remembered, still resized */ }
	};
	/** Hiding the chat is a convenience, remembered where it can be. */
	const fold = ( on: boolean ) => {
		setCollapsed( on );
		try {
			localStorage.setItem( FOLDED, on ? '1' : '0' );
		} catch { /* a private window: it just is not remembered */ }
	};
	const close = useRef<() => void>( () => {} );

	const refresh = useCallback( async () => {
		const state = await api.state();
		setSites( state.sites );
		setList( state.sessions );
		setSandbox( state.sandbox );
		setImages( state.images );
		setCli( state.cli );
		post( { t: 'changed' } );
		return state;
	}, [] );

	/**
	 * A signed URL, then a reload. Links last 15 minutes, so one minted in the last five is used
	 * again: opening a session then shows the page without waiting a second for the site.
	 */
	const loadPreview = useCallback( async ( id: string, fresh = false ) => {
		try {
			// The photos on the page change when the page does.
			void api.credits( id ).then( ( r ) => setCredits( r.credits ) ).catch( () => {} );
			const kept = links.get( id );
			const next = ! fresh && kept && Date.now() - kept.at < 5 * 60_000 ? kept.info : await api.preview( id );
			links.set( id, { info: next, at: kept?.info === next ? kept.at : Date.now() } );
			setInfo( next );
			setPreviewError( '' );
			setNonce( ( n ) => n + 1 );
		} catch ( err ) {
			setPreviewError( ( err as Error ).message );
		}
	}, [] );

	/** The variants with a fresh link each: the links are short-lived, like the preview's. */
	const showVariants = useCallback( async ( id: string ) => {
		try {
			const now = await api.variantsNow( id );
			setVariants( ( current ) => current && now.variants ? now.variants : current );
		} catch { /* the board still shows their state, without pictures */ }
	}, [] );

	const open = useCallback( ( id: string ) => {
		close.current();
		setOpenId( id );
		setDraft( '' );
		setDraftParent( '' );
		setSettingsTab( null );
		setSession( null );
		setItems( [] );
		setTurns( [] );
		setStreaming( '' );
		setInfo( null );
		setRefs( [] );
		setVariants( null );
		setEdits( [] );
		setCredits( [] );
		close.current = api.listen( id, ( event ) => {
			switch ( event.t ) {
				case 'hello':
					setSession( event.session );
					setSiteId( event.session.siteId );
					setItems( event.session.items );
					setTurns( event.session.turns );
					setRunning( event.running );
					// Joining a run already going: count from when it began, not from 1970.
					if ( event.running ) {
						setStartedAt( event.since || Date.now() );
					}
					setVariants( event.session.variants ?? null );
					if ( event.session.variants ) {
						void showVariants( id );
					}
					break;
				case 'variants':
					setVariants( event.variants );
					// The event carries no links; ask for fresh ones once there is something to look at.
					if ( event.variants?.options.some( ( o ) => 'ok' === o.status ) ) {
						void showVariants( id );
					}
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
				case 'notice':
					setNotice( event.text );
					break;
			}
		} );
		history.replaceState( null, '', `#s=${ id }` );
		void loadPreview( id );
		setMissing( '' );
		void refresh().then( ( state ) => ! state.sessions.some( ( s ) => s.id === id ) && setMissing( id ) ).catch( () => {} );
	}, [ loadPreview, refresh, showVariants ] );

	useEffect( () => {
		// A session in the address is opened at once, not after the list arrives.
		const asked = hashId();
		if ( asked ) {
			open( asked );
		} else if ( hashDraft() ) {
			setSiteId( hashDraft() );
		}
		void refresh().then( ( state ) => {
			if ( asked && ! state.sessions.some( ( s ) => s.id === asked ) ) {
				home();
			}
			if ( ! asked && ! state.sites.some( ( s ) => s.id === hashDraft() ) ) {
				setDraft( '' );
				setSiteId( ( had ) => state.sites.some( ( s ) => s.id === had ) ? had : state.sites[ 0 ]?.id ?? '' );
			}
		} );
		return () => close.current();
	}, [] );

	// A sandbox takes a few seconds to start (a minute on its first launch); watch until each is up.
	const starting = sites.filter( ( s ) => 'starting' === s.sandbox?.status ).map( ( s ) => s.id ).join( ',' );
	// A sandbox just asked to start: show Starting at once, then the poll below takes over.
	useEffect( () => {
		const now = () => void refresh();
		window.addEventListener( 'bd-refresh', now );
		return () => window.removeEventListener( 'bd-refresh', now );
	}, [ refresh ] );

	useEffect( () => {
		if ( ! starting ) {
			return;
		}
		const timer = setInterval( () => void refresh(), 2000 );
		return () => clearInterval( timer );
	}, [ starting, refresh ] );

	// A session opened while its sandbox was still starting has no preview yet: load it once it is up.
	const sessionBox = session ? sites.find( ( s ) => s.id === session.siteId )?.sandbox?.status : undefined;
	useEffect( () => {
		if ( 'ready' === sessionBox && session && previewError ) {
			void loadPreview( session.id );
		}
	}, [ sessionBox ] );

	// While this chat's sub-tasks work, watch them: their chips show it, and when one finishes the
	// page's preview is fetched again, since it shows their drafts.
	// A sub-task can start from its own chat or another window, so the state is polled whenever this
	// chat has any: often while one runs, now and then otherwise.
	const subsBusy = runningIdsOf( list, session?.id ).join( ',' );
	const hasSubs = !! session && list.some( ( s ) => s.parentId === session.id );
	useEffect( () => {
		if ( ! hasSubs || ! session ) {
			return;
		}
		const id = session.id;
		let busy = subsBusy ? subsBusy.split( ',' ) : [];
		const timer = setInterval( () => void refresh().then( ( state ) => {
			const now = runningIdsOf( state.sessions, id );
			if ( busy.some( ( b ) => ! now.includes( b ) ) ) { // One finished: its draft changed.
				links.delete( id );
				void loadPreview( id, true );
			}
			busy = now;
		} ), subsBusy ? 3000 : 8000 );
		return () => clearInterval( timer );
	}, [ hasSubs, subsBusy, session?.id ] );

	/** Removes a chat the author said yes to: a part's draft copy goes with it, a page stays as it is. */
	const removeChat = async ( gone: SessionSummary ) => {
		setRemoving( null );
		try {
			await api.removeChat( gone.id );
			const state = await refresh();
			if ( gone.id === session?.id ) {
				const back = gone.parentId && state.sessions.find( ( s ) => s.id === gone.parentId );
				back ? open( back.id ) : home();
			}
		} catch ( err ) {
			setNotice( ( err as Error ).message );
		}
	};
	const removeSite = async ( gone: Site ) => {
		if ( isAddedSandbox( gone ) ) {
			if ( ! confirm( `Delete ${ gone.name } and everything on it? Its pages, pictures and settings are deleted for good. Its chats stay in the list but can no longer run.` ) ) {
				return;
			}
			await api.removeSandbox( gone.id ).catch( ( err ) => setNotice( ( err as Error ).message ) );
			const state = await refresh();
			setSiteId( state.sites[ 0 ]?.id ?? '' );
			return;
		}
		if ( gone.builtin || ! confirm( `Remove ${ gone.name }? Its sessions stay in the list but can no longer run.` ) ) {
			return;
		}
		await api.removeSite( gone.id );
		const state = await refresh();
		setSiteId( state.sites[ 0 ]?.id ?? '' );
	};

	const site = sites.find( ( s ) => s.id === siteId ) ?? null;
	const sessionSite = session ? sites.find( ( s ) => s.id === session.siteId ) : null;

	const inTheme = !! session && isTheme( session );
	const loadTheme = useCallback( async ( id: string ) => {
		try {
			setTheme( await api.theme( id ) );
			setThemeError( '' );
		} catch ( err ) {
			setThemeError( ( err as Error ).message );
		}
	}, [] );
	// Read when the theme chat opens, and again each time the agent finishes: it may have changed the draft.
	useEffect( () => {
		if ( inTheme && ! running ) {
			void loadTheme( session!.siteId );
		}
		if ( ! inTheme ) {
			setTheme( null );
			setThemeError( '' );
			setChip( 'home' );
		}
	}, [ inTheme, running, session?.siteId ] );
	const showChip = async ( next: Chip ) => {
		if ( ! session ) {
			return;
		}
		setChip( next );
		try {
			const { previewUrl } = await api.themePreview( session.siteId, next );
			setInfo( ( had ) => ( { ...( had ?? { editUrl: '' } ), previewUrl, draftUrl: previewUrl } as PreviewInfo ) );
			setNonce( ( n ) => n + 1 );
		} catch ( err ) {
			setPreviewError( ( err as Error ).message );
		}
	};
	const themeAct = async ( what: () => Promise<ThemeState> ) => {
		setThemeBusy( true );
		try {
			setTheme( await what() );
			setThemeError( '' );
			void showChip( chip );
		} catch ( err ) {
			setThemeError( ( err as Error ).message );
		} finally {
			setThemeBusy( false );
		}
	};
	const turnOnSync = () => {
		if ( session && confirm( SYNC_CONFIRM ) ) {
			void themeAct( () => api.themeSync( session.siteId ) ).then( () => setNotice( 'Sync with Global Styles is on: the theme now follows the design system.' ) );
		}
	};
	/** Pages | Theme: the site's theme chat, or back to its latest page chat. */
	const switchMode = async ( mode: 'pages' | 'theme' ) => {
		const id = session?.siteId ?? siteId;
		if ( ! id || ( 'theme' === mode ) === inTheme ) {
			return;
		}
		if ( 'theme' === mode ) {
			try {
				const { session: made } = await api.createSession( { siteId: id, restBase: 'theme', title: 'Theme' } );
				await refresh();
				open( made.id );
			} catch ( err ) {
				setNotice( ( err as Error ).message );
			}
			return;
		}
		const last = list.filter( ( s ) => s.siteId === id && 'theme' !== s.restBase ).sort( ( a, b ) => b.updatedAt.localeCompare( a.updatedAt ) )[ 0 ];
		last ? open( last.id ) : newChat( id );
	};

	/** Back to the first screen: no session open, the stream closed. */
	const home = () => {
		close.current();
		close.current = () => {};
		setSession( null );
		setOpenId( '' );
		setDraft( '' );
		setDraftParent( '' );
		setRunning( false );
		setSettingsTab( null );
		history.replaceState( null, '', location.pathname );
	};

	/** The editor on a site, the chat asking what to do: a new conversation, not yet a session. */
	const newChat = ( id: string, parent = '' ) => {
		setDraftParent( parent );
		close.current();
		close.current = () => {};
		setSession( null );
		setOpenId( '' );
		setRunning( false );
		setStreaming( '' );
		setItems( [] );
		setTurns( [] );
		setInfo( null );
		setRefs( [] );
		setVariants( null );
		setEdits( [] );
		setCredits( [] );
		setSettingsTab( null );
		setSiteId( id );
		setDraft( id );
		history.replaceState( null, '', `#new=${ id }` );
	};

	/** Starting from Home or from a new conversation: the session opens at once, the list catches up. */
	const start: StartFn = async ( on, input, text, files ) => {
		const created = await api.createSession( { siteId: on.id, ...input, ...( draftParent ? { parentId: draftParent } : {} ) } );
		links.delete( draftParent );
		setDraftParent( '' );
		open( created.session.id );
		void refresh();
		await api.send( created.session.id, text, files ).catch( ( err ) => setNotice( ( err as Error ).message ) );
	};

	const showSettings = ( tab: SettingsTab ) => {
		// In the Mac app Settings is its own window.
		if ( inShell ) {
			post( { t: 'settings' } );
			return;
		}
		setSettingsTab( tab );
		history.replaceState( null, '', 'providers' === tab ? '#settings' : `#settings/${ tab }` );
	};

	/** Choosing a site in the editor opens its latest session, or a new conversation on it. */
	const pickSite = ( id: string ) => {
		setSiteId( id );
		if ( session?.siteId === id || draft === id ) {
			return;
		}
		const latest = list.find( ( s ) => s.siteId === id );
		latest ? open( latest.id ) : newChat( id );
	};
	const editing = Boolean( session || openId || draft );
	/** In the Mac app, adding a site is a native sheet. */
	const addSite = () => {
		setSetupUrl( '' );
		inShell ? post( { t: 'addSite' } ) : setDialog( 'site' );
	};
	const addSandbox = () => setDialog( 'sandbox' );
	/** A site that was added, from the welcome or the dialog: straight to a new conversation on it. */
	const siteAdded = ( id: string ) => {
		setDialog( '' );
		setWelcome( false );
		markWelcomed();
		setAdded( id );
		void refresh().then( () => newChat( id ) );
	};
	/** The page in WordPress's own editor, through a one-use sign-in link. */
	const openEditor = ( id: string ) => {
		if ( inShell ) {
			api.editor( id ).then( ( r ) => post( { t: 'open', url: r.url } ) ).catch( ( err ) => setNotice( ( err as Error ).message ) );
			return;
		}
		// Opened first, filled after: a window opened later than the click is blocked.
		const tab = window.open( 'about:blank', '_blank' );
		api.editor( id ).then( ( r ) => {
			if ( tab ) {
				tab.location.href = r.url;
			}
		} ).catch( ( err ) => {
			tab?.close();
			setNotice( ( err as Error ).message );
		} );
	};

	// Tell the Mac app what is on screen, for its sidebar, toolbar and menus.
	const sessionKind = sessionSite?.kind;
	useEffect( () => {
		if ( ! inShell ) {
			return;
		}
		post( {
			t: 'state',
			view: session ? 'session' : draft ? 'new' : openId ? 'opening' : 'home',
			sessionId: session?.id ?? '',
			siteId: session?.siteId ?? ( draft || siteId ),
			title: session?.title ?? '',
			draft: !! session && onDraft( session ),
			live: !! session && ! onDraft( session ) && siteWide( session ),
			running,
			credits: credits.length,
			canSend: !! session && ! onDraft( session ) && ! siteWide( session ) && 'connect' !== sessionKind,
		} );
	}, [ session?.id, session?.title, draft, openId, siteId, running, credits.length, sessionKind ] );

	// And do what is chosen there. Held in a ref so the listener always sees this render's state.
	const command = useRef<( cmd: string, arg?: string ) => void>( () => {} );
	command.current = ( cmd, arg = '' ) => {
		switch ( cmd ) {
			case 'open':
				return arg && open( arg );
			case 'new':
				return newChat( arg || site?.id || sites[ 0 ]?.id || '' );
			case 'subtask':
				return session && newChat( session.siteId, session.id );
			case 'home':
				return home();
			case 'refresh':
				return void refresh();
			case 'added':
				setAdded( arg );
				return void refresh().then( () => newChat( arg ) );
			case 'removed':
				return void refresh().then( ( state ) => {
					if ( session?.siteId === arg || draft === arg ) {
						home();
					}
					setSiteId( state.sites[ 0 ]?.id ?? '' );
				} );
			case 'publish':
				// The same rule as the Publish button: not while the agent works, and not on a live chat.
				return session && ! running && ( onDraft( session ) || ! siteWide( session ) ) && setDialog( 'publish' );
			case 'editor':
				return session && openEditor( session.id );
			case 'credits':
				return credits.length > 0 && setDialog( 'credits' );
			case 'send':
				return session && ! running && setDialog( 'send' );
			case 'stop':
				return session && void api.stop( session.id );
			case 'chat':
				return fold( ! collapsed );
		}
	};
	useEffect( () => onCommand( ( c ) => command.current( c.cmd, c.arg ) ), [] );
	const parentOf = ( id?: string ) => id ? list.find( ( s ) => s.id === id ) ?? null : null;
	const parent = parentOf( session?.parentId );
	const children = session ? list.filter( ( s ) => s.parentId === session.id ) : [];
	const runningSubs = children.filter( ( c ) => c.running ).map( ( c ) => c.id );
	const subsBar = session && (
		<div class="bd-subs-wrap">
		<div class="bd-subs">
			{ parent && (
				<button class="bd-sub-back" title={ `Back to “${ parent.title }”` } onClick={ () => open( parent.id ) }>
					<Icon name="arrow_back" small /><span>{ parent.title }</span>
				</button>
			) }
			<div class="bd-subs-scroll">
			{ ! parent && <span class="bd-subs-label">Chats from here</span> }
			{ ! parent && 0 === children.length && <span class="bd-subs-label">none</span> }
			{ children.map( ( c ) => (
				<span class={ `bd-sub-chip${ c.running ? ' is-running' : '' }` }>
					<button class="bd-sub-open" title={ `${ c.running ? 'Working on' : 'Open' } the sub-task “${ c.title }”` } onClick={ () => open( c.id ) }>
						{ c.running ? <Icon name="progress_activity" small spin /> : <Icon name="subdirectory_arrow_right" small /> }
						<span>{ c.title }</span><span class="bd-age">{ c.running ? 'working' : age( c.updatedAt ) }</span>
					</button>
					{ ! c.running && <button class="bd-sub-x" aria-label={ `Remove the chat ${ c.title }` } title="Remove this chat" onClick={ () => setRemoving( c ) }><Icon name="close" small /></button> }
				</span>
			) ) }
			<button class="bd-sub-add" aria-label="New sub-task" title="New sub-task: the header, footer, a template or another page, in a chat that knows what was decided here"
				onClick={ () => newChat( session.siteId, session.id ) }><Icon name="add_task" small /></button>
			</div>
		</div>
		{ removing && removing.parentId === session.id && (
			<Ask title={ `Remove the chat “${ removing.title }”?` } yes="Remove chat" no="Keep it" danger
				onYes={ () => void removeChat( removing ) } onNo={ () => setRemoving( null ) }>{ removeChatNote( siteWide( removing ) ) }</Ask>
		) }
		</div>
	);

	return (
		<div class="bd">
			{ notice ? (
				<div class="bd-notice" role="status">
					<span class="bd-grow">{ notice }</span>
					<button class="bd-btn is-quiet is-icon is-sm" aria-label="Dismiss" onClick={ () => setNotice( '' ) }><Icon name="close" small /></button>
				</div>
			) : <div /> }
			{ settingsTab ? (
				<SettingsScreen tab={ settingsTab } onTab={ showSettings } onBack={ home } images={ images } onImages={ setImages }
					onChange={ () => void api.state().then( ( s ) => setCli( s.cli ) ).catch( () => {} ) } />
			) : ! editing && welcome && sites.length > 0 && ! sites.some( ( s ) => ! s.builtin ) ? (
				<Welcome onAdded={ ( site ) => siteAdded( site.id ) }
					onSkip={ () => {
						markWelcomed();
						setWelcome( false );
					} }
					onSandbox={ () => {
						markWelcomed();
						setWelcome( false );
						const box = sites.find( ( s ) => s.builtin );
						box && newChat( box.id );
					} } />
			) : ! editing ? (
				<Home sites={ sites } sessions={ list } sandbox={ sandbox } siteId={ siteId } cli={ cli } onSettings={ () => showSettings( 'providers' ) }
					onPickSite={ setSiteId } onOpenSite={ newChat } onAddSite={ addSite } onAddSandbox={ addSandbox } onRemoveSite={ ( s ) => void removeSite( s ) }
					onOpen={ open } onStart={ start } />
			) : (
			<div class={ `bd-body${ collapsed ? ' is-wide' : '' }${ dragging ? ' is-dragging' : '' }` } style={ { '--side': `${ sideWidth }px` } }>
				{ ! collapsed && (
					<aside class="bd-panel bd-side" aria-label="Chat">
						<Switcher sites={ sites } site={ site } sessions={ list } current={ session?.id ?? '' } sandbox={ sandbox }
							onPickSite={ pickSite } onAddSite={ addSite } onAddSandbox={ addSandbox } onRemoveSite={ ( s ) => void removeSite( s ) }
							onOpen={ open } onRemove={ ( s ) => void removeChat( s ) } removeNote={ ( s ) => removeChatNote( siteWide( s ) ) } onHome={ home } onNew={ () => site && newChat( site.id ) } onCollapse={ () => fold( true ) }
							mode={ 'connect' === ( sessionSite ?? site )?.kind ? ( inTheme ? 'theme' : 'pages' ) : undefined } onMode={ ( m ) => void switchMode( m ) } />
						{ ! session && draft && (
							<Starter key={ `${ draft }:${ draftParent }` } layout="chat" sites={ sites } siteId={ draft } sandbox={ sandbox } parentTitle={ parentOf( draftParent )?.title }
								onPickSite={ pickSite } onAddSite={ addSite } onStart={ start } />
						) }
						{ ! session && ! draft && ( missing && missing === openId
							? <div class="bd-chat"><p class="bd-empty">This chat was removed. <button class="bd-link" onClick={ home }>Back to Home</button></p></div>
							: <div class="bd-chat"><p class="bd-empty">Opening…</p></div> ) }
						{ session && (
							<Chat items={ items } streaming={ streaming } running={ running } startedAt={ startedAt }
								refs={ refs } onRemoveRef={ ( id ) => setRefs( refs.filter( ( r ) => r.id !== id ) ) }
								choosing={ null !== variants && ! running } single={ siteWide( session ) || inTheme }
								onSend={ async ( text, files, takes ) => {
									if ( takes > 1 ) {
										await api.variants( session.id, text, takes, refs );
									} else {
										// New wording for pointed-at text comes back in seconds and shows in the page unsaved.
										// Anything else passes through to the agent.
										const quick = refs.length > 0 && 0 === files.length ? await api.quickAsk( session.id, text, refs ).catch( () => null ) : null;
										if ( quick?.edits?.length ) {
											addEdits( quick.edits );
											return;
										}
										if ( edits.length > 0 ) {
											throw new Error( 'Keep or discard the unsaved text edits above the page first.' );
										}
										await api.send( session.id, text, files, refs, liveMenus );
										setLiveMenus( false );
									}
									setRefs( [] );
								} }
								onStop={ () => void api.stop( session.id ) }
								head={ inTheme ? <>
									{ subsBar }
									<ThemePanel state={ theme } error={ themeError } busy={ running || themeBusy }
										onAsk={ ( text ) => setPrefill( { text, at: Date.now() } ) }
										onLook={ ( id ) => {
											const kit = theme?.kits.find( ( k ) => k.id === id );
											void themeAct( () => api.themeLook( session.siteId, id, ! trying ) ).then( () => kit && setTrying( { id, name: kit.name } ) );
										} }
										trying={ trying }
										onKeepLook={ () => setTrying( null ) }
										onUndoLook={ () => void themeAct( () => api.themeLook( session.siteId, '' ) ).then( () => setTrying( null ) ) }
										onMenu={ ( text ) => {
											setLiveMenus( true );
											setPrefill( { text, at: Date.now() } );
										} }
										partChats={ Object.fromEntries( children.filter( ( c ) => c.restId ).map( ( c ) => [ c.restId!, c.updatedAt ] ) ) }
										siteUrl={ sessionSite?.url ?? '' }
										onSync={ turnOnSync }
										onSend={ ( text ) => void api.send( session.id, text, [] ).catch( ( err ) => setNotice( ( err as Error ).message ) ) }
										onPart={ async ( restId, title ) => {
											// A part keeps one chat: open it again rather than start another.
											const had = children.find( ( c ) => c.restId === restId );
											if ( had ) {
												open( had.id );
												return;
											}
											try {
												const { session: made } = await api.createSession( { siteId: session.siteId, restBase: 'template-parts', restId, title, parentId: session.id } );
												await refresh();
												open( made.id );
											} catch ( err ) {
												setNotice( ( err as Error ).message );
											}
										} } />
								</> : subsBar }
								prefill={ prefill }
								canSavePattern={ !! sessionSite && 'connect' === sessionSite.kind && ! buildsBlicks( sessionSite, session ) && ! inTheme && ! siteWide( session ) }
								hint={ inTheme ? 'Ask for a change to the whole site: “warmer colours and a serif for headings”, “a 404 page with a search box”, “try a brutalist look”. It goes into the draft theme; nothing is public until you publish, except a menu change, which is asked first.' : undefined }
								runningSubs={ runningSubs }
								onOpen={ open }
								onStartSub={ async ( index ) => {
									const started = await api.startSubtask( session.id, index );
									links.delete( session.id );
									void refresh();
									open( started.session.id );
								} } />
						) }
						{ /* The pointer is captured while dragging, so the preview frame cannot swallow the moves. */ }
						<div class="bd-resize" role="separator" tabIndex={ 0 } aria-orientation="vertical" aria-label="Resize the chat"
							aria-valuemin={ MIN_WIDTH } aria-valuemax={ clampWidth( 9999, window.innerWidth ) } aria-valuenow={ sideWidth }
							title="Drag to resize. Double-click to reset."
							onPointerDown={ ( e ) => {
								e.preventDefault();
								( e.currentTarget as HTMLElement ).setPointerCapture( e.pointerId );
								setDragging( true );
							} }
							onPointerMove={ ( e ) => dragging && resize( e.clientX ) }
							onPointerUp={ () => setDragging( false ) }
							onPointerCancel={ () => setDragging( false ) }
							onDblClick={ () => resize( DEFAULT_WIDTH ) }
							onKeyDown={ ( e ) => {
								const step = 'ArrowLeft' === e.key ? -16 : 'ArrowRight' === e.key ? 16 : 0;
								if ( step ) {
									e.preventDefault();
									resize( sideWidth + step );
								}
							} } />
					</aside>
				) }
				{ ! session && draft && ! draftParent && sites.some( ( s ) => s.id === draft ) && (
					<GetStarted site={ sites.find( ( s ) => s.id === draft )! } sandbox={ sandbox } justAdded={ added === draft } onStart={ start } onOpen={ open }
						lead={ collapsed && <button class="bd-btn is-quiet is-icon" aria-label="Show the chat" title="Show the chat" onClick={ () => fold( false ) }><Icon name="left_panel_open" /></button> } />
				) }
				{ ! session && ! ( draft && ! draftParent && sites.some( ( s ) => s.id === draft ) ) && (
					<section class="bd-panel bd-preview bd-preview-wait" aria-label="Preview">
						{ collapsed && <div class="bd-bar"><button class="bd-btn is-quiet is-icon" aria-label="Show the chat" title="Show the chat" onClick={ () => fold( false ) }><Icon name="left_panel_open" /></button></div> }
						<p class="bd-variant-note">{ draft ? 'The page shows here as soon as the agent starts on it.' : 'Opening…' }</p>
					</section>
				) }
				{ session && (
					<Preview info={ info } error={ previewError } nonce={ nonce } turns={ turns } busy={ running } title={ session.title }
						lead={ <>
							{ collapsed && <button class="bd-btn is-quiet is-icon" aria-label="Show the chat" title="Show the chat" onClick={ () => fold( false ) }><Icon name="left_panel_open" /></button> }
							{ inTheme && (
								<div class="bd-seg is-text" role="group" aria-label="Page shown">
									{ CHIPS.map( ( [ id, label ] ) => <button aria-pressed={ id === chip } onClick={ () => void showChip( id ) }>{ label }</button> ) }
								</div>
							) }
						</> }
						actions={ inTheme ? <>
							{ theme?.draft || theme?.count ? <span class="bd-badge is-on" title="Visitors see the live theme until you publish.">Draft theme</span> : null }
							<button class="bd-btn is-primary" disabled={ running || themeBusy || ! theme?.count } onClick={ () => setDialog( 'review' ) }>
								{ theme?.count ? `Review ${ theme.count } change${ 1 === theme.count ? '' : 's' }` : 'No changes' }
							</button>
						</> : <>
							<button class="bd-btn is-quiet is-icon" aria-label="Open in the editor" title="Open in the editor" onClick={ () => openEditor( session.id ) }><Icon name="edit_square" /></button>
							{ credits.length > 0 && <button class="bd-btn is-quiet is-icon" aria-label={ `Photo credits: ${ credits.length }` } title={ `Photo credits (${ credits.length })` } onClick={ () => setDialog( 'credits' ) }><Icon name="image" /></button> }
							{ ! siteWide( session ) && info?.with?.length ? (
								<span class="bd-badge bd-with" title={ `The preview shows this page with the ${ draftsLabel( info.with ) } its sub-tasks keep. Visitors see the live ones until each is published.` }>
									<Icon name="subdirectory_arrow_right" small /><span>With { draftsLabel( info.with ) }</span>
								</span>
							) : null }
							{ onDraft( session )
								? <>
									<span class="bd-badge" title="The agent works on a draft copy. The site keeps the original until you publish.">Draft</span>
									<button class="bd-btn is-primary" disabled={ running } onClick={ () => setDialog( 'publish' ) }>Publish</button>
								</>
								: siteWide( session )
								? <span class="bd-badge is-warn" title="This chat started before drafts, or the site cannot keep one: each write is on the site at once.">Live</span>
								: <>
									{ 'connect' !== sites.find( ( s ) => s.id === session.siteId )?.kind &&
										<button class="bd-btn is-quiet is-icon" aria-label="Send to another site" title="Send to another site" disabled={ running } onClick={ () => setDialog( 'send' ) }><Icon name="ios_share" /></button> }
									<button class="bd-btn is-primary" disabled={ running } onClick={ () => setDialog( 'publish' ) }>Publish</button>
								</> }
						</> }
						edits={ edits } savingEdits={ savingEdits }
						onEdit={ ( edit ) => addEdits( [ edit ] ) }
						onLocked={ () => setNotice( 'That text cannot be edited in place: it has formatting or a link inside it, or it comes from somewhere else. Ask for the change in the chat instead.' ) }
						onDiscardEdits={ () => setEdits( [] ) }
						onKeepEdits={ () => {
							// Cleared first: the save reloads the page, and a reloaded page is shown every unsaved edit again.
							const saving = edits;
							setEdits( [] );
							setSavingEdits( true );
							api.quickSave( session.id, saving ).catch( ( err ) => {
								setEdits( saving );
								setNotice( ( err as Error ).message );
							} ).finally( () => setSavingEdits( false ) );
						} }
						variants={ variants }
						keeping={ keeping }
						onKeep={ ( n ) => {
							setKeeping( n );
							void api.keepVariant( session.id, n ).catch( ( err ) => setNotice( ( err as Error ).message ) ).finally( () => setKeeping( 0 ) );
						} }
						onDiscard={ () => void api.discardVariants( session.id ).catch( ( err ) => setNotice( ( err as Error ).message ) ) }
						onPick={ ( ref ) => setRefs( ( prev ) => [ ...prev.filter( ( r ) => r.id !== ref.id ), ref ].slice( -8 ) ) }
						onReload={ () => void loadPreview( session.id, true ) }
						onSetup={ sessionSite && ! sessionSite.builtin && 'connect' !== sessionSite.kind ? () => {
							setSetupUrl( sessionSite.url );
							setDialog( 'site' );
						} : undefined }
						onUndo={ ( turn ) => void api.undo( session.id, turn ).catch( ( err ) => setNotice( ( err as Error ).message ) ) } />
				) }
			</div>
			) }
			{ 'site' === dialog && (
				// A new conversation even when the site had chats before: the panel beside it says it is connected.
				<AddSite url={ setupUrl || undefined } onClose={ () => setDialog( '' ) } onAdded={ ( site ) => siteAdded( site.id ) } />
			) }
			{ 'sandbox' === dialog && (
				<NewSandbox onClose={ () => setDialog( '' ) } onAdded={ ( site ) => {
					setDialog( '' );
					void refresh().then( () => newChat( site.id ) );
				} } />
			) }
			{ 'credits' === dialog && <CreditsDialog credits={ credits } onClose={ () => setDialog( '' ) } /> }
			{ 'send' === dialog && session && (
				<SendToSite title={ session.title } sites={ sites.filter( ( s ) => s.id !== session.siteId && 'connect' !== s.kind ) } onClose={ () => setDialog( '' ) } onSend={ async ( input ) => {
					const sent = await api.sendTo( session.id, input );
					const where = sites.find( ( s ) => s.id === input.siteId )?.name ?? 'the site';
					const links = sent.localLinks.length;
					setDialog( '' );
					await refresh();
					open( sent.session.id );
					setNotice( `Sent ${ sent.blockCount } blocks to ${ where } as a draft${ links ? ` — ${ links } file${ 1 === links ? '' : 's' } still point${ 1 === links ? 's' : '' } at the old site` : '' }` );
				} } />
			) }
			{ 'review' === dialog && session && theme && (
				<ReviewTheme state={ theme } site={ sessionSite?.name ?? 'the site' } onClose={ () => setDialog( '' ) } onSync={ turnOnSync }
					onDiscard={ async () => {
						setTheme( await api.themeDiscard( session.siteId ) );
						setDialog( '' );
						setNotice( 'The draft theme was discarded. Header and footer drafts stay in their own chats.' );
						void showChip( chip );
					} }
					onPublish={ async () => {
						try {
							const out = await api.themePublish( session.siteId );
							setTheme( out.state );
							setDialog( '' );
							setNotice( `Published: ${ out.done.join( ', ' ) }.` );
						} finally {
							void loadTheme( session.siteId );
							void showChip( chip );
						}
					} } />
			) }
			{ 'publish' === dialog && session && (
				<ConfirmPublish title={ session.title } site={ sessionSite?.name ?? 'the site' } onClose={ () => setDialog( '' ) }
					part={ onDraft( session ) ? ( 'templates' === session.restBase ? 'template' : 'header or footer' ) : undefined }
					onConfirm={ async ( force ) => {
					const { link } = await api.publish( session.id, force );
					setDialog( '' );
					setNotice( `Published: ${ link }` );
				} } />
			) }
		</div>
	);
}
