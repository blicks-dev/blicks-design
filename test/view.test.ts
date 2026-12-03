import { describe, expect, it } from 'vitest';
import { isPrivateAddress, target } from '../src/daemon/view';

describe( 'isPrivateAddress', () => {
	it( 'knows this computer and private networks', () => {
		for ( const ip of [ '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '[::1]', 'not-an-ip' ] ) {
			expect( isPrivateAddress( ip ), ip ).toBe( true );
		}
	} );

	it( 'lets public addresses through', () => {
		for ( const ip of [ '93.184.215.14', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:2800:21f:cb07:6820:80da:af6b:8b2c', '::ffff:8.8.8.8' ] ) {
			expect( isPrivateAddress( ip ), ip ).toBe( false );
		}
	} );
} );

describe( 'target', () => {
	const site = 'http://127.0.0.1:4320';

	it( 'reads a path as a page of the session site', () => {
		expect( target( '/about/', site ) ).toMatchObject( { own: true } );
		expect( target( '/about/', site ).url.href ).toBe( 'http://127.0.0.1:4320/about/' );
		expect( target( 'http://127.0.0.1:4320/?p=4', site ).own ).toBe( true );
	} );

	it( 'reads anything else as an outside page', () => {
		expect( target( 'https://example.com/pricing', site ).own ).toBe( false );
		expect( target( 'http://127.0.0.1:4319/', site ).own ).toBe( false );
	} );

	it( 'refuses what is not a plain web address', () => {
		expect( () => target( 'file:///etc/passwd', site ) ).toThrow( /http/ );
		expect( () => target( 'javascript:alert(1)', site ) ).toThrow();
		expect( () => target( 'about', site ) ).toThrow( /full address/ );
		expect( () => target( '//evil.test/x', site ) ).toThrow( /full address/ );
		expect( () => target( 'https://user:pw@example.com/', site ) ).toThrow( /sign-in/ );
	} );
} );
