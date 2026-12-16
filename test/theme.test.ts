import { describe, expect, it } from 'vitest';
import { buildsBlicks, isTheme } from '../src/shared/types';
import { decide } from '../src/daemon/agent';
import { designChanges, withToken, discardTheme, publishTheme, themeReady, themeState, type PartDraft } from '../src/daemon/theme';

const site = ( name: string ) => `mcp__site__blicks-connect-${ name }`;
const theme = { postId: 0, theme: true };
const page = { postId: 81 };

describe( 'theme mode', () => {
	it( 'is a Connect session of its own, built in core markup', () => {
		expect( isTheme( { restBase: 'theme' } ) ).toBe( true );
		expect( buildsBlicks( { kind: 'connect', blicks: true }, { restBase: 'theme' } ) ).toBe( false );
	} );

	it( 'needs Connect 0.6.0, and says what to do when the site has less', () => {
		expect( themeReady( [ 'design-system-get', 'design-system-draft', 'design-system-publish', 'design-kits', 'design-list-templates', 'design-create-template' ] ).ok ).toBe( true );
		const old = themeReady( [ 'get-site-info', 'design-list-parts' ] );
		expect( old.ok ).toBe( false );
		expect( old.why ).toMatch( /0\.6\.0/ );
	} );

	it( 'lets a theme chat draft, and nothing else', () => {
		expect( decide( site( 'design-system-draft' ), { action: 'set' }, '/w', theme ).allow ).toBe( true );
		expect( decide( site( 'design-create-template' ), { slug: '404' }, '/w', theme ).allow ).toBe( true );
		expect( decide( site( 'menus-update' ), { id: 4 }, '/w', { ...theme, liveMenus: true } ).allow ).toBe( true );
		expect( decide( site( 'pattern-save' ), { title: 'Hero' }, '/w', theme ).allow ).toBe( true );
		// A synced pattern change is live everywhere it is used.
		expect( decide( site( 'pattern-save' ), { id: 9 }, '/w', theme ).allow ).toBe( false );
		expect( decide( site( 'design-update-part' ), { id: 'tt5//header' }, '/w', theme ).allow ).toBe( false );
		expect( decide( site( 'content-update' ), { id: 81 }, '/w', theme ).allow ).toBe( false );
		expect( decide( site( 'site-styles-set' ), {}, '/w', theme ).allow ).toBe( false );
		// Publishing is the author's button, in every chat.
		expect( decide( site( 'design-system-publish' ), {}, '/w', theme ).allow ).toBe( false );
		expect( decide( site( 'design-system-publish' ), {}, '/w', page ).allow ).toBe( false );
		// Menus have no draft: a change only in a turn the author confirmed from the Menus tab.
		expect( decide( site( 'menus-update' ), {}, '/w', theme ).allow ).toBe( false );
		expect( decide( site( 'menus-update' ), {}, '/w', { ...theme, liveMenus: true } ).allow ).toBe( true );
		// Turning on Global Styles sync changes the live site: the author's button only.
		expect( decide( site( 'design-theme-sync' ), {}, '/w', theme ).allow ).toBe( false );
	} );

	it( 'keeps the whole-site tools out of a page chat', () => {
		expect( decide( site( 'design-system-draft' ), { action: 'set' }, '/w', page ).allow ).toBe( false );
		expect( decide( site( 'design-kits' ), { action: 'draft' }, '/w', page ).allow ).toBe( false );
		expect( decide( site( 'design-create-template' ), {}, '/w', page ).allow ).toBe( false );
		expect( decide( site( 'design-system-get' ), {}, '/w', page ).allow ).toBe( true );
		// Save as pattern: a page chat makes new patterns, and changes no existing one.
		expect( decide( site( 'pattern-save' ), { title: 'Hero' }, '/w', page ).allow ).toBe( true );
		expect( decide( site( 'pattern-save' ), { id: 9 }, '/w', page ).allow ).toBe( false );
	} );

	it( 'lists what the draft changes, by name', () => {
		const live = { values: { color: { primary: '#4f46e5', base: '#fff' } }, typeRoles: { h1: { fontSize: '3rem' } }, language: { active: 'minimal', languages: [ { id: 'minimal', name: 'Minimal' }, { id: 'brutal', name: 'Brutal' } ] } };
		const draft = { values: { color: { primary: '#123456', base: '#fff' } }, typeRoles: { h1: { fontSize: '4rem' } }, language: { ...live.language, active: 'brutal' } };
		expect( designChanges( live, draft ) ).toEqual( [
			{ kind: 'color', label: 'primary', before: '#4f46e5', after: '#123456' },
			{ kind: 'type', label: 'h1 fontSize', before: '3rem', after: '4rem' },
			{ kind: 'language', label: 'Design language', before: 'Minimal', after: 'Brutal' },
		] );
	} );

	const calls: [ string, unknown ][] = [];
	const fake = ( draft: boolean, templates: unknown[] = [] ) => async ( name: string, args?: unknown ) => {
		calls.push( [ name, args ] );
		const system = { values: { color: { primary: draft ? '#123456' : '#4f46e5' } }, typeRoles: {}, language: { active: 'minimal', languages: [] }, fonts: [], contrast: [] };
		switch ( name ) {
			case 'design-system-get': return { ...system, values: { color: { primary: '#4f46e5' } } };
			case 'design-system-draft': return draft ? { ...system, draft: true } : { draft: false };
			case 'design-list-templates': return { templates };
			case 'design-kits': return { kits: [ { id: 'k1', name: 'Autumn', language: 'warm', palette: 'p', values: {} } ] };
			default: return { items: [] };
		}
	};

	it( 'counts the design draft, changed part drafts and new templates', async () => {
		const parts: PartDraft[] = [
			{ id: 's1', title: 'Header', restBase: 'template-parts', restId: 'tt5//header', postId: 50, base: 'same' },
			{ id: 's2', title: 'Footer', restBase: 'template-parts', restId: 'tt5//footer', postId: 51, base: 'old' },
		];
		const { createHash } = await import( 'node:crypto' );
		const hash = createHash( 'sha256' ).update( 'markup' ).digest( 'hex' );
		parts[ 0 ].base = hash;
		const state = await themeState( fake( true, [ { slug: '404', for: 'Not found', exists: true, source: 'draft', id: 'tt5//404' } ] ), parts, async () => 'markup' );
		expect( state.count ).toBe( 3 );
		expect( state.changes.map( ( c ) => c.kind ) ).toEqual( [ 'color', 'part', 'template' ] );
		expect( state.changes[ 1 ].label ).toBe( 'Footer' );
		expect( state.kits ).toEqual( [ { id: 'k1', name: 'Autumn', language: 'warm', colors: {}, fonts: { heading: null, body: null } } ] );
	} );

	it( 'publishes the design system first and stops at the first refusal', async () => {
		const state = await themeState( fake( true, [ { slug: '404', for: 'Not found', exists: true, source: 'draft', id: 'tt5//404' } ] ), [], async () => '' );
		calls.length = 0;
		const refusing = async ( name: string, args?: unknown ) => {
			calls.push( [ name, args ] );
			if ( 'design-system-publish' === name ) {
				throw new Error( 'contrast' );
			}
			return {};
		};
		const out = await publishTheme( refusing, [], async () => {}, state );
		expect( out ).toEqual( { done: [], error: 'contrast' } );
		expect( calls.map( ( c ) => c[ 0 ] ) ).toEqual( [ 'design-system-publish' ] );

		calls.length = 0;
		const ok = await publishTheme( async ( name, args ) => {
			calls.push( [ name, args ] );
			return {};
		}, [], async () => {}, state );
		expect( ok.done ).toEqual( [ 'Colours, type and design language', 'Template 404' ] );
		expect( calls[ 1 ] ).toEqual( [ 'design-update-part', { id: 'tt5//404', kind: 'template', publish: true } ] );
	} );

	it( 'discards the design draft and the new templates', async () => {
		const state = await themeState( fake( true, [ { slug: '404', for: 'Not found', exists: true, source: 'draft', id: 'tt5//404' } ] ), [], async () => '' );
		calls.length = 0;
		await discardTheme( async ( name, args ) => {
			calls.push( [ name, args ] );
			return {};
		}, state );
		expect( calls ).toEqual( [
			[ 'design-system-draft', { action: 'clear' } ],
			[ 'design-update-part', { id: 'tt5//404', kind: 'template', discard: true } ],
		] );
	} );

	it( 'carries the design token to any address', () => {
		const signed = 'https://example.test/?p=5&preview=true&blicks_connect_design=abc.1.sig';
		expect( withToken( 'https://example.test/blicks-design-no-such-page/', signed ) ).toBe( 'https://example.test/blicks-design-no-such-page/?blicks_connect_design=abc.1.sig' );
		expect( withToken( 'https://example.test/hello/?a=1', signed ) ).toBe( 'https://example.test/hello/?a=1&blicks_connect_design=abc.1.sig' );
		expect( withToken( 'https://example.test/', 'https://example.test/?p=5&preview=true' ) ).toBe( 'https://example.test/' );
		expect( withToken( 'https://example.test/', null ) ).toBe( 'https://example.test/' );
	} );
} );
