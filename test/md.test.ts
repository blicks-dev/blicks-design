import { describe, expect, it } from 'vitest';
import { parse, spans } from '../src/ui/md';

describe( 'parse', () => {
	it( 'splits paragraphs, headings and lists', () => {
		expect( parse( '## Done\n\nThe hero is in.\nSecond line.\n\n- one\n- two\n\n1. first\n2. second' ) ).toEqual( [
			{ t: 'h', level: 2, text: 'Done' },
			{ t: 'p', text: 'The hero is in.\nSecond line.' },
			{ t: 'ul', items: [ 'one', 'two' ] },
			{ t: 'ol', items: [ 'first', 'second' ] },
		] );
	} );

	it( 'keeps fenced code literal, closed or still arriving', () => {
		expect( parse( '```json\n{ "a": "**b**" }\n```\nafter' ) ).toEqual( [
			{ t: 'code', text: '{ "a": "**b**" }' },
			{ t: 'p', text: 'after' },
		] );
		expect( parse( 'before\n```\n- not a list' ) ).toEqual( [
			{ t: 'p', text: 'before' },
			{ t: 'code', text: '- not a list' },
		] );
	} );

	it( 'reads a table', () => {
		expect( parse( '| Width | Result |\n|---|---|\n| 390 | fits |\n\nend' ) ).toEqual( [
			{ t: 'table', head: [ 'Width', 'Result' ], rows: [ [ '390', 'fits' ] ] },
			{ t: 'p', text: 'end' },
		] );
	} );

	it( 'joins an indented line to the list item above it', () => {
		expect( parse( '- one\n  more\n- two' ) ).toEqual( [ { t: 'ul', items: [ 'one more', 'two' ] } ] );
	} );
} );

describe( 'spans', () => {
	it( 'marks code, strong, emphasis and links', () => {
		expect( spans( 'Wrote **49 blocks** to `page`, *fast*. See [the draft](https://example.test/?p=4).' ) ).toEqual( [
			{ t: 'text', text: 'Wrote ' },
			{ t: 'strong', spans: [ { t: 'text', text: '49 blocks' } ] },
			{ t: 'text', text: ' to ' },
			{ t: 'code', text: 'page' },
			{ t: 'text', text: ', ' },
			{ t: 'em', spans: [ { t: 'text', text: 'fast' } ] },
			{ t: 'text', text: '. See ' },
			{ t: 'link', href: 'https://example.test/?p=4', spans: [ { t: 'text', text: 'the draft' } ] },
			{ t: 'text', text: '.' },
		] );
	} );

	it( 'leaves marks inside code alone and refuses a link that is not http', () => {
		expect( spans( '`a **b**`' ) ).toEqual( [ { t: 'code', text: 'a **b**' } ] );
		expect( spans( '[x](javascript:alert(1))' ) ).toEqual( [ { t: 'text', text: '[x](javascript:alert(1))' } ] );
		expect( spans( '2 * 3 * 4' ) ).toEqual( [ { t: 'text', text: '2 * 3 * 4' } ] );
	} );
} );
