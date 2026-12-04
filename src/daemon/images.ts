import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { ImageCredit, ImageProvider } from '../shared/types';
import { readJson, writeJson } from './sessions';

/**
 * Stock photos for a build: search Pexels and Pixabay, copy a chosen photo into the site's own
 * media library, and keep a record of whose it is.
 *
 * A photo is never linked from the stock site. It is downloaded once and uploaded to the site,
 * which is what both services ask for and what keeps a page working if a photo is later removed.
 */

export type Orientation = 'landscape' | 'portrait' | 'square';

/** One search result, the same shape whichever service it came from. */
export type Photo = {
	/** `pexels:123` or `pixabay:456`. */
	id: string;
	provider: ImageProvider;
	width: number;
	height: number;
	/** What the service says is in it. Not always good; the thumbnail is the truth. */
	about: string;
	photographer: string;
	photographerUrl: string;
	/** The photo's own page on the service. */
	pageUrl: string;
	thumb: string;
	full: string;
};

export const PROVIDERS: Record<ImageProvider, { name: string; license: string; licenseUrl: string; keyUrl: string }> = {
	pexels: { name: 'Pexels', license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/', keyUrl: 'https://www.pexels.com/api/' },
	pixabay: { name: 'Pixabay', license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license-summary/', keyUrl: 'https://pixabay.com/api/docs/' },
};

const SERVICE = 'Blicks Design';
const account = ( provider: ImageProvider ) => `images:${ provider }`;

/** The two API keys. In the macOS Keychain, like site passwords; read once, then remembered. */
export class ImageKeys {
	private known = new Map<ImageProvider, string | null>();

	get( provider: ImageProvider ): string | null {
		if ( ! this.known.has( provider ) ) {
			let key: string | null = null;
			try {
				key = execFileSync( 'security', [ 'find-generic-password', '-s', SERVICE, '-a', account( provider ), '-w' ], { encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] } ).replace( /\n$/, '' ) || null;
			} catch {
				key = null;
			}
			this.known.set( provider, key );
		}
		return this.known.get( provider ) ?? null;
	}

	set( provider: ImageProvider, key: string ): void {
		execFileSync( 'security', [ 'add-generic-password', '-U', '-s', SERVICE, '-a', account( provider ), '-w', key ] );
		this.known.set( provider, key );
	}

	remove( provider: ImageProvider ): void {
		try {
			execFileSync( 'security', [ 'delete-generic-password', '-s', SERVICE, '-a', account( provider ) ], { stdio: 'ignore' } );
		} catch {
			// It was not there.
		}
		this.known.set( provider, null );
	}

	/** Which services are set up. Never the keys themselves. */
	state(): Record<ImageProvider, boolean> {
		return { pexels: null !== this.get( 'pexels' ), pixabay: null !== this.get( 'pixabay' ) };
	}

	all(): Partial<Record<ImageProvider, string>> {
		const keys: Partial<Record<ImageProvider, string>> = {};
		for ( const provider of [ 'pexels', 'pixabay' ] as const ) {
			const key = this.get( provider );
			if ( key ) {
				keys[ provider ] = key;
			}
		}
		return keys;
	}
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;
const text = ( v: unknown ) => 'string' === typeof v ? v.trim() : '';

/** A Pexels photo object, as its search and its single-photo route both give it. */
export function fromPexels( p: Raw ): Photo | null {
	const full = text( p?.src?.large2x ) || text( p?.src?.large ) || text( p?.src?.original );
	if ( ! p?.id || ! full ) {
		return null;
	}
	return {
		id: `pexels:${ p.id }`, provider: 'pexels',
		width: Number( p.width ) || 0, height: Number( p.height ) || 0,
		about: text( p.alt ),
		photographer: text( p.photographer ) || 'Pexels', photographerUrl: text( p.photographer_url ),
		pageUrl: text( p.url ) || `https://www.pexels.com/photo/${ p.id }/`,
		thumb: text( p.src?.tiny ) || text( p.src?.small ) || full,
		full,
	};
}

/** A Pixabay "hit". */
export function fromPixabay( h: Raw ): Photo | null {
	const full = text( h?.largeImageURL ) || text( h?.webformatURL );
	if ( ! h?.id || ! full ) {
		return null;
	}
	const user = text( h.user );
	return {
		id: `pixabay:${ h.id }`, provider: 'pixabay',
		width: Number( h.imageWidth ) || 0, height: Number( h.imageHeight ) || 0,
		about: text( h.tags ),
		photographer: user || 'Pixabay', photographerUrl: user && h.user_id ? `https://pixabay.com/users/${ encodeURIComponent( user ) }-${ h.user_id }/` : '',
		pageUrl: text( h.pageURL ) || `https://pixabay.com/photos/id-${ h.id }/`,
		thumb: text( h.previewURL ) || text( h.webformatURL ) || full,
		full,
	};
}

/** Results from several services, taken in turn so neither crowds the other out. */
export function interleave<T>( lists: T[][], count: number ): T[] {
	const out: T[] = [];
	for ( let i = 0; out.length < count && lists.some( ( l ) => i < l.length ); i++ ) {
		for ( const list of lists ) {
			if ( i < list.length && out.length < count ) {
				out.push( list[ i ] );
			}
		}
	}
	return out;
}

type Fetch = typeof fetch;

async function getJson( fetcher: Fetch, url: string, headers: Record<string, string>, who: string ): Promise<Raw> {
	const res = await fetcher( url, { headers, signal: AbortSignal.timeout( 15_000 ) } );
	if ( 401 === res.status || 403 === res.status || ( 400 === res.status && 'Pixabay' === who ) ) {
		throw new Error( `${ who } did not accept the API key.` );
	}
	if ( 429 === res.status ) {
		throw new Error( `${ who } is rate-limiting this key. Try again in a while.` );
	}
	if ( ! res.ok ) {
		throw new Error( `${ who } answered ${ res.status }.` );
	}
	return res.json();
}

const PEXELS = 'https://api.pexels.com/v1';
const PIXABAY = 'https://pixabay.com/api/';

async function searchOne( provider: ImageProvider, key: string, query: string, count: number, orientation: Orientation | undefined, fetcher: Fetch ): Promise<Photo[]> {
	if ( 'pexels' === provider ) {
		const q = new URLSearchParams( { query, per_page: String( count ) } );
		if ( orientation ) {
			q.set( 'orientation', orientation );
		}
		const data = await getJson( fetcher, `${ PEXELS }/search?${ q }`, { Authorization: key }, 'Pexels' );
		return ( Array.isArray( data?.photos ) ? data.photos : [] ).map( fromPexels ).filter( Boolean ) as Photo[];
	}
	// Pixabay takes its key in the address, and gives no fewer than three results.
	const q = new URLSearchParams( { key, q: query.slice( 0, 100 ), image_type: 'photo', safesearch: 'true', per_page: String( Math.max( 3, count ) ) } );
	if ( 'landscape' === orientation ) {
		q.set( 'orientation', 'horizontal' );
	} else if ( 'portrait' === orientation ) {
		q.set( 'orientation', 'vertical' );
	}
	const data = await getJson( fetcher, `${ PIXABAY }?${ q }`, {}, 'Pixabay' );
	return ( ( Array.isArray( data?.hits ) ? data.hits : [] ).map( fromPixabay ).filter( Boolean ) as Photo[] ).slice( 0, count );
}

/** Photos for a subject, from every service that has a key. Fails only when all of them do. */
export async function searchPhotos( keys: Partial<Record<ImageProvider, string>>, query: string, count: number, orientation?: Orientation, fetcher: Fetch = fetch ): Promise<{ photos: Photo[]; problems: string[] }> {
	const providers = ( Object.keys( keys ) as ImageProvider[] ).filter( ( p ) => keys[ p ] );
	if ( 0 === providers.length ) {
		throw new Error( NO_KEYS );
	}
	const settled = await Promise.allSettled( providers.map( ( p ) => searchOne( p, keys[ p ]!, query, count, orientation, fetcher ) ) );
	const lists = settled.flatMap( ( s ) => 'fulfilled' === s.status ? [ s.value ] : [] );
	const problems = settled.flatMap( ( s ) => 'rejected' === s.status ? [ ( s.reason as Error ).message ] : [] );
	if ( 0 === lists.length ) {
		throw new Error( problems.join( ' ' ) );
	}
	return { photos: interleave( lists, count ), problems };
}

export const NO_KEYS = 'No image source is set up. The author adds a free Pexels or Pixabay API key under "Image sources" on the app\'s Home screen.';

/** One photo by its id, for a photo chosen after the search that found it is forgotten. */
export async function photoById( keys: Partial<Record<ImageProvider, string>>, id: string, fetcher: Fetch = fetch ): Promise<Photo> {
	const m = /^(pexels|pixabay):(\d+)$/.exec( id );
	if ( ! m ) {
		throw new Error( 'That is not a photo id from find-images.' );
	}
	const provider = m[ 1 ] as ImageProvider;
	const key = keys[ provider ];
	if ( ! key ) {
		throw new Error( `${ PROVIDERS[ provider ].name } is not set up.` );
	}
	const photo = 'pexels' === provider
		? fromPexels( await getJson( fetcher, `${ PEXELS }/photos/${ m[ 2 ] }`, { Authorization: key }, 'Pexels' ) )
		: fromPixabay( ( await getJson( fetcher, `${ PIXABAY }?${ new URLSearchParams( { key, id: m[ 2 ] } ) }`, {}, 'Pixabay' ) )?.hits?.[ 0 ] );
	if ( ! photo ) {
		throw new Error( 'That photo is no longer there.' );
	}
	return photo;
}

/** Only ever fetch pictures from the two services' own hosts, over https. */
export function trustedImageUrl( given: string ): boolean {
	try {
		const url = new URL( given );
		return 'https:' === url.protocol && /(^|\.)(pexels\.com|pixabay\.com)$/.test( url.hostname );
	} catch {
		return false;
	}
}

const MIMES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_BYTES = 15 * 1024 * 1024;

export async function download( url: string, fetcher: Fetch = fetch ): Promise<{ bytes: Buffer; mime: string; ext: string }> {
	if ( ! trustedImageUrl( url ) ) {
		throw new Error( 'That picture is not on Pexels or Pixabay.' );
	}
	const res = await fetcher( url, { signal: AbortSignal.timeout( 30_000 ) } );
	const mime = ( res.headers.get( 'content-type' ) ?? '' ).split( ';' )[ 0 ].trim().toLowerCase();
	if ( ! res.ok || ! MIMES[ mime ] ) {
		throw new Error( res.ok ? `That is not a picture the site can take (${ mime || 'no type' }).` : `The picture could not be downloaded (${ res.status }).` );
	}
	const bytes = Buffer.from( await res.arrayBuffer() );
	if ( bytes.length > MAX_BYTES ) {
		throw new Error( 'That picture is over 15 MB.' );
	}
	return { bytes, mime, ext: MIMES[ mime ] };
}

/** A small picture as base64, for the agent to look at. Null when it cannot be had. */
export async function thumbnail( photo: Photo, fetcher: Fetch = fetch ): Promise<{ data: string; mime: string } | null> {
	try {
		const got = await download( photo.thumb, fetcher );
		return { data: got.bytes.toString( 'base64' ), mime: got.mime };
	} catch {
		return null;
	}
}

/** A file name the media library will keep readable: the alt text, then where it came from. */
export function fileName( photo: Photo, alt: string, ext: string ): string {
	const slug = alt.toLowerCase().normalize( 'NFKD' ).replace( /[^a-z0-9]+/g, '-' ).replace( /^-+|-+$/g, '' ).slice( 0, 48 ).replace( /-+$/, '' );
	return `${ slug || 'photo' }-${ photo.id.replace( ':', '-' ) }.${ ext }`;
}

export const creditLine = ( c: Pick<ImageCredit, 'photographer' | 'provider'> ) => `Photo by ${ c.photographer } on ${ PROVIDERS[ c.provider ].name }`;

/** The session's `credits.json`: every stock photo put on the site for it, newest last. */
export class Credits {
	readonly file: string;

	constructor( workDir: string ) {
		this.file = join( workDir, 'credits.json' );
	}

	list(): ImageCredit[] {
		const saved = readJson<unknown>( this.file, [] );
		return Array.isArray( saved ) ? saved.filter( ( c ) => c && 'object' === typeof c && 'string' === typeof ( c as ImageCredit ).id ) as ImageCredit[] : [];
	}

	find( id: string, siteUrl: string ): ImageCredit | null {
		return this.list().find( ( c ) => c.id === id && c.siteUrl === siteUrl ) ?? null;
	}

	add( credit: ImageCredit ): void {
		writeJson( this.file, [ ...this.list().filter( ( c ) => ! ( c.id === credit.id && c.siteUrl === credit.siteUrl ) ), credit ] );
	}
}

export type Uploader = ( input: { bytes: Buffer; mime: string; filename: string; alt: string; title: string; caption: string; sourceUrl: string } ) => Promise<{ id: number; url: string }>;

/**
 * Put a photo in the site's media library and write its credit down. A photo already brought in
 * for this session on this site is not uploaded twice.
 */
export async function sideload( input: { photo: Photo; alt: string; query: string; siteUrl: string; credits: Credits; upload: Uploader; fetcher?: Fetch } ): Promise<{ credit: ImageCredit; reused: boolean }> {
	const { photo, credits } = input;
	const had = credits.find( photo.id, input.siteUrl );
	if ( had ) {
		return { credit: had, reused: true };
	}
	const alt = input.alt.replace( /\s+/g, ' ' ).trim().slice( 0, 200 );
	const got = await download( photo.full, input.fetcher );
	const about = PROVIDERS[ photo.provider ];
	const base = { id: photo.id, provider: photo.provider, photographer: photo.photographer };
	const saved = await input.upload( {
		bytes: got.bytes, mime: got.mime, filename: fileName( photo, alt, got.ext ),
		alt, title: alt || photo.about || 'Photo', caption: creditLine( base ), sourceUrl: photo.full,
	} );
	const credit: ImageCredit = {
		...base,
		photographerUrl: photo.photographerUrl, pageUrl: photo.pageUrl,
		license: about.license, licenseUrl: about.licenseUrl,
		alt, query: input.query, width: photo.width, height: photo.height,
		siteUrl: input.siteUrl, mediaId: saved.id, url: saved.url, at: new Date().toISOString(),
	};
	credits.add( credit );
	return { credit, reused: false };
}

/** The app's one set of keys. */
export const imageKeys = new ImageKeys();
