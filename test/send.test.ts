import { describe, expect, it } from 'vitest';
import { localLinks, refusal } from '../src/daemon/send';

describe( 'localLinks', () => {
	const blocks = [ {
		name: 'blicks/section',
		blicks: { 'background.layers': { default: { base: [ { type: 'image', value: 'url(http://127.0.0.1:4320/wp-content/uploads/a.jpg)' } ] } } },
		innerBlocks: [
			{ name: 'blicks/image', attributes: { url: 'http://localhost:4320/wp-content/uploads/b.jpg', alt: 'B' } },
			{ name: 'blicks/image', attributes: { url: 'http://127.0.0.1:4320/wp-content/uploads/a.jpg' } },
			{ name: 'blicks/button', attributes: { url: 'https://example.com/pricing' } },
			{ name: 'blicks/image', attributes: { url: 'http://127.0.0.1:43201/other.jpg' } },
		],
	} ];

	it( 'finds each file that lives only on the source site, once', () => {
		expect( localLinks( blocks, 'http://127.0.0.1:4320' ) ).toEqual( [
			'http://127.0.0.1:4320/wp-content/uploads/a.jpg',
			'http://localhost:4320/wp-content/uploads/b.jpg',
		] );
	} );

	it( 'finds nothing in a layout with no links home', () => {
		expect( localLinks( [ { name: 'blicks/heading', attributes: { content: 'Hello' } } ], 'http://127.0.0.1:4320' ) ).toEqual( [] );
	} );
} );

describe( 'refusal', () => {
	it( 'gives the first three errors as readable lines', () => {
		expect( refusal( { errors: [ { path: '0.1', message: 'Unknown block.' }, 'plain', { message: 'No path.' }, { path: '4', message: 'Dropped.' } ] } ) )
			.toEqual( [ '0.1: Unknown block.', 'plain', 'No path.' ] );
	} );
	it( 'copes with no error list', () => {
		expect( refusal( {} ) ).toEqual( [] );
	} );
} );
