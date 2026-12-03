import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { PageRow, Site } from '../shared/types';
import { api } from './api';

export function Dialog( props: { title: string; onClose: () => void; children: ComponentChildren } ) {
	return (
		<div class="bc-scrim" onClick={ ( e ) => e.target === e.currentTarget && props.onClose() }>
			<div class="bc-dialog" role="dialog" aria-modal="true" aria-label={ props.title }>
				<h2>{ props.title }</h2>
				{ props.children }
			</div>
		</div>
	);
}

export function AddSite( props: { onClose: () => void; onAdded: ( site: Site ) => void } ) {
	const [ form, setForm ] = useState( { name: '', url: 'https://', username: '', password: '' } );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const field = ( key: keyof typeof form, label: string, type = 'text' ) => (
		<label>
			{ label }
			<input type={ type } value={ form[ key ] } autocomplete="off"
				onInput={ ( e ) => setForm( { ...form, [ key ]: ( e.target as HTMLInputElement ).value } ) } />
		</label>
	);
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
	return (
		<Dialog title="Add a site" onClose={ props.onClose }>
			<form onSubmit={ save }>
				{ field( 'name', 'Name' ) }
				{ field( 'url', 'Site URL' ) }
				{ field( 'username', 'WordPress username' ) }
				{ field( 'password', 'Application password (saved to the Keychain)', 'password' ) }
				{ error && <p class="bc-error">{ error }</p> }
				<div class="bc-actions">
					<button type="button" onClick={ props.onClose }>Cancel</button>
					<button type="submit" class="pri" disabled={ busy }>{ busy ? 'Checking…' : 'Save' }</button>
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
				{ 'new' !== pick && <p class="bc-note">The agent will write to this page directly. Each write is kept as a revision you can undo.</p> }
				{ null === props.pages && <p class="bc-note">Loading pages…</p> }
				{ error && <p class="bc-error">{ error }</p> }
				<div class="bc-actions">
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
				<div class="bc-actions"><button onClick={ props.onClose }>Close</button></div>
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
				{ error && <p class="bc-error">{ error }</p> }
				<div class="bc-actions">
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
			{ error && <p class="bc-error">{ error }</p> }
			<div class="bc-actions">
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
