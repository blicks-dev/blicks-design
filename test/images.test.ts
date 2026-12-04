import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Credits, download, fileName, fromPexels, fromOpenverse, fromPixabay, interleave, checkKey, photoById, searchPhotos, sideload, trustedImageUrl, type Photo } from '../src/daemon/images';

const PEXELS = {
	id: 2014422, width: 3024, height: 4032, url: 'https://www.pexels.com/photo/brown-rocks-during-golden-hour-2014422/',
	photographer: 'Joey Farina', photographer_url: 'https://www.pexels.com/@joey', alt: 'Brown Rocks During Golden Hour',
	src: {
		original: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg',
		large2x: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&dpr=2&h=650&w=940',
		tiny: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&dpr=1&fit=crop&h=200&w=280',
	},
};
const PIXABAY = {
	id: 195893, pageURL: 'https://pixabay.com/en/blossom-bloom-flower-195893/', tags: 'blossom, bloom, flower',
	previewURL: 'https://cdn.pixabay.com/photo/2013/10/15/09/12/flower-195893_150.jpg',
	webformatURL: 'https://pixabay.com/get/35bbf209e13e39d2_640.jpg', largeImageURL: 'https://pixabay.com/get/ed6a99fd0a76647_1280.jpg',
	imageWidth: 4000, imageHeight: 2250, user_id: 48777, user: 'Josch13',
};

const OPENVERSE = {
	id: 'f7e54c2c-1d42-4d96-a6b8-5be7af6a69ae', title: 'Mountains Lake', creator: 'Bonnie Moreland', creator_url: 'https://www.flickr.com/photos/icetsarina',
	foreign_landing_url: 'https://stocksnap.io/photo/mountains-lake-WL4Q1JLUDJ', license: 'cc0', license_version: '1.0',
	license_url: 'https://creativecommons.org/publicdomain/zero/1.0/', width: 4905, height: 3270, url: 'https://cdn.stocksnap.io/img-thumbs/960w/WL4Q1JLUDJ.jpg',
};

const jpeg = () => new Response( new Uint8Array( [ 0xff, 0xd8, 0xff, 0xd9 ] ), { headers: { 'content-type': 'image/jpeg' } } );
const jsonOf = ( value: unknown, status = 200 ) => new Response( JSON.stringify( value ), { status, headers: { 'content-type': 'application/json' } } );

describe( 'reading what the services return', () => {
	it( 'reads a Pexels photo', () => {
		expect( fromPexels( PEXELS ) ).toMatchObject( {
			id: 'pexels:2014422', provider: 'pexels', width: 3024, height: 4032, about: 'Brown Rocks During Golden Hour',
			photographer: 'Joey Farina', photographerUrl: 'https://www.pexels.com/@joey', pageUrl: PEXELS.url, full: PEXELS.src.large2x, thumb: PEXELS.src.tiny,
		} );
	} );
	it( 'reads a Pixabay hit', () => {
		expect( fromPixabay( PIXABAY ) ).toMatchObject( {
			id: 'pixabay:195893', provider: 'pixabay', width: 4000, height: 2250, about: 'blossom, bloom, flower',
			photographer: 'Josch13', photographerUrl: 'https://pixabay.com/users/Josch13-48777/', pageUrl: PIXABAY.pageURL, full: PIXABAY.largeImageURL, thumb: PIXABAY.previewURL,
		} );
	} );
	it( 'reads an Openverse image, and takes its files from Openverse itself', () => {
		expect( fromOpenverse( OPENVERSE ) ).toMatchObject( {
			id: 'openverse:f7e54c2c-1d42-4d96-a6b8-5be7af6a69ae', provider: 'openverse', width: 4905, height: 3270, about: 'Mountains Lake',
			photographer: 'Bonnie Moreland', pageUrl: OPENVERSE.foreign_landing_url, license: 'CC0 1.0', licenseUrl: OPENVERSE.license_url,
			thumb: 'https://api.openverse.org/v1/images/f7e54c2c-1d42-4d96-a6b8-5be7af6a69ae/thumb/',
			full: 'https://api.openverse.org/v1/images/f7e54c2c-1d42-4d96-a6b8-5be7af6a69ae/thumb/?full_size=true',
		} );
	} );
	it( 'drops an Openverse image whose licence needs a credit', () => {
		expect( fromOpenverse( { ...OPENVERSE, license: 'by' } ) ).toBeNull();
	} );
	it( 'drops a result with no picture', () => {
		expect( fromPexels( { id: 1, src: {} } ) ).toBeNull();
		expect( fromPixabay( { tags: 'x' } ) ).toBeNull();
	} );
} );

