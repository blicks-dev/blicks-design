import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { ImageCredit, ImageProvider, KeyedProvider } from '../shared/types';
import { readJson, writeJson } from './sessions';

/**
 * Stock photos for a build: search for them, copy a chosen photo into the site's own media
 * library, and keep a record of whose it is.
 *
 * With no API key the photos come from Openverse, public-domain ones only, which needs no key and
 * no credit. A Pexels or Pixabay key gives a better choice, and is then used instead.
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
	/** The photo's own licence, when the service has more than one. */
	license?: string;
	licenseUrl?: string;
};

export const PROVIDERS: Record<ImageProvider, { name: string; license: string; licenseUrl: string; keyUrl: string }> = {
	pexels: { name: 'Pexels', license: 'Pexels License', licenseUrl: 'https://www.pexels.com/license/', keyUrl: 'https://www.pexels.com/api/' },
	pixabay: { name: 'Pixabay', license: 'Pixabay Content License', licenseUrl: 'https://pixabay.com/service/license-summary/', keyUrl: 'https://pixabay.com/api/docs/' },
	openverse: { name: 'Openverse', license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', keyUrl: '' },
};

/** Sent to Openverse, which asks anonymous callers to name themselves. Says nothing about the user. */
const AGENT = 'design-tool/0.1';

const SERVICE = 'Blicks Design';
const account = ( provider: KeyedProvider ) => `images:${ provider }`;

/** The two API keys. In the macOS Keychain, like site passwords; read once, then remembered. */
export class ImageKeys {
	private known = new Map<KeyedProvider, string | null>();

	get( provider: KeyedProvider ): string | null {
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

	set( provider: KeyedProvider, key: string ): void {
		execFileSync( 'security', [ 'add-generic-password', '-U', '-s', SERVICE, '-a', account( provider ), '-w', key ] );
		this.known.set( provider, key );
	}

	remove( provider: KeyedProvider ): void {
		try {
			execFileSync( 'security', [ 'delete-generic-password', '-s', SERVICE, '-a', account( provider ) ], { stdio: 'ignore' } );
		} catch {
			// It was not there.
		}
		this.known.set( provider, null );
	}

	/** Which services are set up. Never the keys themselves. */
	state(): Record<KeyedProvider, boolean> {
		return { pexels: null !== this.get( 'pexels' ), pixabay: null !== this.get( 'pixabay' ) };
	}

	all(): Keys {
		const keys: Keys = {};
		for ( const provider of [ 'pexels', 'pixabay' ] as const ) {
			const key = this.get( provider );
			if ( key ) {
				keys[ provider ] = key;
			}
		}
		return keys;
	}
}

export type Keys = Partial<Record<KeyedProvider, string>>;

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

const OPENVERSE_LICENSES: Record<string, string> = { cc0: 'CC0', pdm: 'Public Domain Mark' };

/** An Openverse image. Its preview and its full file both come from Openverse's own host. */
export function fromOpenverse( r: Raw ): Photo | null {
	const id = text( r?.id );
	if ( ! /^[0-9a-f-]{36}$/.test( id ) || ! OPENVERSE_LICENSES[ text( r?.license ) ] ) {
		return null;
	}
	const thumb = `${ OPENVERSE }/images/${ id }/thumb/`;
	return {
		id: `openverse:${ id }`, provider: 'openverse',
		width: Number( r.width ) || 0, height: Number( r.height ) || 0,
		about: text( r.title ),
		photographer: text( r.creator ) || 'Unknown', photographerUrl: text( r.creator_url ),
		pageUrl: text( r.foreign_landing_url ) || `https://openverse.org/image/${ id }`,
		thumb, full: `${ thumb }?full_size=true`,
		license: `${ OPENVERSE_LICENSES[ r.license ] }${ r.license_version ? ` ${ r.license_version }` : '' }`,
		licenseUrl: text( r.license_url ) || PROVIDERS.openverse.licenseUrl,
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
const OPENVERSE = 'https://api.openverse.org/v1';

async function searchOne( provider: ImageProvider, key: string, query: string, count: number, orientation: Orientation | undefined, fetcher: Fetch ): Promise<Photo[]> {
	if ( 'pexels' === provider ) {
		const q = new URLSearchParams( { query, per_page: String( count ) } );
		if ( orientation ) {
			q.set( 'orientation', orientation );
		}
		const data = await getJson( fetcher, `${ PEXELS }/search?${ q }`, { Authorization: key }, 'Pexels' );
		return ( Array.isArray( data?.photos ) ? data.photos : [] ).map( fromPexels ).filter( Boolean ) as Photo[];
	}
	if ( 'openverse' === provider ) {
		// Public domain only: nothing here needs a credit on the page.
		const q = new URLSearchParams( { q: query, license: 'cc0,pdm', category: 'photograph', size: 'large', page_size: String( count ) } );
		if ( orientation ) {
			q.set( 'aspect_ratio', 'landscape' === orientation ? 'wide' : 'portrait' === orientation ? 'tall' : 'square' );
		}
		const ask = async ( words: string ) => {
			q.set( 'q', words );
			const data = await getJson( fetcher, `${ OPENVERSE }/images/?${ q }`, { 'User-Agent': AGENT }, 'Openverse' );
			return ( Array.isArray( data?.results ) ? data.results : [] ).map( fromOpenverse ).filter( Boolean ) as Photo[];
		};
		// Openverse wants every word to match, so a long description finds nothing. Try it as
		// written, then without what follows a comma (the mood), then as its first three words.
		const tries = [ ...new Set( [ query, query.split( ',' )[ 0 ], query.split( ',' )[ 0 ].trim().split( /\s+/ ).slice( 0, 3 ).join( ' ' ) ].map( ( t ) => t.trim() ).filter( Boolean ) ) ];
		for ( const words of tries ) {
			const photos = await ask( words );
			if ( photos.length > 0 ) {
				return photos;
			}
		}
		return [];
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

/** One real search with a key, and no falling back: a wrong key must fail here. */
export async function checkKey( provider: KeyedProvider, key: string, fetcher: Fetch = fetch ): Promise<void> {
	await searchOne( provider, key, 'mountain', 3, undefined, fetcher );
}

/**
 * Photos for a subject. From Pexels and Pixabay when there is a key for either; from Openverse
 * when there is none, or when those found nothing or failed.
 */
export async function searchPhotos( keys: Keys, query: string, count: number, orientation?: Orientation, fetcher: Fetch = fetch ): Promise<{ photos: Photo[]; problems: string[] }> {
	const keyed = ( Object.keys( keys ) as KeyedProvider[] ).filter( ( p ) => keys[ p ] );
	const settled = await Promise.allSettled( keyed.map( ( p ) => searchOne( p, keys[ p ]!, query, count, orientation, fetcher ) ) );
	const lists = settled.flatMap( ( s ) => 'fulfilled' === s.status ? [ s.value ] : [] );
	const problems = settled.flatMap( ( s ) => 'rejected' === s.status ? [ ( s.reason as Error ).message ] : [] );
	const photos = interleave( lists, count );
	if ( photos.length > 0 ) {
		return { photos, problems };
	}
	try {
		return { photos: await searchOne( 'openverse', '', query, count, orientation, fetcher ), problems };
	} catch ( e ) {
		throw new Error( [ ...problems, ( e as Error ).message ].join( ' ' ) );
	}
}

/** One photo by its id, for a photo chosen after the search that found it is forgotten. */
export async function photoById( keys: Keys, id: string, fetcher: Fetch = fetch ): Promise<Photo> {
	const m = /^(pexels|pixabay):(\d+)$|^(openverse):([0-9a-f-]{36})$/.exec( id );
	if ( ! m ) {
		throw new Error( 'That is not a photo id from find-images.' );
	}
	let photo: Photo | null;
	if ( 'openverse' === m[ 3 ] ) {
		photo = fromOpenverse( await getJson( fetcher, `${ OPENVERSE }/images/${ m[ 4 ] }/`, { 'User-Agent': AGENT }, 'Openverse' ) );
	} else {
		const provider = m[ 1 ] as KeyedProvider;
		const key = keys[ provider ];
		if ( ! key ) {
			throw new Error( `${ PROVIDERS[ provider ].name } is not set up.` );
		}
		photo = 'pexels' === provider
			? fromPexels( await getJson( fetcher, `${ PEXELS }/photos/${ m[ 2 ] }`, { Authorization: key }, 'Pexels' ) )
			: fromPixabay( ( await getJson( fetcher, `${ PIXABAY }?${ new URLSearchParams( { key, id: m[ 2 ] } ) }`, {}, 'Pixabay' ) )?.hits?.[ 0 ] );
	}
	if ( ! photo ) {
		throw new Error( 'That photo is no longer there.' );
	}
	return photo;
}

/** Only ever fetch pictures from the services' own hosts, over https. */
export function trustedImageUrl( given: string ): boolean {
	try {
		const url = new URL( given );
		return 'https:' === url.protocol && ( /(^|\.)(pexels\.com|pixabay\.com)$/.test( url.hostname ) || 'api.openverse.org' === url.hostname );
	} catch {
		return false;
	}
}

const MIMES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_BYTES = 15 * 1024 * 1024;

export async function download( url: string, fetcher: Fetch = fetch ): Promise<{ bytes: Buffer; mime: string; ext: string }> {
	if ( ! trustedImageUrl( url ) ) {
		throw new Error( 'That picture is not on Pexels, Pixabay or Openverse.' );
	}
	const res = await fetcher( url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout( 30_000 ) } );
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

export const creditLine = ( c: Pick<ImageCredit, 'photographer' | 'provider'> ) => 'openverse' === c.provider
	? `Photo ${ 'Unknown' === c.photographer ? '' : `by ${ c.photographer } ` }via Openverse`
	: `Photo by ${ c.photographer } on ${ PROVIDERS[ c.provider ].name }`;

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
		license: photo.license ?? about.license, licenseUrl: photo.licenseUrl ?? about.licenseUrl,
		alt, query: input.query, width: photo.width, height: photo.height,
		siteUrl: input.siteUrl, mediaId: saved.id, url: saved.url, at: new Date().toISOString(),
	};
	credits.add( credit );
	return { credit, reused: false };
}

/** The app's one set of keys. */
export const imageKeys = new ImageKeys();
