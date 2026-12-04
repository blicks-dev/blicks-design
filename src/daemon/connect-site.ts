import type { PageRow, PreviewInfo, Site } from '../shared/types';
import { Mcp } from './catalog';
import { basicAuth } from './sites';
import { Wp, type SiteApi } from './wp';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** The MCP endpoint Blicks Connect serves. */
export const connectEndpoint = ( url: string ): string => `${ url }/wp-json/blicks-connect/mcp`;

/**
 * The daemon's own calls on a site driven through Blicks Connect.
 *
 * A Connect connection signs in on its MCP endpoint and nowhere else, so everything the app does
 * itself — listing pages, making drafts, previews, undo, publishing — goes through the
 * connection's abilities, within the access areas the site owner gave it. What the connection may
 * not do, the app cannot do either; each method says so in words the author can act on.
 */
export class ConnectSite implements SiteApi {
	private mcp: Mcp;
	private opened: Promise<void> | null = null;

	constructor( private site: Pick<Site, 'url' | 'username'>, password: string ) {
		this.mcp = new Mcp( connectEndpoint( site.url ), basicAuth( site.username, password ) );
	}

	private async call( name: string, args: Json = {} ): Promise<Json> {
		this.opened ??= this.mcp.open().catch( ( e ) => {
			this.opened = null;
			throw new Error( `Could not reach Blicks Connect on ${ this.site.url }: ${ ( e as Error ).message }` );
		} );
		await this.opened;
		return this.mcp.call( `blicks-connect-${ name }`, args );
	}

	async check(): Promise<{ user: string; mcp: boolean }> {
		const info = await this.call( 'get-site-info' );
		return { user: String( info.connection?.account || info.connection?.name || this.site.username ), mcp: true };
	}

	/** What the connection may do, area by area: `{ content: 'drafts', design: 'off', … }`. */
	async areas(): Promise<Record<string, string>> {
		const info = await this.call( 'get-site-info' );
		return Object.fromEntries( Object.entries( info.connection?.areas ?? {} ).map( ( [ k, v ] ) => [ k, String( ( v as Json ).level ) ] ) );
	}

	async pages(): Promise<PageRow[]> {
		try {
			const list = await this.call( 'content-list', { postType: 'page', perPage: 50 } );
			return ( list.items ?? [] ).map( ( r: Json ) => ( { id: r.id, title: r.title || '(no title)', status: r.status, restBase: 'pages' } ) );
		} catch {
			// Pages are outside this connection's content area.
			return [];
		}
	}

	async siteWide(): Promise<PageRow[]> {
		try {
			const list = await this.call( 'design-list-parts' );
			return ( list.items ?? [] ).map( ( r: Json ) => ( {
				id: Number( r.postId ) || 0,
				title: r.title || r.slug,
				status: r.changed ? 'edited' : 'from the theme',
				restBase: 'template' === r.kind ? 'templates' : 'template-parts',
				restId: String( r.id ), slug: String( r.slug ), area: r.area ?? undefined,
			} ) );
		} catch {
			// No design access, or a classic theme.
			return [];
		}
	}

	async adopt( restBase: string, restId: string ): Promise<PageRow> {
		const kind = 'templates' === restBase ? 'template' : 'template-part';
		let part = await this.call( 'design-get-part', { id: restId, kind } );
		if ( ! part.changed || ! part.postId ) {
			const saved = await this.call( 'design-update-part', { id: restId, kind, content: part.content ?? '' } );
			part = { ...part, postId: saved.postId };
		}
		if ( ! part.postId ) {
			throw new Error( 'The site did not save a copy of that to edit.' );
		}
		return { id: Number( part.postId ), title: part.title || part.slug, status: 'edited', restBase, restId, slug: String( part.slug ?? '' ) };
	}

	async previewSiteWide( restBase: string, restId: string, slug: string ): Promise<PreviewInfo> {
		let link: string | null = null;
		if ( 'templates' === restBase && /^page(-|$)/.test( slug ) ) {
			link = ( await this.call( 'content-list', { postType: 'page', status: 'publish', perPage: 1 } ).catch( () => null ) )?.items?.[ 0 ]?.link ?? null;
		}
		const url = new URL( link ? this.onOwnOrigin( link ) : `${ this.site.url }/` );
		url.searchParams.set( 'bd', String( Date.now() ) );
		return { previewUrl: url.toString(), editUrl: `${ this.site.url }/wp-admin/${ Wp.siteEditor( restBase, restId ) }`, draftUrl: url.toString() };
	}

	async createDraft( title: string ): Promise<PageRow> {
		const made = await this.call( 'content-create-draft', { postType: 'page', title } );
		return { id: made.id, title, status: 'draft', restBase: 'pages' };
	}

	async copyDraft( restBase: string, postId: number, title: string ): Promise<number> {
		const from = await this.call( 'content-get', { id: postId } );
		const made = await this.call( 'content-create-draft', { postType: 'pages' === restBase ? 'page' : from.type, title, content: from.content ?? '' } );
		return made.id;
	}

	/**
	 * Puts a variant's copy on the page: its saved block markup, written whole. `content-update`
	 * checks the markup and saves a revision of the page first, so the turn can be undone.
	 */
	async applyCopy( fromPostId: number, toPostId: number ): Promise<{ revisionId: number; blockCount: number }> {
		const from = await this.call( 'content-get', { id: fromPostId } );
		const content = String( from.content ?? '' );
		if ( '' === content.trim() ) {
			throw new Error( 'That variant is empty.' );
		}
		const written = await this.call( 'content-update', { id: toPostId, content } );
		return { revisionId: Number( written.revisionId ) || 0, blockCount: Number( written.blocks ) || 0 };
	}

	/** Blicks Connect offers no trash: a variant's copy stays behind as a draft. */
	async trash(): Promise<void> {
		throw new Error( 'Blicks Connect cannot move posts to the trash; the copy is left as a draft.' );
	}

	async restore( restBase: string, postId: number | string, revisionId: number ): Promise<void> {
		if ( 'pages' !== restBase && 'posts' !== restBase ) {
			throw new Error( 'Undo for headers, footers and templates is not available through Blicks Connect yet. The Site Editor keeps their revisions.' );
		}
		await this.call( 'content-restore-revision', { id: Number( postId ), revisionId } );
	}

	async publish( restBase: string, postId: number ): Promise<string> {
		const done = await this.call( 'content-set-status', { id: postId, status: 'publish' } );
		return String( done.link ?? '' );
	}

	/** Editor links are off unless the site owner turned them on; then the editor check is skipped. */
	async editorLink( postId: number ): Promise<string | null> {
		try {
			const given = await this.call( 'preview-editor-link', { id: postId } );
			return given.url ? this.onOwnOrigin( given.url ) : null;
		} catch {
			return null;
		}
	}

	async loginUrl(): Promise<string | null> {
		return null;
	}

	async preview( postId: number ): Promise<PreviewInfo> {
		let previewUrl: string | null = null;
		try {
			const given = await this.call( 'preview-link', { id: postId } );
			previewUrl = given.url ? this.onOwnOrigin( given.url ) : null;
		} catch {
			previewUrl = null;
		}
		return {
			previewUrl,
			editUrl: `${ this.site.url }/wp-admin/post.php?post=${ postId }&action=edit`,
			draftUrl: `${ this.site.url }/?page_id=${ postId }&preview=true`,
		};
	}

	private onOwnOrigin( given: string ): string {
		const link = new URL( given );
		const own = new URL( this.site.url );
		link.protocol = own.protocol;
		link.host = own.host;
		return link.toString();
	}
}