describe( 'interleave', () => {
	it( 'takes from each list in turn, up to the count', () => {
		expect( interleave( [ [ 'a1', 'a2', 'a3' ], [ 'b1' ] ], 3 ) ).toEqual( [ 'a1', 'b1', 'a2' ] );
		expect( interleave( [ [], [ 'b1', 'b2' ] ], 5 ) ).toEqual( [ 'b1', 'b2' ] );
	} );
} );

describe( 'trustedImageUrl', () => {
	it( 'allows only https on the two services', () => {
		expect( trustedImageUrl( 'https://images.pexels.com/photos/1/a.jpeg' ) ).toBe( true );
		expect( trustedImageUrl( 'https://cdn.pixabay.com/photo/a.jpg' ) ).toBe( true );
		expect( trustedImageUrl( 'http://images.pexels.com/photos/1/a.jpeg' ) ).toBe( false );
		expect( trustedImageUrl( 'https://pexels.com.evil.test/a.jpg' ) ).toBe( false );
		expect( trustedImageUrl( 'https://notpixabay.com/a.jpg' ) ).toBe( false );
		expect( trustedImageUrl( 'http://127.0.0.1/a.jpg' ) ).toBe( false );
		expect( trustedImageUrl( 'https://api.openverse.org/v1/images/x/thumb/' ) ).toBe( true );
		expect( trustedImageUrl( 'https://cdn.stocksnap.io/a.jpg' ) ).toBe( false );
	} );
	it( 'is what download checks first', async () => {
		await expect( download( 'https://example.com/a.jpg', async () => jpeg() ) ).rejects.toThrow( /not on Pexels, Pixabay or Openverse/ );
	} );
} );

describe( 'fileName', () => {
	it( 'is the alt text, then the source', () => {
		const photo = fromPexels( PEXELS ) as Photo;
		expect( fileName( photo, 'A barista pouring latte art!', 'jpg' ) ).toBe( 'a-barista-pouring-latte-art-pexels-2014422.jpg' );
		expect( fileName( photo, '', 'webp' ) ).toBe( 'photo-pexels-2014422.webp' );
	} );
} );

