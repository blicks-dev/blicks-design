import type { LockState, PageRow, PreviewInfo, Site } from '../shared/types';
import { Mcp } from './catalog';
import { authHeader } from './oauth';
import { NoDrafts, Wp, type DesignChange, type SiteApi } from './wp';
import { connectBuildCheck, PAGE_TEMPLATES, usedParts } from './site-build';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** Blicks Connect's private post type for page variants. */
export const VARIANT_TYPE = 'blicks_cn_variant';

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
		this.mcp = new Mcp( connectEndpoint( site.url ), authHeader( site.username, password ) );
	}

	private async call( name: string, args: Json = {} ): Promise<Json> {
		this.opened ??= this.mcp.open().catch( ( e ) => {
			this.opened = null;
			throw new Error( `Could not reach Blicks Connect on ${ this.site.url }: ${ ( e as Error ).message }` );
		} );
		await this.opened;
		return this.mcp.call( `blicks-connect-${ name }`, args );
	}

	/** Any Blicks Connect ability by its short name (`design-system-get`), for the theme studio. */
	ability( name: string, args: Json = {} ): Promise<Json> {
		return this.call( name, args );
	}

	/** The abilities this connection is offered, by short name: tells which Connect version the site runs. */
	async abilities(): Promise<string[]> {
		this.opened ??= this.mcp.open();
		await this.opened;
		return ( await this.mcp.tools() ).map( ( t ) => t.replace( /^blicks-connect-/, '' ) );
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

	/**
	 * A draft of a header, footer or template is a Blicks Connect variant of the part's post. A site
	 * whose Connect has no variants, or no variants of theme parts, cannot keep one.
	 */
	async draftPart( restBase: string, restId: string ): Promise<number> {
		if ( ! await this.hasVariants() ) {
			throw new NoDrafts( 'This site\'s Blicks Connect has no variants.' );
		}
		const part = await this.call( 'design-get-part', { id: restId, kind: 'templates' === restBase ? 'template' : 'template-part' } );
		if ( ! part.postId ) {
			throw new Error( 'The site did not save a copy of that to edit.' );
		}
		try {
			return Number( ( await this.call( 'variant-create', { pageId: Number( part.postId ) } ) ).id );
		} catch ( e ) {
			throw new NoDrafts( `This site's Blicks Connect cannot keep a draft of it: ${ ( e as Error ).message }` );
		}
	}

	async partContent( restBase: string, restId: string ): Promise<string> {
		return String( ( await this.call( 'design-get-part', { id: restId, kind: 'templates' === restBase ? 'template' : 'template-part' } ) ).content ?? '' );
	}

	async previewPart( restBase: string, restId: string, slug: string, draftId: number ): Promise<PreviewInfo> {
		const previewUrl = this.onOwnOrigin( String( ( await this.call( 'preview-link', { id: draftId } ) ).url ) );
		return { previewUrl, editUrl: `${ this.site.url }/wp-admin/post.php?post=${ draftId }&action=edit`, draftUrl: previewUrl };
	}

	/** Each draft rides along as "variant:part:token" in one argument Blicks Connect reads on the page's preview. */
	async withParts( previewUrl: string, draftIds: number[] ): Promise<string> {
		const pairs = await Promise.all( draftIds.map( async ( id ) => {
			const link = new URL( String( ( await this.call( 'preview-link', { id } ) ).url ) );
			const [ token, variant, part ] = [ 'blicks_connect_preview', 'blicks_connect_variant', 'blicks_connect_part' ].map( ( k ) => link.searchParams.get( k ) ?? '' );
			return token && variant && part ? `${ variant }:${ part }:${ token }` : '';
		} ) );
		const url = new URL( previewUrl );
		url.searchParams.set( 'blicks_connect_with', pairs.filter( Boolean ).join( ',' ) );
		return url.toString();
	}

	/** Through design-update-part: putting a theme part live needs the connection's design write access. */
	async publishPart( restBase: string, restId: string, slug: string, draftId: number ): Promise<string> {
		const draft = await this.call( 'content-get', { id: draftId } );
		await this.call( 'design-update-part', { id: restId, kind: 'templates' === restBase ? 'template' : 'template-part', content: String( draft.content ?? '' ) } );
		return ( await this.previewSiteWide( restBase, restId, slug ) ).previewUrl ?? this.site.url;
	}

	async createDraft( title: string ): Promise<PageRow> {
		const made = await this.call( 'content-create-draft', { postType: 'page', title } );
		return { id: made.id, title, status: 'draft', restBase: 'pages' };
	}

	/**
	 * Does this site's Blicks Connect offer variants (0.2.0 and later)? Asked once. Without them,
	 * a variant is an ordinary draft copy, which shows in Pages and stays behind.
	 */
	private variants: Promise<boolean> | null = null;

	private hasVariants(): Promise<boolean> {
		this.variants ??= ( this.opened ?? Promise.resolve() )
			.then( () => this.call( 'get-site-info' ) )
			.then( () => this.mcp.tools() )
			.then( ( names ) => names.includes( 'blicks-connect-variant-create' ) )
			.catch( () => {
				this.variants = null;
				return false;
			} );
		return this.variants;
	}

	/** A private copy of the page to build one variant on. */
	async copyDraft( restBase: string, postId: number, title: string ): Promise<number> {
		if ( await this.hasVariants() ) {
			const made = await this.call( 'variant-create', { pageId: postId } );
			return Number( made.id );
		}
		const from = await this.call( 'content-get', { id: postId } );
		const made = await this.call( 'content-create-draft', { postType: 'pages' === restBase ? 'page' : from.type, title, content: from.content ?? '' } );
		return made.id;
	}

	/**
	 * Removes a variant. Only variants: Blicks Connect never deletes a page or post for the app,
	 * so on a site without variants the old draft copy is left behind.
	 */
	async trash( restBase: string, postId: number ): Promise<void> {
		if ( ! ( await this.hasVariants() ) ) {
			throw new Error( 'This site\'s Blicks Connect is older than 0.2.0, so the copy is left as a draft. Update the plugin to keep variants out of Pages.' );
		}
		await this.call( 'variant-discard', { id: postId } );
	}

	/**
	 * Puts a variant on its page. With variants: `variant-keep`, which saves a revision of the page
	 * first and removes the page's other variants. Without: the copy's markup, written whole with
	 * `content-update`, which also saves a revision first.
	 */
	async applyCopy( fromPostId: number, toPostId: number ): Promise<{ revisionId: number; blockCount: number }> {
		const from = await this.call( 'content-get', { id: fromPostId } );
		// A copy made before the site had variants is an ordinary draft: copy its markup instead.
		if ( VARIANT_TYPE === from.type ) {
			if ( Number( from.parentId ) !== toPostId ) {
				throw new Error( 'That variant belongs to another page.' );
			}
			const kept = await this.call( 'variant-keep', { id: fromPostId } );
			return { revisionId: Number( kept.revisionId ) || 0, blockCount: Number( kept.blocks ) || 0 };
		}
		const content = String( from.content ?? '' );
		if ( '' === content.trim() ) {
			throw new Error( 'That variant is empty.' );
		}
		const written = await this.call( 'content-update', { id: toPostId, content } );
		return { revisionId: Number( written.revisionId ) || 0, blockCount: Number( written.blocks ) || 0 };
	}

	async restore( restBase: string, postId: number | string, revisionId: number ): Promise<void> {
		if ( 'pages' !== restBase && 'posts' !== restBase ) {
			throw new Error( 'Undo for headers, footers and templates is not available through Blicks Connect yet. The Site Editor keeps their revisions.' );
		}
		await this.call( 'content-restore-revision', { id: Number( postId ), revisionId } );
	}

	async buildCheck(): Promise<string | null> {
		const [ tools, areas ] = await Promise.all( [ ( this.opened ?? Promise.resolve() ).then( () => this.call( 'get-site-info' ) ).then( () => this.mcp.tools() ), this.areas() ] );
		const refused = connectBuildCheck( tools, areas );
		if ( refused ) {
			return refused;
		}
		try {
			return ( await this.designFonts() ).length ? null : 'Blicks on this site has no fonts to choose from.';
		} catch ( e ) {
			return ( e as Error ).message;
		}
	}

	async designFonts(): Promise<string[]> {
		const got = await this.call( 'site-styles-get' );
		return Array.isArray( got.fonts ) ? got.fonts.map( String ) : [];
	}

	async setDesign( payload: DesignChange ): Promise<void> {
		await this.call( 'site-styles-set', { colors: payload.tokens.color, typeRoles: payload.typeRoles } );
	}

	async partsInUse(): Promise<string[]> {
		const list = await this.call( 'design-list-parts', { kind: 'template' } );
		const wanted = ( list.items ?? [] ).filter( ( r: Json ) => PAGE_TEMPLATES.includes( String( r.slug ) ) );
		const templates = await Promise.all( wanted.map( async ( r: Json ) => ( {
			slug: String( r.slug ),
			content: String( ( await this.call( 'design-get-part', { id: String( r.id ), kind: 'template' } ) ).content ?? '' ),
		} ) ) );
		return usedParts( templates );
	}

	async setSlug( postId: number, slug: string ): Promise<void> {
		await this.call( 'content-update', { id: postId, slug } );
	}

	async setIdentity( change: { title?: string; tagline?: string; frontPageId?: number } ): Promise<void> {
		await this.call( 'site-identity-set', change );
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

	/** Blicks Connect fetches the picture itself, from its public address. Needs media at upload. */
	async uploadImage( input: { alt: string; title: string; sourceUrl: string } ): Promise<{ id: number; url: string }> {
		const made = await this.call( 'media-upload-from-url', { url: input.sourceUrl, alt: input.alt, title: input.title } );
		const id = Number( made.id ) || 0;
		if ( ! id || ! made.url ) {
			throw new Error( 'The site took the picture but did not say where it put it.' );
		}
		return { id, url: String( made.url ) };
	}

	/** Through `content-lock`. Null on a Connect that predates it, or for posts outside its reach. */
	async lock( postId: number, action: 'take' | 'release' | 'status' ): Promise<LockState | null> {
		try {
			return await this.call( 'content-lock', { id: postId, action } );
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
