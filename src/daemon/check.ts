import { chromium, type Browser } from 'playwright-core';
import { loadImages } from './settle';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type CheckInput = { previewUrl: string | null; editorUrl: string | null; shotsDir: string; label: string };
export type CheckResult = { summary: string; report: string; images: { label: string; data: string }[] };

const WIDTHS = [ [ 'desktop', 1280 ], [ 'phone', 390 ] ] as const;
// Taller than this and the picture is shrunk until text stops being readable.
const MAX_HEIGHT = 3200;

let browser: Promise<Browser> | null = null;

/** One headless browser for the daemon's lifetime: the user's own Chrome, else Playwright's. */
export function launch(): Promise<Browser> {
	browser ??= chromium.launch( { channel: 'chrome', headless: true } )
		.catch( () => chromium.launch( { headless: true } ) )
		.catch( ( e ) => {
			browser = null;
			throw new Error( `No browser to look with (${ ( e as Error ).message.split( '\n' )[ 0 ] }). Install Google Chrome.` );
		} );
	return browser;
}

export async function closeBrowser(): Promise<void> {
	await ( await browser?.catch( () => null ) )?.close().catch( () => {} );
}

/**
 * Looks at the page the way the author will: a screenshot at desktop and phone width, the things
 * a picture hides (sideways overflow, broken images, script errors), and — where the editor can
 * be opened — whether WordPress accepts every block as valid.
 */
export async function checkPage( input: CheckInput ): Promise<CheckResult> {
	const lines: string[] = [];
	const images: CheckResult[ 'images' ] = [];
	let problems = 0;
	let editorChecked = false;
	const chrome = await launch();

	if ( ! input.previewUrl ) {
		lines.push( 'Front end: not checked — this site has no preview helper, so the draft cannot be opened.' );
	} else {
		mkdirSync( input.shotsDir, { recursive: true } );
		for ( const [ name, width ] of WIDTHS ) {
			const context = await chrome.newContext( { viewport: { width, height: 900 }, reducedMotion: 'reduce' } );
			const page = await context.newPage();
			const errors: string[] = [];
			page.on( 'pageerror', ( e ) => errors.push( e.message.slice( 0, 160 ) ) );
			try {
				await page.goto( input.previewUrl, { waitUntil: 'networkidle', timeout: 30000 } ).catch( () => {} );
				await loadImages( page );
				const facts = await page.evaluate( () => {
					const wide = window.innerWidth;
					const over = [ ...document.querySelectorAll<HTMLElement>( 'main *, .entry-content *' ) ]
						.filter( ( el ) => el.getBoundingClientRect().right > wide + 1 && el.getBoundingClientRect().width > 0 )
						.slice( 0, 3 )
						.map( ( el ) => `${ el.tagName.toLowerCase() }${ el.className && 'string' === typeof el.className ? '.' + el.className.split( /\s+/ ).slice( 0, 2 ).join( '.' ) : '' } (ends at ${ Math.round( el.getBoundingClientRect().right ) }px)` );
					return {
						overflow: document.documentElement.scrollWidth > wide + 1,
						over,
						broken: [ ...document.images ].filter( ( img ) => img.complete && 0 === img.naturalWidth ).map( ( img ) => img.currentSrc || img.src ).slice( 0, 5 ),
						height: document.documentElement.scrollHeight,
					};
				} );
				const shot = await page.screenshot( { type: 'jpeg', quality: 70, fullPage: true, clip: { x: 0, y: 0, width, height: Math.min( facts.height, MAX_HEIGHT ) } } );
				writeFileSync( join( input.shotsDir, `${ input.label }-${ name }.jpg` ), shot );
				images.push( { label: `${ name } (${ width }px wide)`, data: shot.toString( 'base64' ) } );
				const found = [
					facts.overflow ? `scrolls sideways — ${ facts.over.join( '; ' ) || 'something is wider than the screen' }` : '',
					facts.broken.length ? `${ facts.broken.length } image(s) did not load: ${ facts.broken.join( ', ' ) }` : '',
					errors.length ? `script errors: ${ errors.slice( 0, 3 ).join( ' | ' ) }` : '',
					facts.height > MAX_HEIGHT ? `the screenshot shows the first ${ MAX_HEIGHT }px of ${ facts.height }px` : '',
				].filter( Boolean );
				problems += ( facts.overflow ? 1 : 0 ) + facts.broken.length + errors.length;
				lines.push( `${ name } (${ width }px): ${ found.length ? found.join( '. ' ) : 'no overflow, no broken images, no script errors' }.` );
			} finally {
				await context.close();
			}
		}
	}

	if ( ! input.editorUrl ) {
		lines.push( 'Editor: not checked — this site gives the app no editor link (an older Blicks, or the links are switched off, as they are by default on Blicks Connect).' );
	} else {
		const context = await chrome.newContext( { viewport: { width: 1280, height: 900 } } );
		const page = await context.newPage();
		try {
			await page.goto( input.editorUrl, { waitUntil: 'commit', timeout: 30000 } );
			await page.waitForFunction( () => {
				const w = window as unknown as { wp?: { data?: { select: ( s: string ) => { getBlocks: () => unknown[] } } } };
				return ( w.wp?.data?.select( 'core/block-editor' )?.getBlocks().length ?? 0 ) > 0;
			}, null, { timeout: 60000 } );
			// Validation runs as blocks parse; nested ones settle a moment after the first appear.
			await page.waitForTimeout( 2500 );
			const result = await page.evaluate( () => {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const all: { b: any; path: string }[] = [];
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const walk = ( blocks: any[], at: string ) => blocks.forEach( ( b, i ) => {
					const path = at ? `${ at }.${ i }` : String( i );
					all.push( { b, path } );
					walk( b.innerBlocks ?? [], path );
				} );
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				walk( ( window as any ).wp.data.select( 'core/block-editor' ).getBlocks(), '' );
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const reason = ( b: any ) => ( b.validationIssues ?? [] ).map( ( v: any ) => ( v.args ?? [] ).filter( ( x: unknown ) => 'string' === typeof x ).join( ' ' ).replace( /\s+/g, ' ' ).slice( 0, 200 ) ).filter( Boolean ).slice( 0, 2 ).join( ' / ' );
				return {
					total: all.length,
					invalid: all.filter( ( { b } ) => ! b.isValid ).map( ( { b, path } ) => `${ path } ${ b.name }: ${ reason( b ) || 'no reason given' }` ),
				};
			} );
			problems += result.invalid.length;
			editorChecked = true;
			lines.push( result.invalid.length
				? `Editor: ${ result.invalid.length } of ${ result.total } blocks are INVALID (path, block, why):\n- ${ result.invalid.slice( 0, 20 ).join( '\n- ' ) }`
				: `Editor: all ${ result.total } blocks are valid.` );
		} catch ( e ) {
			lines.push( `Editor: could not be checked (${ ( e as Error ).message.split( '\n' )[ 0 ].slice( 0, 140 ) }).` );
		} finally {
			await context.close();
		}
	}

	const summary = `${ problems ? `${ problems } problem${ 1 === problems ? '' : 's' }` : 'looks clean' } · ${ images.length } screenshot${ 1 === images.length ? '' : 's' }${ editorChecked ? '' : ' · editor not checked' }`;
	return { summary, report: lines.join( '\n' ), images };
}
