import { describe, expect, it } from 'vitest';
import { compose } from '../src/ui/questions';

const page = { id: 7, title: 'About', restBase: 'pages', status: 'publish' } as never;

describe( 'the get-started questions', () => {
	it( 'say nothing until every question is answered', () => {
		expect( compose( {}, 'Shop' ) ).toBe( '' );
		expect( compose( { goal: 'new', kind: { id: 'landing', label: 'Landing page', text: 'A landing page' } }, 'Shop' ) ).toBe( '' );
		expect( compose( { goal: 'edit', target: page }, 'Shop' ) ).toBe( '' );
	} );

	it( 'add up to a first message for a new page', () => {
		expect( compose( {
			goal: 'new',
			kind: { id: 'landing', label: 'Landing page', text: 'A landing page' },
			who: ' a coffee roaster. ',
			feel: { id: 'warm', label: 'Warm', text: 'Make it feel warm and simple.' },
		}, 'Shop' ) ).toBe( 'A landing page for a coffee roaster. Make it feel warm and simple.' );
	} );

	it( 'leave out who it is for when that was skipped', () => {
		expect( compose( {
			goal: 'new',
			kind: { id: 'pricing', label: 'Pricing', text: 'A pricing page with three plans' },
			who: '',
			feel: { id: 'match', label: 'Match', text: 'Use the site’s style.' },
		}, 'Shop' ) ).toBe( 'A pricing page with three plans. Use the site’s style.' );
	} );

	it( 'use the change for an existing page, and name the site when asking for ideas', () => {
		expect( compose( { goal: 'edit', target: page, change: { id: 'words', label: 'Words', text: 'Rewrite it.' } }, 'Shop' ) ).toBe( 'Rewrite it.' );
		expect( compose( { goal: 'ideas' }, 'Shop' ) ).toMatch( /^Look at Shop:.*Do not build anything yet\.$/ );
	} );
} );
