import { describe, expect, it } from 'vitest';
import { siteWide } from '../src/shared/types';
import { Wp } from '../src/daemon/wp';

describe( 'site-wide sessions', () => {
	it( 'tells headers, footers and templates from pages', () => {
		expect( siteWide( { restBase: 'pages' } ) ).toBe( false );
		expect( siteWide( { restBase: 'template-parts' } ) ).toBe( true );
		expect( siteWide( { restBase: 'templates' } ) ).toBe( true );
	} );

	it( 'addresses the Site Editor by post type and encoded id', () => {
		expect( Wp.siteEditor( 'template-parts', 'twentytwentyfive//header' ) ).toBe( 'site-editor.php?postType=wp_template_part&postId=twentytwentyfive%2F%2Fheader&canvas=edit' );
		expect( Wp.siteEditor( 'templates', 'twentytwentyfive//page' ) ).toContain( 'postType=wp_template&' );
	} );
} );
