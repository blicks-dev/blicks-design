import type { SiteBuild, SitePlan, AppSettings, ProviderInfo, ImageCredit, KeyedProvider, TextEdit, PageRef, PageRow, PreviewInfo, PushEvent, SandboxState, Session, SessionSummary, Site, ThemeState, VariantSet } from '../shared/types';

/** Which of the keyed stock-photo services have a key. Never the keys. */
export type ImageSources = Record<KeyedProvider, boolean>;

// Outside a page (tests importing a view) there is no window and no token.
const TOKEN = 'undefined' === typeof window ? '' : ( window as unknown as { __BD_TOKEN__: string } ).__BD_TOKEN__;

async function call<T>( method: string, path: string, body?: unknown ): Promise<T> {
	const res = await fetch( `/api${ path }`, {
		method,
		headers: { 'x-bd-token': TOKEN, 'content-type': 'application/json' },
		body: undefined === body ? undefined : JSON.stringify( body ),
	} );
	const data = await res.json().catch( () => ( {} ) );
	if ( ! res.ok ) {
		throw Object.assign( new Error( data.error ?? `${ res.status }` ), { code: data.code as string | undefined } );
	}
	return data as T;
}

/** What a site has, read before signing in. `saved` is the id it is already saved under. */
export type SiteCheck = { url: string; title: string; connect: boolean; blicks: boolean; saved: string | null };

