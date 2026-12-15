import type { LockState, PageRow, PreviewInfo, Site } from '../shared/types';
import { authHeader } from './oauth';
import { usedParts } from './site-build';

/** What the daemon does on a site itself, whichever plugin it is driven through. */
export interface SiteApi {
	check(): Promise<{ user: string; mcp: boolean }>;
	pages(): Promise<PageRow[]>;
	siteWide(): Promise<PageRow[]>;
	adopt( restBase: string, restId: string ): Promise<PageRow>;
	previewSiteWide( restBase: string, restId: string, slug: string ): Promise<PreviewInfo>;
	/**
	 * A private draft page holding a copy of the header, footer or template, for the agent to write
	 * to. Throws `NoDrafts` when the site cannot keep one.
	 */
	draftPart( restBase: string, restId: string, title: string ): Promise<number>;
	/** The header, footer or template's saved content, as WordPress stores it. */
	partContent( restBase: string, restId: string ): Promise<string>;
	/** A real page of the site, signed to show the draft in place of the original. */
	previewPart( restBase: string, restId: string, slug: string, draftId: number ): Promise<PreviewInfo>;
	/** A page's preview link, signed to show these drafts of headers, footers or templates in it too. */
	withParts( previewUrl: string, draftIds: number[] ): Promise<string>;
	/** Writes the draft's content into the original. Returns where it can be seen. */
	publishPart( restBase: string, restId: string, slug: string, draftId: number ): Promise<string>;
	createDraft( title: string ): Promise<PageRow>;
	copyDraft( restBase: string, postId: number, title: string ): Promise<number>;
	trash( restBase: string, postId: number ): Promise<void>;
	restore( restBase: string, postId: number | string, revisionId: number ): Promise<void>;
	publish( restBase: string, postId: number ): Promise<string>;
	editorLink( postId: number ): Promise<string | null>;
	loginUrl( to: string ): Promise<string | null>;
	preview( postId: number ): Promise<PreviewInfo>;
	/**
	 * Mark the post as being worked on (`take`, which also refreshes), lift the mark, or only read
	 * it. Null when the site has nothing to lock with.
	 */
	lock( postId: number, action: 'take' | 'release' | 'status' ): Promise<LockState | null>;
	/** Put a picture in the media library. `sourceUrl` is where it came from, for a site that fetches it itself. */
	uploadImage( input: { bytes: Buffer; mime: string; filename: string; alt: string; title: string; caption: string; sourceUrl: string } ): Promise<{ id: number; url: string }>;

	// Building a whole site.
	/** Why this site cannot build a whole site, in words the author can act on; null when it can. */
	buildCheck(): Promise<string | null>;
	/** The fonts Blicks' design system can use here, by slug. */
	designFonts(): Promise<string[]>;
	/** Saves colours and type-role fonts in Blicks' design system. */
	setDesign( payload: DesignChange ): Promise<void>;
	/** The header and footer slugs the page templates show. */
	partsInUse(): Promise<string[]>;
	setSlug( postId: number, slug: string ): Promise<void>;
	/** The site name, tagline and front page (a published page). */
	setIdentity( change: { title?: string; tagline?: string; frontPageId?: number } ): Promise<void>;
}

/** What a whole-site build writes to Blicks' design system. */
export type DesignChange = { tokens: { color: Record<string, string> }; typeRoles: Record<string, { fontFamily: string }> };

/** The site has nothing to keep a draft of a header, footer or template with: work on it live. */
export class NoDrafts extends Error {}

/** REST calls the daemon makes itself on a Blicks site — everything that is not the agent's job. */
export class Wp implements SiteApi {
	private auth: string;

