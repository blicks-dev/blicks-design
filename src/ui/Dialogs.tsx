import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { PageRow, Site } from '../shared/types';
import { api } from './api';
import { Icon } from './icons';

export function Dialog( props: { title: string; onClose: () => void; children: ComponentChildren } ) {
	const box = useRef<HTMLDivElement>( null );

	// Escape closes it, and the first field takes the keyboard so a dialog is never a dead end.
	useEffect( () => {
		const first = box.current?.querySelector<HTMLElement>( 'input:not([disabled]), select, form button[type="submit"]' );
		first?.focus();
		const onKey = ( e: KeyboardEvent ) => 'Escape' === e.key && props.onClose();
		window.addEventListener( 'keydown', onKey );
		return () => window.removeEventListener( 'keydown', onKey );
	}, [] );

	return (
		<div class="bd-scrim" onClick={ ( e ) => e.target === e.currentTarget && props.onClose() }>
			<div ref={ box } class="bd-dialog" role="dialog" aria-modal="true" aria-label={ props.title }>
				<div class="bd-dialog-head">
					<h2>{ props.title }</h2>
					<button type="button" class="bd-btn is-quiet is-icon" aria-label="Close" onClick={ props.onClose }><Icon name="close" /></button>
				</div>
				{ props.children }
			</div>
		</div>
	);
}

