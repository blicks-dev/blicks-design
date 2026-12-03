import type { PageRow, PreviewInfo, Site } from '../shared/types';
import { basicAuth } from './sites';

/** REST calls the daemon makes itself — everything that is not the agent's job. */
export class Wp {
	private auth: string;

	constructor( private site: Pick<Site, 'url' | 'username'>, password: string ) {
		this.auth = basicAuth( site.username, password );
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
	async restore( restBase: string, postId: number, revisionId: number ): Promise<void> {
		const rev = await this.req( `/wp/v2/${ restBase }/${ postId }/revisions/${ revisionId }?context=edit&_fields=content` );
		await this.req( `/wp/v2/${ restBase }/${ postId }`, { method: 'POST', body: JSON.stringify( { content: rev.content.raw } ) } );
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
	 * helper file in `wp/mu-plugins/` does the same for a site whose Blicks predates that.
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