describe( 'searchPhotos', () => {
	it( 'uses Openverse, public domain only, when there is no key', async () => {
		let asked = '';
		const fetcher = ( async ( url: string ) => {
			asked = url;
			return jsonOf( { results: [ OPENVERSE, { ...OPENVERSE, id: 'aaaaaaaa-1d42-4d96-a6b8-5be7af6a69ae', license: 'by-sa' } ] } );
		} ) as typeof fetch;
		const { photos } = await searchPhotos( {}, 'mountain lake', 4, 'portrait', fetcher );
		expect( photos.map( ( p ) => p.id ) ).toEqual( [ 'openverse:f7e54c2c-1d42-4d96-a6b8-5be7af6a69ae' ] );
		const url = new URL( asked );
		expect( url.origin + url.pathname ).toBe( 'https://api.openverse.org/v1/images/' );
		expect( Object.fromEntries( url.searchParams ) ).toEqual( { q: 'mountain lake', license: 'cc0,pdm', category: 'photograph', size: 'large', page_size: '4', aspect_ratio: 'tall' } );
	} );
	it( 'shortens a long description for Openverse until something matches', async () => {
		const asked: string[] = [];
		const fetcher = ( async ( url: string ) => {
			const q = new URL( url ).searchParams.get( 'q' ) ?? '';
			asked.push( q );
			return jsonOf( { results: 'coffee roaster pouring' === q ? [ OPENVERSE ] : [] } );
		} ) as typeof fetch;
		const { photos } = await searchPhotos( {}, 'coffee roaster pouring roasted beans, warm light', 3, undefined, fetcher );
		expect( asked ).toEqual( [ 'coffee roaster pouring roasted beans, warm light', 'coffee roaster pouring roasted beans', 'coffee roaster pouring' ] );
		expect( photos ).toHaveLength( 1 );
	} );
	it( 'falls back to Openverse when the keyed services find nothing', async () => {
		const fetcher = ( async ( url: string ) => url.includes( 'pexels' ) ? jsonOf( { photos: [] } ) : jsonOf( { results: [ OPENVERSE ] } ) ) as typeof fetch;
		const { photos } = await searchPhotos( { pexels: 'k' }, 'rare thing', 2, undefined, fetcher );
		expect( photos.map( ( p ) => p.provider ) ).toEqual( [ 'openverse' ] );
	} );
	it( 'does not let a wrong key pass by falling back', async () => {
		await expect( checkKey( 'pexels', 'bad', ( async () => jsonOf( {}, 401 ) ) as typeof fetch ) ).rejects.toThrow( 'Pexels did not accept the API key.' );
	} );
	it( 'asks both services the right way and mixes the results', async () => {
		const asked: { url: string; auth: string }[] = [];
		const fetcher = ( async ( url: string, init?: RequestInit ) => {
			asked.push( { url, auth: ( init?.headers as Record<string, string> )?.Authorization ?? '' } );
			return url.startsWith( 'https://api.pexels.com' ) ? jsonOf( { photos: [ PEXELS, { ...PEXELS, id: 2 } ] } ) : jsonOf( { hits: [ PIXABAY ] } );
		} ) as typeof fetch;
		const { photos, problems } = await searchPhotos( { pexels: 'PKEY', pixabay: 'XKEY' }, 'coffee beans', 3, 'landscape', fetcher );
		expect( photos.map( ( p ) => p.id ) ).toEqual( [ 'pexels:2014422', 'pixabay:195893', 'pexels:2' ] );
		expect( problems ).toEqual( [] );
		const pexels = new URL( asked.find( ( a ) => a.url.includes( 'pexels' ) )!.url );
		expect( pexels.pathname ).toBe( '/v1/search' );
		expect( Object.fromEntries( pexels.searchParams ) ).toEqual( { query: 'coffee beans', per_page: '3', orientation: 'landscape' } );
		expect( asked.find( ( a ) => a.url.includes( 'pexels' ) )!.auth ).toBe( 'PKEY' );
		const pixabay = new URL( asked.find( ( a ) => a.url.includes( 'pixabay' ) )!.url );
		expect( Object.fromEntries( pixabay.searchParams ) ).toMatchObject( { key: 'XKEY', q: 'coffee beans', image_type: 'photo', safesearch: 'true', orientation: 'horizontal', per_page: '3' } );
	} );
	it( 'carries on when one service fails, and says so', async () => {
		const fetcher = ( async ( url: string ) => url.includes( 'pexels' ) ? jsonOf( {}, 401 ) : jsonOf( { hits: [ PIXABAY ] } ) ) as typeof fetch;
		const { photos, problems } = await searchPhotos( { pexels: 'bad', pixabay: 'ok' }, 'tea', 2, undefined, fetcher );
		expect( photos[ 0 ].provider ).toBe( 'pixabay' );
		expect( photos ).toHaveLength( 1 );
		expect( problems ).toEqual( [ 'Pexels did not accept the API key.' ] );
	} );
	it( 'fails when every service fails, Openverse included', async () => {
		await expect( searchPhotos( { pexels: 'bad' }, 'tea', 2, undefined, ( async () => jsonOf( {}, 429 ) ) as typeof fetch ) ).rejects.toThrow( /Pexels is rate-limiting.*Openverse is rate-limiting/ );
	} );
} );