export const api = {
	planSite: ( siteId: string, brief: string ) => call<{ plan: SitePlan; fonts: string[] }>( 'POST', '/builds/plan', { siteId, brief } ),
	buildSite: ( siteId: string, brief: string, plan: SitePlan, style: number, confirmLive: boolean ) => call<{ build: SiteBuild }>( 'POST', '/builds', { siteId, brief, plan, style, confirmLive } ),
	builds: () => call<{ builds: SiteBuild[] }>( 'GET', '/builds' ),
	build: ( id: string ) => call<{ build: SiteBuild }>( 'GET', `/builds/${ id }` ),
	publishBuild: ( id: string ) => call<{ build: SiteBuild }>( 'POST', `/builds/${ id }/publish` ),
	state: () => call<{ sites: Site[]; sessions: SessionSummary[]; sandbox: SandboxState; images: ImageSources; cli: string }>( 'GET', '/state' ),
	settings: ( fresh = false ) => call<{ settings: AppSettings; providers: ProviderInfo[] }>( 'GET', `/settings${ fresh ? '?look=fresh' : '' }` ),
	saveSettings: ( change: Partial<AppSettings> ) => call<{ settings: AppSettings; providers: ProviderInfo[] }>( 'POST', '/settings', change ),
	setImageKey: ( provider: KeyedProvider, key: string ) => call<{ images: ImageSources }>( 'POST', `/images/${ provider }`, { key } ),
	removeImageKey: ( provider: KeyedProvider ) => call<{ images: ImageSources }>( 'DELETE', `/images/${ provider }` ),
	credits: ( id: string ) => call<{ credits: ImageCredit[] }>( 'GET', `/sessions/${ id }/credits` ),
	approveSite: ( url: string, name: string ) => call<{ state: string; authorizeUrl: string }>( 'POST', '/sites/approve', { url, name } ),
	approveStatus: ( state: string ) => call<{ status: 'waiting' | 'done' | 'error'; siteId?: string; error?: string }>( 'GET', `/sites/approve/${ state }` ),
	checkSite: ( url: string ) => call<SiteCheck>( 'POST', '/sites/check', { url } ),
	addSite: ( input: { name: string; url: string; username: string; password: string } ) => call<{ site: Site; user: string }>( 'POST', '/sites', input ),
	removeSite: ( id: string ) => call( 'DELETE', `/sites/${ id }` ),
	addSandbox: ( name: string ) => call<{ site: Site }>( 'POST', '/sandboxes', { name } ),
	renameSandbox: ( id: string, name: string ) => call<{ site: Site }>( 'POST', `/sandboxes/${ id }/rename`, { name } ),
	removeSandbox: ( id: string ) => call( 'DELETE', `/sandboxes/${ id }` ),
	startSandbox: ( id: string ) => call<{ site: Site }>( 'POST', `/sandboxes/${ id }/start` ),
	pages: ( siteId: string ) => call<{ pages: PageRow[] }>( 'GET', `/sites/${ siteId }/pages` ),
	createSession: ( input: { siteId: string; postId?: number; title?: string; restBase?: string; restId?: string; parentId?: string } ) => call<{ session: Session }>( 'POST', '/sessions', input ),
	editor: ( id: string ) => call<{ url: string }>( 'GET', `/sessions/${ id }/editor` ),
	preview: ( id: string ) => call<PreviewInfo>( 'GET', `/sessions/${ id }/preview` ),
	startSubtask: ( id: string, index: number ) => call<{ session: Session }>( 'POST', `/sessions/${ id }/subtask`, { index } ),
	send: ( id: string, text: string, attachments: { name: string; data: string }[], refs: PageRef[] = [], liveMenus = false ) => call( 'POST', `/sessions/${ id }/message`, { text, attachments, refs, liveMenus } ),
	removeChat: ( id: string ) => call( 'DELETE', `/sessions/${ id }` ),
	quickAsk: ( id: string, text: string, refs: PageRef[] ) => call<{ pass?: boolean; edits?: TextEdit[] }>( 'POST', `/sessions/${ id }/quick-ask`, { text, refs } ),
	quickSave: ( id: string, edits: TextEdit[] ) => call<{ ok: boolean; changed: number }>( 'POST', `/sessions/${ id }/quick-save`, { edits } ),
	stop: ( id: string ) => call( 'POST', `/sessions/${ id }/stop` ),
	variants: ( id: string, text: string, count: number, refs: PageRef[] = [] ) => call( 'POST', `/sessions/${ id }/variants`, { text, count, refs } ),
	variantsNow: ( id: string ) => call<{ variants: VariantSet | null }>( 'GET', `/sessions/${ id }/variants` ),
	keepVariant: ( id: string, n: number ) => call( 'POST', `/sessions/${ id }/variants-keep`, { n } ),
	discardVariants: ( id: string ) => call( 'POST', `/sessions/${ id }/variants-discard` ),
	undo: ( id: string, turn: number ) => call( 'POST', `/sessions/${ id }/undo`, { turn } ),
	sendTo: ( id: string, input: { siteId: string; title: string } ) => call<{ session: Session; blockCount: number; localLinks: string[] }>( 'POST', `/sessions/${ id }/send`, input ),
	publish: ( id: string, force = false ) => call<{ link: string }>( 'POST', `/sessions/${ id }/publish`, force ? { force: true } : undefined ),
	theme: ( siteId: string ) => call<ThemeState>( 'GET', `/sites/${ siteId }/theme` ),
	/** Try a look on (first: none is on yet, so the draft as it is now is kept for Undo), or with no id, undo it. */
	themeLook: ( siteId: string, id: string, first = false ) => call<ThemeState>( 'POST', `/sites/${ siteId }/theme/look`, { id, first } ),
	themePublish: ( siteId: string ) => call<{ done: string[]; error?: string; state: ThemeState }>( 'POST', `/sites/${ siteId }/theme/publish` ),
	themeSync: ( siteId: string ) => call<ThemeState>( 'POST', `/sites/${ siteId }/theme/sync` ),
	themeDiscard: ( siteId: string ) => call<ThemeState>( 'POST', `/sites/${ siteId }/theme/discard` ),
	themePreview: ( siteId: string, chip: string ) => call<{ previewUrl: string }>( 'GET', `/sites/${ siteId }/theme/preview?chip=${ chip }` ),
	/** Live events for one session. Returns the function that closes the stream. */
	listen( id: string, on: ( event: PushEvent ) => void ): () => void {
		const source = new EventSource( `/api/sessions/${ id }/events?token=${ TOKEN }` );
		source.onmessage = ( e ) => on( JSON.parse( e.data ) );
		return () => source.close();
	},
};

export function fileToBase64( file: File ): Promise<{ name: string; data: string }> {
	return new Promise( ( resolve, reject ) => {
		const reader = new FileReader();
		reader.onload = () => resolve( { name: file.name, data: String( reader.result ).split( ',' )[ 1 ] ?? '' } );
		reader.onerror = () => reject( reader.error );
		reader.readAsDataURL( file );
	} );
}