export function AddSite( props: { onClose: () => void; onAdded: ( site: { id: string } ) => void } ) {
	const [ manual, setManual ] = useState( false );
	const [ form, setForm ] = useState( { name: '', url: 'https://', username: '', password: '' } );
	const [ busy, setBusy ] = useState( false );
	const [ waiting, setWaiting ] = useState<{ state: string; link: string } | null>( null );
	const [ error, setError ] = useState( '' );
	const field = ( key: keyof typeof form, label: string, type = 'text' ) => (
		<label class="bd-label">
			{ label }
			<input class="bd-fld" type={ type } value={ form[ key ] } autocomplete="off" disabled={ null !== waiting }
				onInput={ ( e ) => setForm( { ...form, [ key ]: ( e.target as HTMLInputElement ).value } ) } />
		</label>
	);

	// While the approval screen is open in another tab, ask the daemon whether it came back.
	useEffect( () => {
		if ( ! waiting ) {
			return;
		}
		const timer = setInterval( async () => {
			try {
				const now = await api.connectStatus( waiting.state );
				if ( 'done' === now.status && now.siteId ) {
					props.onAdded( { id: now.siteId } );
				} else if ( 'waiting' !== now.status ) {
					setWaiting( null );
					setError( 'rejected' === now.status ? 'The request was declined on the site.' : now.error ?? 'It did not connect.' );
				}
			} catch ( err ) {
				setWaiting( null );
				setError( ( err as Error ).message );
			}
		}, 1500 );
		return () => clearInterval( timer );
	}, [ waiting ] );

	const connect = async ( e: Event ) => {
		e.preventDefault();
		setBusy( true );
		setError( '' );
		// Opened first, filled after: a window opened later than the click is blocked.
		const tab = window.open( 'about:blank', '_blank' );
		try {
			const started = await api.connect( { url: form.url, name: form.name } );
			if ( tab ) {
				tab.location.href = started.authorizeUrl;
			}
			setWaiting( { state: started.state, link: started.authorizeUrl } );
		} catch ( err ) {
			tab?.close();
			setError( ( err as Error ).message );
		}
		setBusy( false );
	};
	const save = async ( e: Event ) => {
		e.preventDefault();
		setBusy( true );
		setError( '' );
		try {
			props.onAdded( ( await api.addSite( form ) ).site );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
		setBusy( false );
	};

	if ( manual ) {
		return (
			<Dialog title="Add a site" onClose={ props.onClose }>
				<form onSubmit={ save }>
					{ field( 'name', 'Name' ) }
					{ field( 'url', 'Site URL' ) }
					{ field( 'username', 'WordPress username' ) }
					{ field( 'password', 'Application or Blicks Connect password (saved to the Keychain)', 'password' ) }
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						<button type="button" class="bd-btn is-link" onClick={ () => { setManual( false ); setError( '' ); } }>Connect in the browser instead</button>
						<span class="bd-grow" />
						<button type="button" class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
						<button type="submit" class="bd-btn is-primary" disabled={ busy }>{ busy ? 'Checking…' : 'Save' }</button>
					</div>
				</form>
			</Dialog>
		);
	}
	return (
		<Dialog title="Connect a site" onClose={ props.onClose }>
			<form onSubmit={ connect }>
				{ field( 'url', 'Site URL' ) }
				{ field( 'name', 'Name (optional)' ) }
				{ waiting
					? <p class="bd-note">Waiting for you to approve “Blicks Design” on the site, in the tab that just opened. <a href={ waiting.link } target="_blank" rel="noreferrer">Open it again</a></p>
					: <p class="bd-note">Opens the site's own approval screen. You log in there as usual; WordPress makes a password for this app and it is saved to the Keychain. The site needs Blicks 2 with MCP access on. A site with Blicks Connect instead: add a connection under Settings → Blicks Connect and enter its password by hand.</p> }
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" class="bd-btn is-link" onClick={ () => { setManual( true ); setWaiting( null ); setError( '' ); } }>Enter a password by hand</button>
					<span class="bd-grow" />
					<button type="button" class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="bd-btn is-primary" disabled={ busy || null !== waiting }>{ waiting ? 'Waiting…' : busy ? 'Checking…' : 'Connect' }</button>
				</div>
			</form>
		</Dialog>
	);
}

type Kind = 'pages' | 'template-parts' | 'templates';

const KINDS: { kind: Kind; label: string }[] = [
	{ kind: 'pages', label: 'Page' },
	{ kind: 'template-parts', label: 'Header or footer' },
	{ kind: 'templates', label: 'Template' },
];

/** Parts sorted the way a theme thinks of them: headers, then footers, then the rest. */
const AREAS: { area: string; label: string }[] = [
	{ area: 'header', label: 'Headers' },
	{ area: 'footer', label: 'Footers' },
	{ area: '', label: 'Other parts' },
];

export function NewSession( props: { site: Site; pages: PageRow[] | null; onClose: () => void; onCreate: ( input: { postId?: number; title: string; restBase?: string; restId?: string } ) => Promise<void> } ) {
	const [ kind, setKind ] = useState<Kind>( 'pages' );
	const [ pick, setPick ] = useState( 'new' );
	const [ title, setTitle ] = useState( 'Untitled page' );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const key = ( p: PageRow ) => p.restId ? `${ p.restBase }:${ p.restId }` : String( p.id );
	const of = ( restBase: string ) => props.pages?.filter( ( p ) => p.restBase === restBase ) ?? [];
	const picked = props.pages?.find( ( p ) => key( p ) === pick );
	const create = async ( e: Event ) => {
		e.preventDefault();
		if ( 'pages' !== kind && ! picked ) {
			return;
		}
		setBusy( true );
		try {
			await props.onCreate( ! picked ? { title } : picked.restId ? { title: picked.title, restBase: picked.restBase, restId: picked.restId } : { postId: picked.id, title: picked.title } );
		} catch ( err ) {
			setError( ( err as Error ).message );
			setBusy( false );
		}
	};
	const choose = ( next: Kind ) => {
		setKind( next );
		setError( '' );
		// A page session starts on a new draft; the others on their first item (the header, usually).
		const parts = of( 'template-parts' );
		const first = 'pages' === next ? null : 'template-parts' === next ? parts.find( ( p ) => 'header' === p.area ) ?? parts[ 0 ] : of( next )[ 0 ];
		setPick( first ? key( first ) : 'new' );
	};
	const option = ( p: PageRow ) => <option value={ key( p ) }>{ p.restId ? p.title : `${ p.title } (${ p.status } #${ p.id })` }</option>;
	const parts = of( 'template-parts' );
	const inArea = ( area: string ) => parts.filter( ( p ) => area ? p.area === area : ! AREAS.some( ( a ) => a.area && a.area === p.area ) );
	const live = 'pages' !== kind;
	return (
		<Dialog title={ `New session on ${ props.site.name }` } onClose={ props.onClose }>
			<form onSubmit={ create }>
				<div class="bd-seg bd-kinds" role="group" aria-label="What to work on">
					{ KINDS.map( ( k ) => (
						<button type="button" aria-pressed={ kind === k.kind } onClick={ () => choose( k.kind ) }>
							{ k.label }{ 'pages' !== k.kind && props.pages && <span class="bd-count">{ of( k.kind ).length }</span> }
						</button>
					) ) }
				</div>
				{ null === props.pages && <p class="bd-note">Loading what the site has…</p> }
				{ props.pages && 'pages' === kind && (
					<label class="bd-label">
						Page
						<select class="bd-fld" value={ pick } onChange={ ( e ) => setPick( ( e.target as HTMLSelectElement ).value ) }>
							<option value="new">New draft page</option>
							{ of( 'pages' ).map( option ) }
						</select>
					</label>
				) }
				{ props.pages && 'template-parts' === kind && ( parts.length > 0 ? (
					<label class="bd-label">
						Part
						<select class="bd-fld" value={ pick } onChange={ ( e ) => setPick( ( e.target as HTMLSelectElement ).value ) }>
							{ AREAS.map( ( a ) => inArea( a.area ).length > 0 && <optgroup label={ a.label }>{ inArea( a.area ).map( option ) }</optgroup> ) }
						</select>
					</label>
				) : <p class="bd-note">This site's theme has no headers or footers to edit. Template parts come with block themes.</p> ) }
				{ props.pages && 'templates' === kind && ( of( 'templates' ).length > 0 ? (
					<label class="bd-label">
						Template
						<select class="bd-fld" value={ pick } onChange={ ( e ) => setPick( ( e.target as HTMLSelectElement ).value ) }>
							{ of( 'templates' ).map( option ) }
						</select>
					</label>
				) : <p class="bd-note">This site's theme has no templates to edit. Templates come with block themes.</p> ) }
				{ 'pages' === kind && 'new' === pick && (
					<label class="bd-label">
						Title
						<input class="bd-fld" value={ title } onInput={ ( e ) => setTitle( ( e.target as HTMLInputElement ).value ) } />
					</label>
				) }
				{ 'pages' === kind && picked && <p class="bd-note">The agent will write to this page directly. Each write is kept as a revision you can undo.</p> }
				{ live && picked && <p class="bd-note"><b>This is live.</b> A { 'templates' === kind ? 'template' : 'header or footer' } has no draft: each write shows on { props.site.builtin ? 'the sandbox' : props.site.name } at once, on every page that uses it. Each write can be undone from the turns menu.</p> }
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="bd-btn is-primary" disabled={ busy || ( live && ! picked ) }>{ busy ? 'Creating…' : 'Start' }</button>
				</div>
			</form>
		</Dialog>
	);
}

export function SendToSite( props: { title: string; sites: Site[]; onClose: () => void; onSend: ( input: { siteId: string; title: string } ) => Promise<void> } ) {
	const [ siteId, setSiteId ] = useState( props.sites[ 0 ]?.id ?? '' );
	const [ title, setTitle ] = useState( props.title );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const name = props.sites.find( ( s ) => s.id === siteId )?.name ?? 'the site';
	const send = async ( e: Event ) => {
		e.preventDefault();
		setBusy( true );
		setError( '' );
		try {
			await props.onSend( { siteId, title } );
		} catch ( err ) {
			setError( ( err as Error ).message );
			setBusy( false );
		}
	};
	if ( 0 === props.sites.length ) {
		return (
			<Dialog title="Send this page to a site" onClose={ props.onClose }>
				<p>There is no other site to send to yet. Open the site menu at the top of the chat, choose <b>Add a site</b>, then come back here.</p>
				<div class="bd-actions"><button class="bd-btn" onClick={ props.onClose }>Close</button></div>
			</Dialog>
		);
	}
	return (
		<Dialog title="Send this page to a site" onClose={ props.onClose }>
			<form onSubmit={ send }>
				<label class="bd-label">
					Site
					<select class="bd-fld" value={ siteId } onChange={ ( e ) => setSiteId( ( e.target as HTMLSelectElement ).value ) }>
						{ props.sites.map( ( s ) => <option value={ s.id }>{ s.name }</option> ) }
					</select>
				</label>
				<label class="bd-label">
					Page title
					<input class="bd-fld" value={ title } onInput={ ( e ) => setTitle( ( e.target as HTMLInputElement ).value ) } />
				</label>
				<p>Creates a new draft on { name }, checked by that site's own Blicks first. Nothing is published and no existing page changes.</p>
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="bd-btn is-primary" disabled={ busy || ! siteId }>{ busy ? 'Sending…' : 'Send as draft' }</button>
				</div>
			</form>
		</Dialog>
	);
}

export function ConfirmPublish( props: { title: string; site: string; onClose: () => void; onConfirm: () => Promise<void> } ) {
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	return (
		<Dialog title={ `Publish “${ props.title }”?` } onClose={ props.onClose }>
			<p>This makes the page public on { props.site }.</p>
			{ error && <p class="bd-error">{ error }</p> }
			<div class="bd-actions">
				<button class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
				<button class="bd-btn is-primary" disabled={ busy } onClick={ async () => {
					setBusy( true );
					try {
						await props.onConfirm();
					} catch ( err ) {
						setError( ( err as Error ).message );
						setBusy( false );
					}
				} }>{ busy ? 'Publishing…' : 'Publish' }</button>
			</div>
		</Dialog>
	);
}