describe( 'photoById', () => {
	it( 'looks one up on its own service', async () => {
		const fetcher = ( async ( url: string ) => {
			expect( url ).toBe( 'https://api.pexels.com/v1/photos/2014422' );
			return jsonOf( PEXELS );
		} ) as typeof fetch;
		expect( ( await photoById( { pexels: 'k' }, 'pexels:2014422', fetcher ) ).id ).toBe( 'pexels:2014422' );
	} );
	it( 'refuses an id that is not one of ours', async () => {
		await expect( photoById( { pexels: 'k' }, 'https://evil.test/x.jpg' ) ).rejects.toThrow( /not a photo id/ );
	} );
} );

describe( 'sideload', () => {
	it( 'uploads the photo, writes its credit, and does not upload it twice', async () => {
		const dir = mkdtempSync( join( tmpdir(), 'bd-credits-' ) );
		const credits = new Credits( dir );
		const uploads: { filename: string; mime: string; alt: string; caption: string; size: number }[] = [];
		const run = () => sideload( {
			photo: fromPexels( PEXELS ) as Photo, alt: '  Rocks at   golden hour ', query: 'rocks', siteUrl: 'https://site.test', credits,
			fetcher: ( async () => jpeg() ) as typeof fetch,
			upload: async ( f ) => {
				uploads.push( { filename: f.filename, mime: f.mime, alt: f.alt, caption: f.caption, size: f.bytes.length } );
				return { id: 77, url: 'https://site.test/wp-content/uploads/rocks.jpg' };
			},
		} );
		const first = await run();
		expect( first.reused ).toBe( false );
		expect( uploads ).toEqual( [ { filename: 'rocks-at-golden-hour-pexels-2014422.jpg', mime: 'image/jpeg', alt: 'Rocks at golden hour', caption: 'Photo by Joey Farina on Pexels', size: 4 } ] );
		const saved = JSON.parse( readFileSync( join( dir, 'credits.json' ), 'utf8' ) );
		expect( saved ).toHaveLength( 1 );
		expect( saved[ 0 ] ).toMatchObject( {
			id: 'pexels:2014422', provider: 'pexels', photographer: 'Joey Farina', pageUrl: PEXELS.url,
			license: 'Pexels License', alt: 'Rocks at golden hour', query: 'rocks', siteUrl: 'https://site.test', mediaId: 77,
			url: 'https://site.test/wp-content/uploads/rocks.jpg',
		} );
		const again = await run();
		expect( again.reused ).toBe( true );
		expect( uploads ).toHaveLength( 1 );
		// The same photo on another site is that site's own upload.
		await sideload( { photo: fromPexels( PEXELS ) as Photo, alt: 'Rocks', query: '', siteUrl: 'https://other.test', credits, fetcher: ( async () => jpeg() ) as typeof fetch, upload: async () => ( { id: 5, url: 'https://other.test/r.jpg' } ) } );
		expect( credits.list() ).toHaveLength( 2 );
	} );
	it( 'writes no credit when the upload fails', async () => {
		const credits = new Credits( mkdtempSync( join( tmpdir(), 'bd-credits-' ) ) );
		await expect( sideload( { photo: fromPexels( PEXELS ) as Photo, alt: 'Rocks', query: '', siteUrl: 'https://site.test', credits, fetcher: ( async () => jpeg() ) as typeof fetch, upload: async () => {
			throw new Error( 'no room' );
		} } ) ).rejects.toThrow( 'no room' );
		expect( credits.list() ).toEqual( [] );
	} );
} );
