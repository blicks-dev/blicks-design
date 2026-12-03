import { describe, expect, it } from 'vitest';
import { recap } from '../src/daemon/recap';
import type { ChatItem } from '../src/shared/types';

describe( 'recap', () => {
	it( 'is empty when nothing was said', () => {
		expect( recap( [] ) ).toBe( '' );
		expect( recap( [ { kind: 'tool', id: 'a', name: 'check-page', status: 'ok', summary: '' } ] ) ).toBe( '' );
	} );

	it( 'keeps what was asked and answered, in order, without tool calls', () => {
		const items: ChatItem[] = [
			{ kind: 'user', text: 'Build a hero', attachments: [ 'attachments/mock.png' ] },
			{ kind: 'tool', id: 'a', name: 'update-post-layout', status: 'ok', summary: '9 blocks' },
			{ kind: 'assistant', text: 'Built the hero.' },
			{ kind: 'error', text: 'Stopped.' },
		];
		const text = recap( items );
		expect( text.indexOf( 'Author: Build a hero' ) ).toBeLessThan( text.indexOf( 'You: Built the hero.' ) );
		expect( text ).not.toContain( '9 blocks' );
		expect( text ).not.toContain( 'Stopped.' );
		expect( text ).toContain( 'attachments/mock.png' );
		expect( text.endsWith( 'The author\'s new message:' ) ).toBe( true );
	} );

	it( 'keeps the newest twelve and shortens long ones', () => {
		const items: ChatItem[] = Array.from( { length: 15 }, ( _, n ) => ( { kind: 'user' as const, text: `message ${ n } ${ 'x'.repeat( 900 ) }` } ) );
		const text = recap( items );
		expect( text ).toContain( '(3 earlier messages left out.)' );
		expect( text ).not.toContain( 'message 2 ' );
		expect( text ).toContain( 'message 3 ' );
		expect( text.length ).toBeLessThan( 12 * 560 + 900 );
	} );
} );
