<?php
/**
 * Blicks Design — lets an agent work on the theme's headers, footers and templates.
 *
 * Blicks keeps template parts and templates out of its MCP tools on purpose: rewriting one changes
 * every page that uses it, and there is no draft. This file opts a site in, through the filter
 * Blicks provides for it. The account still needs to be allowed to edit the theme, and every
 * write still leaves a revision.
 *
 * Install: copy this file into wp-content/mu-plugins/. Remove it to close the door again.
 * The built-in sandbox loads it by itself.
 *
 * @package BlicksDesign
 */

defined( 'ABSPATH' ) || exit;

add_filter(
	'blicks_mcp_post_types',
	static function ( $types ) {
		return array_values( array_unique( array_merge( (array) $types, [ 'wp_template_part', 'wp_template' ] ) ) );
	}
);
