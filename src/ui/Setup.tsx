import { useEffect, useRef, useState } from 'preact/hooks';
import type { Site } from '../shared/types';
import { api, type SiteCheck } from './api';
import { Icon, Logo } from './icons';
import { inShell, post } from './shell';

/** Always the newest Blicks Connect release. */
export const CONNECT_ZIP = 'https://github.com/blicks-dev/blicks-connect/releases/latest/download/blicks-connect.zip';
const WELCOMED = 'blicks-design:welcomed';

export const connectScreen = ( url: string ) => `${ url }/wp-admin/options-general.php?page=blicks-connect&view=new`;
export const pluginUpload = ( url: string ) => `${ url }/wp-admin/plugin-install.php?tab=upload`;

/** Whether the first-run welcome was finished or skipped in this browser. */
export function welcomed(): boolean {
	try {
		return '1' === localStorage.getItem( WELCOMED );
	} catch {
		return false;
	}
}

export function markWelcomed(): void {
	try {
		localStorage.setItem( WELCOMED, '1' );
	} catch {
		// Storage blocked: the welcome shows again next visit, which is harmless.
	}
}

type Step = 'address' | 'install' | 'connection' | 'done';
const STEPS: { id: Step; label: string }[] = [
	{ id: 'address', label: 'Site' },
	{ id: 'install', label: 'Blicks Connect' },
	{ id: 'connection', label: 'Connection' },
];

/** A link to a WordPress screen, opened beside the app. */
const Out = ( props: { href: string; children: preact.ComponentChildren; primary?: boolean } ) => (
	<a class={ `bd-btn is-sm${ props.primary ? ' is-primary' : '' }` } href={ props.href } target="_blank" rel="noreferrer">
		{ props.children }<Icon name="open_in_new" small />
	</a>
);

/**
 * Connecting a site, one step at a time: its address, Blicks Connect when it is missing, then a
 * connection made on the site and pasted here. Each step says what to do and opens the WordPress
 * screen for it, so there is never a question of what comes next.
 */
