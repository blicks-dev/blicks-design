import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { PageRow, Site } from '../shared/types';
import { api } from './api';

export function Dialog( props: { title: string; onClose: () => void; children: ComponentChildren } ) {
	return (
		<div class="bd-scrim" onClick={ ( e ) => e.target === e.currentTarget && props.onClose() }>
			<div class="bd-dialog" role="dialog" aria-modal="true" aria-label={ props.title }>
				<h2>{ props.title }</h2>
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
		<label>
			{ label }
			<input type={ type } value={ form[ key ] } autocomplete="off" disabled={ null !== waiting }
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
					{ field( 'password', 'Application password (saved to the Keychain)', 'password' ) }
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						<button type="button" class="bd-linkish" onClick={ () => { setManual( false ); setError( '' ); } }>Connect in the browser instead</button>
						<span class="bd-grow" />
						<button type="button" onClick={ props.onClose }>Cancel</button>
						<button type="submit" class="pri" disabled={ busy }>{ busy ? 'Checking…' : 'Save' }</button>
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
					: <p class="bd-note">Opens the site's own approval screen. You log in there as usual; WordPress makes a password for this app and it is saved to the Keychain. The site needs Blicks 2 with MCP access on.</p> }
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" class="bd-linkish" onClick={ () => { setManual( true ); setWaiting( null ); setError( '' ); } }>Enter a password by hand</button>
					<span class="bd-grow" />
					<button type="button" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="pri" disabled={ busy || null !== waiting }>{ waiting ? 'Waiting…' : busy ? 'Checking…' : 'Connect' }</button>
				</div>
			</form>
		</Dialog>
	);
}

export function NewSession( props: { site: Site; pages: PageRow[] | null; onClose: () => void; onCreate: ( input: { postId?: number; title: string } ) => Promise<void> } ) {
	const [ pick, setPick ] = useState( 'new' );
	const [ title, setTitle ] = useState( 'Untitled page' );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const create = async ( e: Event ) => {
		e.preventDefault();
		setBusy( true );
		try {
			const page = props.pages?.find( ( p ) => String( p.id ) === pick );
			await props.onCreate( page ? { postId: page.id, title: page.title } : { title } );
		} catch ( err ) {
			setError( ( err as Error ).message );
			setBusy( false );
		}
	};
	return (
		<Dialog title={ `New session on ${ props.site.name }` } onClose={ props.onClose }>
			<form onSubmit={ create }>
				<label>
					Page
					<select value={ pick } onChange={ ( e ) => setPick( ( e.target as HTMLSelectElement ).value ) }>
						<option value="new">New draft page</option>
						{ props.pages?.map( ( p ) => <option value={ String( p.id ) }>{ p.title } ({ p.status } #{ p.id })</option> ) }
					</select>
				</label>
				{ 'new' === pick && (
					<label>
						Title
						<input value={ title } onInput={ ( e ) => setTitle( ( e.target as HTMLInputElement ).value ) } />
					</label>
				) }
				{ 'new' !== pick && <p class="bd-note">The agent will write to this page directly. Each write is kept as a revision you can undo.</p> }
				{ null === props.pages && <p class="bd-note">Loading pages…</p> }
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="pri" disabled={ busy }>{ busy ? 'Creating…' : 'Start' }</button>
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
				<p>There is no other site to send to yet. Add one with <b>+ Site</b>, then come back here.</p>
				<div class="bd-actions"><button onClick={ props.onClose }>Close</button></div>
			</Dialog>
		);
	}
	return (
		<Dialog title="Send this page to a site" onClose={ props.onClose }>
			<form onSubmit={ send }>
				<label>
					Site
					<select value={ siteId } onChange={ ( e ) => setSiteId( ( e.target as HTMLSelectElement ).value ) }>
						{ props.sites.map( ( s ) => <option value={ s.id }>{ s.name }</option> ) }
					</select>
				</label>
				<label>
					Page title
					<input value={ title } onInput={ ( e ) => setTitle( ( e.target as HTMLInputElement ).value ) } />
				</label>
				<p>Creates a new draft on { name }, checked by that site's own Blicks first. Nothing is published and no existing page changes.</p>
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="pri" disabled={ busy || ! siteId }>{ busy ? 'Sending…' : 'Send as draft' }</button>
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
				<button onClick={ props.onClose }>Cancel</button>
				<button class="pri" disabled={ busy } onClick={ async () => {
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
