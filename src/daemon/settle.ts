import type { Page } from 'playwright-core';

/**
 * Pictures below the first screen are lazy: a full-page screenshot is taken without scrolling, so
 * they would show as blank spaces. Ask for them all now, and wait (not for ever) until each has
 * loaded or failed.
 */
export async function loadImages( page: Page, timeout = 10_000 ): Promise<void> {
	await page.evaluate( async ( ms ) => {
		const waiting = [ ...document.images ].map( ( img ) => {
			img.loading = 'eager';
			return img.complete ? null : new Promise<void>( ( done ) => {
				img.addEventListener( 'load', () => done(), { once: true } );
				img.addEventListener( 'error', () => done(), { once: true } );
			} );
		} ).filter( Boolean );
		await Promise.race( [ Promise.all( waiting ), new Promise( ( done ) => setTimeout( done, ms ) ) ] );
		// Decoded as well as fetched, or a large photo can still paint as nothing.
		await Promise.race( [ Promise.all( [ ...document.images ].map( ( img ) => img.decode().catch( () => {} ) ) ), new Promise( ( done ) => setTimeout( done, 3000 ) ) ] );
	}, timeout ).catch( () => {} );
}
