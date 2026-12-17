import { useEffect, useState } from 'preact/hooks';
import type { AppSettings, ProviderId, ProviderInfo } from '../shared/types';
import { api, type ImageSources } from './api';
import { ImageSourcesPanel } from './Dialogs';
import { Icon, Logo } from './icons';

const INSTRUCTIONS_MAX = 8000;
export type SettingsTab = 'providers' | 'instructions' | 'images';

const TABS: { id: SettingsTab; label: string; icon: 'terminal' | 'edit_square' | 'image'; lead: string }[] = [
	{ id: 'providers', label: 'Models and providers', icon: 'terminal', lead: 'The coding CLI that builds your pages, and the model it uses. Each one uses its own sign-in and its own plan; the app only starts it.' },
	{ id: 'instructions', label: 'Instructions', icon: 'edit_square', lead: 'Rules the agent follows in every chat, on every site: your tone of voice, spelling, things to always or never do.' },
	{ id: 'images', label: 'Image sources', icon: 'image', lead: 'Where the agent finds free photos for a build. It copies the ones it uses into the site\'s media library and keeps each photographer\'s credit.' },
];

/**
 * The app's settings, as a screen of its own: which coding CLI builds and with which model, and
 * the instructions that go with every message. Model and CLI choices save as they are made.
 */