	constructor( private site: Pick<Site, 'url' | 'username'>, password: string ) {
		this.auth = authHeader( site.username, password );
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	private async req( path: string, init: RequestInit = {} ): Promise<any> {
		let res: Response;
		try {
			res = await fetch( `${ this.site.url }/wp-json${ path }`, {
				...init,
				headers: { authorization: this.auth, 'content-type': 'application/json', ...( init.headers ?? {} ) },
			} );
		} catch ( e ) {
			const cause = ( e as { cause?: { code?: string; message?: string } } ).cause;
			throw new Error( `Could not reach ${ this.site.url }: ${ cause?.code ?? cause?.message ?? ( e as Error ).message }` );
		}
		const body = await res.json().catch( () => null );
		if ( ! res.ok ) {
			const error = new Error( body?.message ?? `${ res.status } ${ res.statusText }` ) as Error & { status: number; code?: string };
			error.status = res.status;
			error.code = body?.code;
			throw error;
		}
		return body;
	}

	/** Who the application password signs in as, and whether the site has a Blicks MCP server. */
	async check(): Promise<{ user: string; mcp: boolean }> {
		const me = await this.req( '/wp/v2/users/me?context=edit&_fields=name' );
		const index = await this.req( '/?_fields=routes' );
		return { user: me.name, mcp: Object.keys( index.routes ?? {} ).some( ( r ) => '/blicks/mcp' === r ) };
	}

	async pages(): Promise<PageRow[]> {
		const rows = await this.req( '/wp/v2/pages?context=edit&per_page=50&orderby=modified&status=publish,draft,pending,private,future&_fields=id,title,status' );
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return rows.map( ( r: any ) => ( { id: r.id, title: r.title?.raw || '(no title)', status: r.status, restBase: 'pages' } ) );
	}

	/**
	 * The theme's headers, footers and templates. Empty for an account that may not edit the theme,
	 * and on a classic theme, which has none.
	 */
	async siteWide(): Promise<PageRow[]> {
		const list = async ( restBase: string ): Promise<PageRow[]> => {
			try {
				const rows = await this.req( `/wp/v2/${ restBase }?context=edit&_fields=id,slug,title,area,source,wp_id` );
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				return rows.map( ( r: any ) => ( {
					id: Number( r.wp_id ) || 0,
					title: r.title?.raw || r.title?.rendered || r.slug,
					status: 'custom' === r.source ? 'edited' : 'from the theme',
					restBase, restId: String( r.id ), slug: String( r.slug ), area: r.area,
				} ) );
			} catch {
				return [];
			}
		};
		return ( await Promise.all( [ list( 'template-parts' ), list( 'templates' ) ] ) ).flat();
	}

	/**
	 * The post behind a header, footer or template. One that still comes from a theme file has no
	 * post to write to, so it is saved once as it stands: what the Site Editor does on its first
	 * save, and what its "Reset" undoes.
	 */
	async adopt( restBase: string, restId: string ): Promise<PageRow> {
		const path = `/wp/v2/${ restBase }/${ restId }`;
		let row = await this.req( `${ path }?context=edit` );
		if ( 'custom' !== row.source || ! row.wp_id ) {
			row = await this.req( path, { method: 'POST', body: JSON.stringify( { content: row.content?.raw ?? '' } ) } );
		}
		if ( ! row.wp_id ) {
			throw new Error( 'The site did not save a copy of that to edit.' );
		}
		return { id: Number( row.wp_id ), title: row.title?.raw || row.title?.rendered || row.slug, status: 'edited', restBase, restId, slug: String( row.slug ) };
	}

	/** A public address where a header, footer or template can be seen: it has no page of its own. */
	async showing( restBase: string, slug: string ): Promise<string> {
		const first = async ( type: string ): Promise<string | null> => ( await this.req( `/wp/v2/${ type }?per_page=1&status=publish&_fields=link` ).catch( () => [] ) )[ 0 ]?.link ?? null;
		let link: string | null = null;
		if ( 'templates' === restBase ) {
			if ( /^page(-|$)/.test( slug ) ) {
				link = await first( 'pages' );
			} else if ( /^single(-|$)/.test( slug ) ) {
				link = await first( 'posts' );
			} else if ( '404' === slug ) {
				link = `${ this.site.url }/?p=2147483000`;
			}
		}
		const url = new URL( link ? this.onOwnOrigin( link ) : `${ this.site.url }/` );
		// A page cache would go on showing the header as it was.
		url.searchParams.set( 'bd', String( Date.now() ) );
		return url.toString();
	}

	/** What the app shows for a header, footer or template: a live page, and the Site Editor. */
	async previewSiteWide( restBase: string, restId: string, slug: string ): Promise<PreviewInfo> {
		const previewUrl = await this.showing( restBase, slug );
		return { previewUrl, editUrl: `${ this.site.url }/wp-admin/${ Wp.siteEditor( restBase, restId ) }`, draftUrl: previewUrl };
	}

	async draftPart( restBase: string, restId: string, title: string ): Promise<number> {
		try {
			const made = await this.req( '/blicks-design/v1/part-draft', { method: 'POST', body: JSON.stringify( { restBase, id: restId, title } ) } );
			return Number( made.id );
		} catch ( e ) {
			// The sandbox helper in `wp/sandbox/` predates drafts, or is not there.
			if ( 'rest_no_route' === ( e as { code?: string } ).code ) {
				throw new NoDrafts( 'This site cannot keep drafts of headers, footers and templates. Connect it through Blicks Connect.' );
			}
			throw e;
		}
	}

	async partContent( restBase: string, restId: string ): Promise<string> {
		return String( ( await this.req( `/wp/v2/${ restBase }/${ restId }?context=edit&_fields=content` ) ).content?.raw ?? '' );
	}

	async previewPart( restBase: string, restId: string, slug: string, draftId: number ): Promise<PreviewInfo> {
		const to = await this.showing( restBase, slug );
		const signed = await this.req( `/blicks-design/v1/part-preview/${ draftId }?to=${ encodeURIComponent( to ) }` );
		const previewUrl = this.onOwnOrigin( String( signed.url ) );
		return { previewUrl, editUrl: `${ this.site.url }/wp-admin/post.php?post=${ draftId }&action=edit`, draftUrl: previewUrl };
	}

	async withParts( previewUrl: string, draftIds: number[] ): Promise<string> {
		const tokens = await Promise.all( draftIds.map( async ( id ) => {
			const signed = await this.req( `/blicks-design/v1/part-preview/${ id }?to=${ encodeURIComponent( `${ this.site.url }/` ) }` );
			return new URL( String( signed.url ) ).searchParams.get( 'blicks_design_part' ) ?? '';
		} ) );
		const url = new URL( previewUrl );
		url.searchParams.set( 'blicks_design_part', tokens.filter( Boolean ).join( ',' ) );
		return url.toString();
	}

	async publishPart( restBase: string, restId: string, slug: string, draftId: number ): Promise<string> {
		const draft = await this.req( `/wp/v2/pages/${ draftId }?context=edit&_fields=content` );
		await this.req( `/wp/v2/${ restBase }/${ restId }`, { method: 'POST', body: JSON.stringify( { content: draft.content.raw } ) } );
		return this.showing( restBase, slug );
	}

	static siteEditor( restBase: string, restId: string ): string {
		return `site-editor.php?postType=${ 'templates' === restBase ? 'wp_template' : 'wp_template_part' }&postId=${ encodeURIComponent( restId ) }&canvas=edit`;
	}

	async createDraft( title: string ): Promise<PageRow> {
		const r = await this.req( '/wp/v2/pages', { method: 'POST', body: JSON.stringify( { title, status: 'draft', content: '' } ) } );
		return { id: r.id, title, status: 'draft', restBase: 'pages' };
	}

	/** A private draft holding the same content as a page: somewhere to try a variant without touching it. */
	async copyDraft( restBase: string, postId: number, title: string ): Promise<number> {
		const from = await this.req( `/wp/v2/${ restBase }/${ postId }?context=edit&_fields=content` );
		const made = await this.req( `/wp/v2/${ restBase }`, { method: 'POST', body: JSON.stringify( { title, status: 'draft', content: from.content.raw } ) } );
		return made.id;
	}

	/** To the site's trash, not deleted: WordPress empties it by itself, and it can be fished out until then. */
	async trash( restBase: string, postId: number ): Promise<void> {
		await this.req( `/wp/v2/${ restBase }/${ postId }`, { method: 'DELETE' } );
	}

	/** Puts back the content a revision holds. That content was on the page before, so it is not re-validated. */
	async restore( restBase: string, postId: number | string, revisionId: number ): Promise<void> {
		const rev = await this.req( `/wp/v2/${ restBase }/${ postId }/revisions/${ revisionId }?context=edit&_fields=content` );
		await this.req( `/wp/v2/${ restBase }/${ postId }`, { method: 'POST', body: JSON.stringify( { content: rev.content.raw } ) } );
	}

	/** The bytes go up as they are; the words about the picture follow in a second call. */
	async uploadImage( input: { bytes: Buffer; mime: string; filename: string; alt: string; title: string; caption: string } ): Promise<{ id: number; url: string }> {
		const made = await this.req( '/wp/v2/media', {
			method: 'POST',
			body: new Uint8Array( input.bytes ),
			headers: { 'content-type': input.mime, 'content-disposition': `attachment; filename="${ input.filename.replace( /[^\w.-]/g, '-' ) }"` },
		} );
		const id = Number( made?.id ) || 0;
		if ( ! id || ! made?.source_url ) {
			throw new Error( 'The site took the picture but did not say where it put it.' );
		}
		await this.req( `/wp/v2/media/${ id }`, { method: 'POST', body: JSON.stringify( { alt_text: input.alt, title: input.title, caption: input.caption } ) } ).catch( () => null );
		return { id, url: String( made.source_url ) };
	}

	async buildCheck(): Promise<string | null> {
		try {
			return ( await this.designFonts() ).length ? null : 'Blicks on this site has no fonts to choose from.';
		} catch {
			return 'Building a whole site needs Blicks active and an administrator account. Sign in again with one.';
		}
	}

	/** The header and footer slugs the page templates show: `front-page`, then `page`, `singular`, `index`. */
	async partsInUse(): Promise<string[]> {
		const rows = await this.req( '/wp/v2/templates?context=edit&_fields=slug,content' );
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return usedParts( rows.map( ( r: any ) => ( { slug: String( r.slug ), content: String( r.content?.raw ?? '' ) } ) ) );
	}

	async designFonts(): Promise<string[]> {
		const ds = await this.req( '/blicks/v1/design-system' );
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		return Array.isArray( ds?.fontLibrary ) ? ds.fontLibrary.map( ( f: any ) => String( f.slug ) ).filter( Boolean ) : [];
	}

	async setDesign( payload: DesignChange ): Promise<void> {
		await this.req( '/blicks/v1/design-system', { method: 'PATCH', body: JSON.stringify( payload ) } );
	}

	async setSlug( postId: number, slug: string ): Promise<void> {
		await this.req( `/wp/v2/pages/${ postId }`, { method: 'POST', body: JSON.stringify( { slug } ) } );
	}

	async setIdentity( change: { title?: string; tagline?: string; frontPageId?: number } ): Promise<void> {
		const fields: Record<string, unknown> = {};
		if ( undefined !== change.title ) {
			fields.title = change.title;
		}
		if ( undefined !== change.tagline ) {
			fields.description = change.tagline;
		}
		if ( change.frontPageId ) {
			Object.assign( fields, { show_on_front: 'page', page_on_front: change.frontPageId } );
		}
		await this.req( '/wp/v2/settings', { method: 'POST', body: JSON.stringify( fields ) } );
	}

	async publish( restBase: string, postId: number ): Promise<string> {
		const r = await this.req( `/wp/v2/${ restBase }/${ postId }`, { method: 'POST', body: JSON.stringify( { status: 'publish' } ) } );
		return r.link;
	}

	/**
	 * A one-use link that opens this post's edit screen signed in — for the app's own headless
	 * browser, never the author's. Blicks gives them while MCP access is on; null when it does not.
	 */
	async editorLink( postId: number ): Promise<string | null> {
		try {
			const given = ( await this.req( `/blicks/v1/editor-link/${ postId }` ) ).url ?? null;
			return given ? this.onOwnOrigin( given ) : null;
		} catch ( e ) {
			if ( 'rest_no_route' !== ( e as { code?: string } ).code ) {
				throw e;
			}
		}
		// The sandbox, on a Blicks that predates the route.
		return this.loginUrl( `post.php?post=${ postId }&action=edit` );
	}

	/**
	 * WordPress builds links from its own home URL. When the site was added under another origin
	 * (a non-default port), keep the path and token but go through that origin.
	 */
	private onOwnOrigin( given: string ): string {
		const link = new URL( given );
		const own = new URL( this.site.url );
		link.protocol = own.protocol;
		link.host = own.host;
		return link.toString();
	}

	/** A one-minute sign-in link into the sandbox's admin, or null on a site without one. */
	async loginUrl( to: string ): Promise<string | null> {
		try {
			return ( await this.req( `/blicks-design/v1/login?to=${ encodeURIComponent( to ) }` ) ).url ?? null;
		} catch ( e ) {
			if ( 404 === ( e as { status?: number } ).status ) {
				return null;
			}
			throw e;
		}
	}

	/** Through the sandbox's lock helper in `wp/sandbox/`. */
	async lock( postId: number, action: 'take' | 'release' | 'status' ): Promise<LockState | null> {
		try {
			return await this.req( `/blicks-design/v1/lock/${ postId }`, 'take' === action
				? { method: 'POST', body: JSON.stringify( { by: 'Blicks Design' } ) }
				: { method: 'release' === action ? 'DELETE' : 'GET' } );
		} catch ( e ) {
			if ( 404 === ( e as { status?: number } ).status ) {
				return null;
			}
			throw e;
		}
	}

	private async previewLink( postId: number ): Promise<string | null> {
		try {
			return ( await this.req( `/blicks/v1/preview-link/${ postId }` ) ).url ?? null;
		} catch ( e ) {
			// No such route: an older Blicks. Anything else is a real answer about this post.
			if ( 'rest_no_route' !== ( e as { code?: string } ).code ) {
				throw e;
			}
		}
		return ( await this.req( `/blicks-design/v1/preview/${ postId }` ) ).url ?? null;
	}

	/**
	 * A signed draft URL, or null when the site cannot give one. Blicks itself gives them; the
	 * sandbox's helper in `wp/sandbox/` does the same there.
	 */
	async preview( postId: number ): Promise<PreviewInfo> {
		let previewUrl: string | null = null;
		try {
			const given = await this.previewLink( postId );
			previewUrl = given ? this.onOwnOrigin( given ) : null;
		} catch ( e ) {
			if ( 404 !== ( e as { status?: number } ).status ) {
				throw e;
			}
		}
		return {
			previewUrl,
			editUrl: `${ this.site.url }/wp-admin/post.php?post=${ postId }&action=edit`,
			draftUrl: `${ this.site.url }/?page_id=${ postId }&preview=true`,
		};
	}
}
