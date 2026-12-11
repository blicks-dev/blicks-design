import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { ImageCredit, ImageProvider, KeyedProvider, Site } from '../shared/types';
import { api, type ImageSources } from './api';
import { Icon } from './icons';

export function Dialog( props: { title: string; onClose: () => void; children: ComponentChildren } ) {
	const box = useRef<HTMLDivElement>( null );

	// Escape closes it, and the first field takes the keyboard so a dialog is never a dead end.
	useEffect( () => {
		const first = box.current?.querySelector<HTMLElement>( 'input:not([disabled]), select, textarea, form button[type="submit"]' );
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
	// A Blicks Connect connection is the way in; the approval screen is for Blicks sites without it.
	const [ manual, setManual ] = useState( true );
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
					{ field( 'username', 'Username' ) }
					{ field( 'password', 'Blicks Connect connection password (saved to the Keychain)', 'password' ) }
					<p class="bd-note">On the site, open Settings → Blicks Connect and add a connection. It shows the username and password to enter here.</p>
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						<button type="button" class="bd-btn is-link" onClick={ () => { setManual( false ); setError( '' ); } }>Blicks site without Connect?</button>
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
					: <p class="bd-note">Opens the site's own approval screen. You log in there as usual; WordPress makes a password for this app and it is saved to the Keychain. For a site with Blicks 2 and MCP access on but no Blicks Connect.</p> }
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-actions">
					<button type="button" class="bd-btn is-link" onClick={ () => { setManual( true ); setWaiting( null ); setError( '' ); } }>Use a Blicks Connect connection</button>
					<span class="bd-grow" />
					<button type="button" class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="bd-btn is-primary" disabled={ busy || null !== waiting }>{ waiting ? 'Waiting…' : busy ? 'Checking…' : 'Connect' }</button>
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

/**
 * Publishing a page, or a draft of a header, footer or template (`part`). A part whose original
 * changed meanwhile is refused once (`changed`), and the author decides whether to replace it.
 */
export function ConfirmPublish( props: { title: string; site: string; part?: 'template' | 'header or footer'; onClose: () => void; onConfirm: ( force: boolean ) => Promise<void> } ) {
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const [ changed, setChanged ] = useState( false );
	return (
		<Dialog title={ `Publish “${ props.title }”?` } onClose={ props.onClose }>
			<p>{ props.part
				? `This replaces the live ${ props.part } on ${ props.site } with this draft. Every page that uses it changes. You can undo it from the ${ props.part }'s revisions in the Site Editor.`
				: `This makes the page public on ${ props.site }.` }</p>
			{ error && <p class={ changed ? 'bd-home-warn' : 'bd-error' }>{ error }</p> }
			<div class="bd-actions">
				<button class="bd-btn is-quiet" onClick={ props.onClose }>Cancel</button>
				<button class="bd-btn is-primary" disabled={ busy } onClick={ async () => {
					setBusy( true );
					try {
						await props.onConfirm( changed );
					} catch ( err ) {
						setChanged( 'changed' === ( err as { code?: string } ).code );
						setError( ( err as Error ).message );
						setBusy( false );
					}
				} }>{ busy ? 'Publishing…' : changed ? 'Publish anyway' : 'Publish' }</button>
			</div>
		</Dialog>
	);
}

const SOURCES: { provider: KeyedProvider; name: string; keyUrl: string }[] = [
	{ provider: 'pexels', name: 'Pexels', keyUrl: 'https://www.pexels.com/api/' },
	{ provider: 'pixabay', name: 'Pixabay', keyUrl: 'https://pixabay.com/api/docs/' },
];

/** Where photos come from: one free API key per service, kept in the Keychain. */
/** Where the agent gets photos, and the keys for the services that need one. Shown in Settings. */
export function ImageSourcesPanel( props: { images: ImageSources; onChange: ( images: ImageSources ) => void } ) {
	const [ keys, setKeys ] = useState<Record<string, string>>( {} );
	const [ busy, setBusy ] = useState( '' );
	const [ error, setError ] = useState( '' );
	const run = async ( provider: KeyedProvider, what: () => Promise<{ images: ImageSources }> ) => {
		setBusy( provider );
		setError( '' );
		try {
			props.onChange( ( await what() ).images );
			setKeys( { ...keys, [ provider ]: '' } );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
		setBusy( '' );
	};
	return (
			<div class="bd-dialog-body">
				<div class="bd-source">
					<div class="bd-source-head">
						<b>Openverse</b>
						<span class="bd-badge is-ok"><Icon name="check" />{ props.images.pexels || props.images.pixabay ? 'Fallback' : 'In use' }</span>
					</div>
					<p class="bd-note">No key needed. Public-domain photos only, so none needs a credit. The choice is smaller than the two below.</p>
				</div>
				<p>A free key for either service below gives a wider choice, and is then used first.</p>
				{ SOURCES.map( ( s ) => (
					<form class="bd-source" onSubmit={ ( e ) => {
						e.preventDefault();
						void run( s.provider, () => api.setImageKey( s.provider, keys[ s.provider ] ?? '' ) );
					} }>
						<div class="bd-source-head">
							<b>{ s.name }</b>
							{ props.images[ s.provider ] ? <span class="bd-badge is-ok"><Icon name="check" />Connected</span> : <span class="bd-badge is-quiet">Not set</span> }
							<span class="bd-grow" />
							<a class="bd-btn is-link" href={ s.keyUrl } target="_blank" rel="noreferrer">Get a free key<Icon name="open_in_new" small /></a>
						</div>
						<div class="bd-source-row">
							<input class="bd-fld" type="password" autocomplete="off" spellcheck={ false } aria-label={ `${ s.name } API key` }
								placeholder={ props.images[ s.provider ] ? 'Paste a new key to replace it' : 'Paste the API key' }
								value={ keys[ s.provider ] ?? '' } onInput={ ( e ) => setKeys( { ...keys, [ s.provider ]: ( e.target as HTMLInputElement ).value } ) } />
							<button type="submit" class="bd-btn is-primary" disabled={ ! ( keys[ s.provider ] ?? '' ).trim() || '' !== busy }>{ busy === s.provider ? 'Checking…' : 'Save' }</button>
							{ props.images[ s.provider ] && <button type="button" class="bd-btn is-quiet is-icon" aria-label={ `Remove the ${ s.name } key` } title="Remove this key" disabled={ '' !== busy }
								onClick={ () => void run( s.provider, () => api.removeImageKey( s.provider ) ) }><Icon name="delete" /></button> }
						</div>
					</form>
				) ) }
				{ error && <p class="bd-error">{ error }</p> }
				<p class="bd-note">A key is checked with one search, then kept in the macOS Keychain. It is sent only to the service it belongs to.</p>
			</div>
	);
}

const SERVICE: Record<ImageProvider, string> = { pexels: 'Pexels', pixabay: 'Pixabay', openverse: 'Openverse' };

/** A session's credits as plain text, one photo a line. */
export function creditsText( credits: ImageCredit[] ): string {
	return credits.map( ( c ) => `Photo by ${ c.photographer } ${ 'openverse' === c.provider ? 'via' : 'on' } ${ SERVICE[ c.provider ] } (${ c.license }) — ${ c.pageUrl }` ).join( '\n' );
}

/** The photos this session put on the site, and whose they are. */
export function CreditsDialog( props: { credits: ImageCredit[]; onClose: () => void } ) {
	const [ copied, setCopied ] = useState( false );
	return (
		<Dialog title={ `Photo credits (${ props.credits.length })` } onClose={ props.onClose }>
			<div class="bd-dialog-body">
				<div class="bd-credits">
					{ props.credits.map( ( c ) => (
						<div class="bd-credit">
							<img src={ c.url } alt="" loading="lazy" />
							<div>
								<b>{ c.alt || 'Photo' }</b>
								<span>
									{ c.photographerUrl ? <a href={ c.photographerUrl } target="_blank" rel="noreferrer">{ c.photographer }</a> : c.photographer }
									{ 'openverse' === c.provider ? ' via ' : ' on ' }<a href={ c.pageUrl } target="_blank" rel="noreferrer">{ SERVICE[ c.provider ] }</a>
									{ ' · ' }<a href={ c.licenseUrl } target="_blank" rel="noreferrer">{ c.license }</a>
								</span>
							</div>
						</div>
					) ) }
				</div>
				<p class="bd-note">Every licence here allows free use without credit. Giving it anyway is kind, and this list is saved as credits.json with the session.</p>
				<div class="bd-actions">
					<button class="bd-btn" onClick={ () => void navigator.clipboard.writeText( creditsText( props.credits ) ).then( () => setCopied( true ) ) }>
						<Icon name={ copied ? 'check' : 'link' } />{ copied ? 'Copied' : 'Copy as text' }
					</button>
					<button class="bd-btn is-primary" onClick={ props.onClose }>Done</button>
				</div>
			</div>
		</Dialog>
	);
}