export function SettingsScreen( props: { tab: SettingsTab; onTab: ( tab: SettingsTab ) => void; onBack: () => void; onChange: ( settings: AppSettings ) => void; images: ImageSources | null; onImages: ( images: ImageSources ) => void } ) {
	const tab = props.tab;
	const current = TABS.find( ( t ) => t.id === tab ) ?? TABS[ 0 ];
	const [ settings, setSettings ] = useState<AppSettings | null>( null );
	const [ providers, setProviders ] = useState<ProviderInfo[]>( [] );
	const [ models, setModels ] = useState<Partial<Record<ProviderId, string>>>( {} );
	const [ text, setText ] = useState( '' );
	const [ busy, setBusy ] = useState( '' );
	const [ saved, setSaved ] = useState( '' );
	const [ error, setError ] = useState( '' );

	const take = ( r: { settings: AppSettings; providers: ProviderInfo[] } ) => {
		setSettings( r.settings );
		setProviders( r.providers );
		props.onChange( r.settings );
		return r;
	};
	const run = async ( what: string, call: () => Promise<{ settings: AppSettings; providers: ProviderInfo[] }>, note = '' ) => {
		setBusy( what );
		setError( '' );
		setSaved( '' );
		try {
			take( await call() );
			setSaved( note );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
		setBusy( '' );
	};

	useEffect( () => {
		api.settings().then( ( r ) => {
			take( r );
			setModels( r.settings.models );
			setText( r.settings.instructions );
		} ).catch( ( err ) => setError( ( err as Error ).message ) );
	}, [] );

	const saveModel = ( id: ProviderId ) => {
		const name = ( models[ id ] ?? '' ).trim();
		if ( settings && name !== ( settings.models[ id ] ?? '' ) ) {
			void run( `model:${ id }`, () => api.saveSettings( { models: { [ id ]: name } } ) ).then( () => setModels( ( m ) => ( { ...m, [ id ]: name } ) ) );
		}
	};

	return (
		<div class="bd-home bd-settings">
			<nav class="bd-home-side" aria-label="Settings">
				<div class="bd-home-brand"><Logo /><span>Blicks Design</span><span class="bd-beta" title="Blicks Design is in beta: expect rough edges, and tell us what breaks">Beta</span></div>
				<button class="bd-node bd-home-add" onClick={ props.onBack }><Icon name="home" small /><span>Back to Home</span></button>
				<h3 class="bd-micro bd-home-label">Settings</h3>
				<div class="bd-home-list" role="tablist" aria-orientation="vertical">
					{ TABS.map( ( t ) => (
						<button role="tab" class="bd-node bd-home-add" aria-selected={ t.id === tab } aria-current={ t.id === tab ? 'true' : undefined } onClick={ () => props.onTab( t.id ) }>
							<Icon name={ t.icon } small /><span>{ t.label }</span>
						</button>
					) ) }
				</div>
			</nav>

			<main class="bd-home-main">
			<div class="bd-settings-page">
			<header class="bd-settings-head">
				<div class="bd-settings-narrow">
					<button class="bd-btn is-quiet is-sm" onClick={ props.onBack }><Icon name="home" small />Home</button>
					<select class="bd-fld" aria-label="Section" value={ tab } onChange={ ( e ) => props.onTab( ( e.target as HTMLSelectElement ).value as SettingsTab ) }>
						{ TABS.map( ( t ) => <option value={ t.id }>{ t.label }</option> ) }
					</select>
				</div>
				<h1>{ current.label }</h1>
				<p>{ current.lead }</p>
			</header>

			{ ! settings && ! error && 'images' !== tab && <p class="bd-note">Looking for the CLIs on this Mac…</p> }

			{ settings && 'providers' === tab && (
				<div class="bd-dialog-body" role="tabpanel">
					<div class="bd-set-lead">
						<p class="bd-note">{ providers.filter( ( p ) => p.installed ).length } of { providers.length } found on this Mac.</p>
						<button class="bd-btn is-sm" disabled={ '' !== busy } onClick={ () => void run( 'look', () => api.settings( true ) ) }>
							<Icon name={ 'look' === busy ? 'progress_activity' : 'refresh' } small spin={ 'look' === busy } />Look again
						</button>
					</div>
					{ providers.map( ( p ) => {
						const on = settings.provider === p.id;
						return (
							<div class={ `bd-source bd-cli${ on ? ' is-on' : '' }` }>
								<div class="bd-source-head">
									<b>{ p.name }</b>
									<span class="bd-age">{ p.by }</span>
									{ 'experimental' === p.state && <span class="bd-badge is-warn" title="Driven through its command line and the app's own tool server. Written from its documentation and not yet tried on a real install.">Experimental</span> }
									<span class="bd-grow" />
									{ on
										? <span class="bd-badge is-ok"><Icon name="check" />In use</span>
										: p.installed
											? <button class="bd-btn is-sm" disabled={ '' !== busy } onClick={ () => void run( `use:${ p.id }`, () => api.saveSettings( { provider: p.id } ) ) }>Use</button>
											: <span class="bd-badge is-quiet">Not installed</span> }
								</div>
								{ p.installed ? (
									<>
										<p class="bd-note">{ p.path ? <>{ p.version && `Version ${ p.version } · ` }<code>{ p.path }</code></> : 'Comes with the app. Uses your Claude Code sign-in.' }</p>
										<label class="bd-source-row bd-cli-model">
											<span>Model</span>
											<input class="bd-fld" list={ `bd-models-${ p.id }` } spellcheck={ false } autocomplete="off" placeholder="The CLI's own default"
												value={ models[ p.id ] ?? '' }
												onInput={ ( e ) => setModels( { ...models, [ p.id ]: ( e.target as HTMLInputElement ).value } ) }
												onBlur={ () => saveModel( p.id ) }
												onKeyDown={ ( e ) => 'Enter' === e.key && saveModel( p.id ) } />
											<datalist id={ `bd-models-${ p.id }` }>{ p.models.map( ( m ) => <option value={ m } /> ) }</datalist>
										</label>
									</>
								) : (
									<p class="bd-note">Install it, sign in once in a terminal, then Look again: <code>{ p.install }</code> <a href={ p.url } target="_blank" rel="noreferrer">About { p.name }</a></p>
								) }
							</div>
						);
					} ) }
					<p class="bd-note">Any model name the CLI accepts can be typed. Rewording text on the page always uses Claude Code. A change applies from the next message.</p>
				</div>
			) }

			{ settings && 'instructions' === tab && (
				<form class="bd-dialog-body" role="tabpanel" onSubmit={ ( e ) => {
					e.preventDefault();
					void run( 'text', () => api.saveSettings( { instructions: text } ), 'Saved. Used from the next message.' );
				} }>
					<textarea class="bd-fld bd-set-text" value={ text } maxLength={ INSTRUCTIONS_MAX } spellcheck={ false } aria-label="Instructions for every chat"
						placeholder={ 'Write in British English.\nNo exclamation marks.\nEvery page ends with a contact section.' }
						onInput={ ( e ) => {
							setText( ( e.target as HTMLTextAreaElement ).value );
							setSaved( '' );
						} } />
					<div class="bd-source-row bd-set-foot">
						<span class="bd-note">{ saved || `${ text.length.toLocaleString() } of ${ INSTRUCTIONS_MAX.toLocaleString() } characters. The app's own safety rules still come first.` }</span>
						<span class="bd-grow" />
						<button type="submit" class="bd-btn is-primary" disabled={ '' !== busy || text.trim() === settings.instructions }>{ 'text' === busy ? 'Saving…' : 'Save' }</button>
					</div>
				</form>
			) }

			{ 'images' === tab && props.images && <ImageSourcesPanel images={ props.images } onChange={ props.onImages } /> }

			{ error && <p class="bd-error">{ error }</p> }
			</div>
			</main>
		</div>
	);
}