export function SiteSetup( props: { url?: string; onDone: ( site: Site ) => void; onCancel?: () => void } ) {
	const [ step, setStep ] = useState<Step>( 'address' );
	const [ address, setAddress ] = useState( props.url ?? '' );
	const [ found, setFound ] = useState<SiteCheck | null>( null );
	const [ form, setForm ] = useState( { name: '', username: '', password: '' } );
	const [ added, setAdded ] = useState<Site | null>( null );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	/** Signing in with a pasted username and password instead of approving on the site. */
	const [ manual, setManual ] = useState( false );
	/** An approval open in the browser: its state, and the link to open it again. */
	const [ waiting, setWaiting ] = useState<{ state: string; link: string } | null>( null );
	const root = useRef<HTMLDivElement>( null );

	// Each step opens with the keyboard on its first field or button.
	useEffect( () => {
		root.current?.querySelector<HTMLElement>( '[data-first]' )?.focus();
	}, [ step, manual ] );

	const check = async ( e?: Event ) => {
		e?.preventDefault();
		setBusy( true );
		setError( '' );
		try {
			const now = await api.checkSite( address );
			setFound( now );
			setAddress( now.url );
			// The name follows the site, unless it was typed for this same one.
			setForm( ( had ) => ( { ...had, name: had.name && found?.url === now.url ? had.name : now.title || new URL( now.url ).hostname } ) );
			setStep( now.connect ? 'connection' : 'install' );
			if ( 'install' === step && ! now.connect ) {
				setError( 'Blicks Connect is not active there yet. Check that it is installed and activated.' );
			}
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
		setBusy( false );
	};

	/** Opens a site's screen beside the app: the browser, or the Mac app's own way of opening links. */
	const openOut = ( url: string, tab: Window | null ) => {
		if ( inShell ) {
			post( { t: 'open', url } );
		} else if ( tab ) {
			tab.location.href = url;
		}
	};

	const approve = async () => {
		if ( ! found ) {
			return;
		}
		setBusy( true );
		setError( '' );
		// Opened first, filled after: a window opened later than the click is blocked.
		const tab = inShell ? null : window.open( 'about:blank', '_blank' );
		try {
			const started = await api.approveSite( found.url, form.name.trim() || found.title );
			openOut( started.authorizeUrl, tab );
			setWaiting( { state: started.state, link: started.authorizeUrl } );
		} catch ( err ) {
			tab?.close();
			setError( ( err as Error ).message );
		}
		setBusy( false );
	};

	// While the approval is open on the site, ask the app whether it came back.
	useEffect( () => {
		if ( ! waiting ) {
			return;
		}
		const timer = setInterval( async () => {
			try {
				const now = await api.approveStatus( waiting.state );
				if ( 'done' === now.status ) {
					const site = ( await api.state() ).sites.find( ( s ) => s.id === now.siteId );
					setWaiting( null );
					if ( site ) {
						setAdded( site );
						setStep( 'done' );
					}
				} else if ( 'error' === now.status ) {
					setWaiting( null );
					setError( now.error ?? 'It did not connect.' );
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
		if ( ! found ) {
			return;
		}
		setBusy( true );
		setError( '' );
		try {
			const { site } = await api.addSite( { name: form.name.trim() || found.title || found.url, url: found.url, username: form.username, password: form.password } );
			setAdded( site );
			setStep( 'done' );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
		setBusy( false );
	};

	// Opened for a known site: straight to what it still needs.
	useEffect( () => {
		props.url && void check();
	}, [] );

	const at = STEPS.findIndex( ( s ) => s.id === step );
	const field = ( key: keyof typeof form, label: string, type = 'text', first = false ) => (
		<label class="bd-label">
			{ label }
			<input class="bd-fld" type={ type } value={ form[ key ] } autocomplete="off" spellcheck={ false } { ...( first ? { 'data-first': true } : {} ) }
				onInput={ ( e ) => { const value = ( e.target as HTMLInputElement ).value; setForm( ( had ) => ( { ...had, [ key ]: value } ) ); } } />
		</label>
	);

	return (
		<div ref={ root } class="bd-setup">
			{ 'done' !== step && (
				<ol class="bd-setup-progress" aria-label="Steps">
					{ STEPS.map( ( s, i ) => (
						<li class={ i < at ? 'is-done' : i === at ? 'is-now' : '' } aria-current={ i === at ? 'step' : undefined }>
							<span class="bd-setup-dot">{ i < at ? <Icon name="check" small /> : i + 1 }</span>{ s.label }
						</li>
					) ) }
				</ol>
			) }

			{ 'address' === step && (
				<form class="bd-setup-step" onSubmit={ check }>
					<h3>Which site?</h3>
					<p>The address of a WordPress site you can sign in to as an administrator.</p>
					<input class="bd-fld" data-first value={ address } placeholder="https://example.com" aria-label="Site address" autocomplete="url" spellcheck={ false }
						onInput={ ( e ) => setAddress( ( e.target as HTMLInputElement ).value ) } />
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						{ props.onCancel && <button type="button" class="bd-btn is-quiet" onClick={ props.onCancel }>Cancel</button> }
						<span class="bd-grow" />
						<button type="submit" class="bd-btn is-primary" disabled={ busy || ! address.trim() }>{ busy ? 'Checking…' : 'Continue' }</button>
					</div>
				</form>
			) }

			{ 'install' === step && found && (
				<div class="bd-setup-step">
					<h3>Install Blicks Connect</h3>
					<p>{ found.title || found.url } needs the free Blicks Connect plugin. It lets this app work on drafts and show them here, and only reaches what you allow.</p>
					<ol class="bd-setup-todo">
						<li><span>Download the plugin.</span><Out href={ CONNECT_ZIP } primary>Download blicks-connect.zip</Out></li>
						<li><span>Upload it on the site: choose the zip, then Install Now.</span><Out href={ pluginUpload( found.url ) }>Open Plugins → Upload</Out></li>
						<li><span>Click <b>Activate Plugin</b>.</span></li>
					</ol>
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						<button type="button" class="bd-btn is-quiet" onClick={ () => { setStep( 'address' ); setError( '' ); } }>Back</button>
						<span class="bd-grow" />
						<button type="button" class="bd-btn is-primary" data-first disabled={ busy } onClick={ () => void check() }>{ busy ? 'Checking…' : 'It’s active, continue' }</button>
					</div>
				</div>
			) }

			{ 'connection' === step && found && ! manual && (
				<div class="bd-setup-step">
					<h3>Approve Blicks Design on { found.title || 'the site' }</h3>
					<p>The site opens its own approval screen in your browser. Sign in there as usual, choose what the app may do, and approve. Nothing to copy: this step finishes by itself.</p>
					<ul class="bd-setup-can">
						<li><Icon name="check" small /><span>Give <b>Content</b> at least <b>Drafts only</b>, so pages are built on drafts.</span></li>
						<li><Icon name="check" small /><span>Give <b>Site design</b> <b>Write</b> to work on headers and footers too.</span></li>
						<li><Icon name="check" small /><span>Pause or remove it any time under Settings → Blicks Connect.</span></li>
					</ul>
					{ waiting && <p class="bd-note" role="status"><Icon name="progress_activity" small spin />Waiting for you to approve on the site… <a href={ waiting.link } target="_blank" rel="noreferrer">Open it again</a></p> }
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						<button type="button" class="bd-btn is-quiet" onClick={ () => { setStep( 'address' ); setWaiting( null ); setError( '' ); } }>Back</button>
						<span class="bd-grow" />
						<button type="button" class="bd-btn is-primary" data-first disabled={ busy || null !== waiting } onClick={ () => void approve() }>
							{ busy ? 'Opening…' : waiting ? 'Waiting…' : 'Approve on the site' }<Icon name="open_in_new" small />
						</button>
					</div>
					<p class="bd-setup-alt">Site can’t show the approval screen? <button type="button" class="bd-setup-link" onClick={ () => { setManual( true ); setWaiting( null ); setError( '' ); } }>Use a username and password instead</button></p>
				</div>
			) }

			{ 'connection' === step && found && manual && (
				<form class="bd-setup-step" onSubmit={ connect }>
					<h3>Add a connection by hand</h3>
					<p>For a site that cannot show the approval screen. A connection is this app’s own sign-in, with the access you choose.</p>
					<ol class="bd-setup-todo">
						<li><span>Open Blicks Connect on the site.</span><Out href={ connectScreen( found.url ) } primary>Open Settings → Blicks Connect</Out></li>
						<li><span>Name it <b>Blicks Design</b>. Set <b>Content</b> to <b>Drafts only</b>, and <b>Site design</b> to <b>Write</b> for headers and footers. Save.</span></li>
						<li><span>Copy the username and password it shows. The password is shown once.</span></li>
					</ol>
					{ field( 'username', 'Username', 'text', true ) }
					{ field( 'password', 'Password (saved to the Keychain)', 'password' ) }
					{ field( 'name', 'Name in this app' ) }
					{ error && <p class="bd-error">{ error }</p> }
					<div class="bd-actions">
						<button type="button" class="bd-btn is-quiet" onClick={ () => { setManual( false ); setError( '' ); } }>Back</button>
						<span class="bd-grow" />
						<button type="submit" class="bd-btn is-primary" disabled={ busy || ! form.username.trim() || ! form.password }>{ busy ? 'Connecting…' : 'Connect' }</button>
					</div>
				</form>
			) }

			{ 'done' === step && added && (
				<div class="bd-setup-step">
					<span class="bd-gs-ok"><Icon name="check_circle" />Connected</span>
					<h3>{ added.name } is ready</h3>
					<ul class="bd-setup-can">
						<li><Icon name="check" small />Builds and changes pages on drafts</li>
						<li><Icon name="check" small />Shows each draft live beside the chat</li>
						<li><Icon name="check" small />{ added.blicks ? 'Uses Blicks blocks' : 'Uses WordPress’s own blocks. Activate Blicks on the site for more.' }</li>
						<li><Icon name="check" small />Nothing is public until you press Publish</li>
					</ul>
					<div class="bd-actions">
						<span class="bd-grow" />
						<button type="button" class="bd-btn is-primary" data-first onClick={ () => props.onDone( added ) }>Start building<Icon name="arrow_upward" small /></button>
					</div>
				</div>
			) }
		</div>
	);
}

/**
 * The first thing a new install shows: what the app does, and a choice between the built-in
 * sandbox (nothing to set up) and connecting a site, which walks through it step by step.
 */
export function Welcome( props: { onSandbox: () => void; onAdded: ( site: Site ) => void; onSkip: () => void } ) {
	const [ own, setOwn ] = useState( false );
	return (
		<div class="bd-welcome">
			<div class="bd-welcome-card">
				<div class="bd-home-brand"><Logo /><span>Blicks Design</span><span class="bd-beta" title="Blicks Design is in beta: expect rough edges, and tell us what breaks">Beta</span></div>
				{ ! own ? (
					<>
						<h1>Build WordPress pages by describing them</h1>
						<ul class="bd-welcome-how">
							<li><b>1</b>Describe a page in the chat, or answer a few quick questions.</li>
							<li><b>2</b>Watch the draft take shape beside it, and point at anything to change it.</li>
							<li><b>3</b>Publish when you are happy. Nothing is public before that.</li>
						</ul>
						<h2>Where do you want to start?</h2>
						<div class="bd-gs-goals">
							<button class="bd-gs-goal" onClick={ props.onSandbox }>
								<Icon name="desktop_windows" />
								<span><strong>Try it in the sandbox</strong><small>A WordPress site inside the app. Nothing to set up.</small></span>
							</button>
							<button class="bd-gs-goal" onClick={ () => setOwn( true ) }>
								<Icon name="language" />
								<span><strong>Connect my site</strong><small>About 3 minutes. You need to be an administrator.</small></span>
							</button>
						</div>
						<button class="bd-btn is-link bd-welcome-skip" onClick={ props.onSkip }>Skip for now</button>
					</>
				) : (
					<>
						<h1>Connect your site</h1>
						<SiteSetup onDone={ props.onAdded } onCancel={ () => setOwn( false ) } />
					</>
				) }
			</div>
		</div>
	);
}
