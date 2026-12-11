<?php
/**
 * Blicks Design — lets an agent work on the theme's headers, footers and templates, on a draft.
 *
 * Blicks keeps template parts and templates out of its MCP tools on purpose: rewriting one changes
 * every page that uses it, and WordPress gives them no draft. This file opts a site in, through the
 * filter Blicks provides for it, and gives them a draft:
 *
 * - The app copies the header, footer or template into a private draft page (marked with
 *   `_blicks_design_part`), and the agent writes only to that copy.
 * - A signed preview link shows a real page of the site with the copy in place of the original,
 *   for that one request. Everyone else still sees the original. Several tokens, comma-separated,
 *   swap several parts at once: a page's draft preview shows it with its new header and footer.
 * - Publishing in the app writes the copy into the original, once. That leaves a revision.
 *
 * The account still needs to be allowed to edit the theme.
 *
 * Install: copy this file into wp-content/mu-plugins/. Remove it to close the door again.
 * The built-in sandbox loads it by itself.
 *
 * @license GPL-2.0-or-later
 * @package BlicksDesign
 */

defined( 'ABSPATH' ) || exit;

const BLICKS_DESIGN_PART_META = '_blicks_design_part';
const BLICKS_DESIGN_PART_TTL  = 900;

add_filter(
	'blicks_mcp_post_types',
	static function ( $types ) {
		return array_values( array_unique( array_merge( (array) $types, [ 'wp_template_part', 'wp_template' ] ) ) );
	}
);

/** The signing key for draft previews: made once, stored unautoloaded, never sent anywhere. */
function blicks_design_part_key(): string {
	$key = (string) get_option( 'blicks_design_part_key', '' );
	if ( '' === $key ) {
		$key = wp_generate_password( 64, true, true );
		add_option( 'blicks_design_part_key', $key, '', false );
	}
	return $key;
}

/** "<draft>.<expiry>.<hmac>": opens one draft's preview until one moment. */
function blicks_design_part_sign( int $draft_id, int $expires ): string {
	return $draft_id . '.' . $expires . '.' . hash_hmac( 'sha256', 'part|' . $draft_id . '|' . $expires, blicks_design_part_key() );
}

/** The draft a token opens right now, or 0. */
function blicks_design_part_check( string $token ): int {
	$parts = explode( '.', $token );
	if ( 3 !== count( $parts ) || ! ctype_digit( $parts[0] ) || ! ctype_digit( $parts[1] ) ) {
		return 0;
	}
	$id      = (int) $parts[0];
	$expires = (int) $parts[1];
	if ( $id < 1 || $expires < time() || $expires > time() + BLICKS_DESIGN_PART_TTL ) {
		return 0;
	}
	return hash_equals( blicks_design_part_sign( $id, $expires ), $token ) ? $id : 0;
}

/** What a draft page stands in for: `[ 'type' => wp_template|wp_template_part, 'id' => theme//slug ]`, or null. */
function blicks_design_part_of( int $draft_id ): ?array {
	$of = get_post_meta( $draft_id, BLICKS_DESIGN_PART_META, true );
	return is_array( $of ) && ! empty( $of['type'] ) && ! empty( $of['id'] ) ? $of : null;
}

add_action(
	'rest_api_init',
	static function (): void {
		register_rest_route(
			'blicks-design/v1',
			'/part-draft',
			[
				'methods'             => 'POST',
				'permission_callback' => static fn (): bool => current_user_can( 'edit_theme_options' ) && current_user_can( 'edit_pages' ),
				'args'                => [
					'restBase' => [
						'type'     => 'string',
						'enum'     => [ 'templates', 'template-parts' ],
						'required' => true,
					],
					'id'       => [
						'type'     => 'string',
						'required' => true,
					],
					'title'    => [
						'type'    => 'string',
						'default' => '',
					],
				],
				'callback'            => static function ( WP_REST_Request $request ) {
					$type     = 'templates' === $request['restBase'] ? 'wp_template' : 'wp_template_part';
					$id       = (string) $request['id'];
					$template = get_block_template( $id, $type );
					if ( ! $template ) {
						return new WP_Error( 'blicks_design_no_part', 'No such header, footer or template.', [ 'status' => 404 ] );
					}
					$title = sanitize_text_field( (string) $request['title'] );
					$draft = wp_insert_post(
						wp_slash(
							[
								'post_type'    => 'page',
								'post_status'  => 'draft',
								'post_title'   => '' !== $title ? $title : sprintf( 'Draft of %s', $template->title ),
								'post_content' => $template->content,
							]
						),
						true
					);
					if ( is_wp_error( $draft ) ) {
						return $draft;
					}
					update_post_meta(
						$draft,
						BLICKS_DESIGN_PART_META,
						[
							'type' => $type,
							'id'   => $id,
						]
					);
					return [ 'id' => $draft ];
				},
			]
		);

		register_rest_route(
			'blicks-design/v1',
			'/part-preview/(?P<id>\d+)',
			[
				'methods'             => 'GET',
				'permission_callback' => static fn ( WP_REST_Request $request ): bool => current_user_can( 'edit_post', (int) $request['id'] ),
				'args'                => [
					'to' => [
						'type'     => 'string',
						'required' => true,
					],
				],
				'callback'            => static function ( WP_REST_Request $request ) {
					$id = (int) $request['id'];
					if ( ! blicks_design_part_of( $id ) ) {
						return new WP_Error( 'blicks_design_not_draft', 'That post is not a draft of a header, footer or template.', [ 'status' => 404 ] );
					}
					// Only a page of this site: the token must not ride along to anywhere else.
					$to = wp_validate_redirect( esc_url_raw( (string) $request['to'] ), '' );
					if ( '' === $to ) {
						return new WP_Error( 'blicks_design_bad_url', 'The preview address must be on this site.', [ 'status' => 400 ] );
					}
					$expires = time() + BLICKS_DESIGN_PART_TTL;
					return [
						'url'     => add_query_arg( 'blicks_design_part', blicks_design_part_sign( $id, $expires ), $to ),
						'expires' => $expires,
					];
				},
			]
		);
	}
);

// A signed preview: every lookup of an original header, footer or template gets its draft's content.
add_action(
	'template_redirect',
	static function (): void {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the HMAC is the check.
		$given = isset( $_GET['blicks_design_part'] ) ? sanitize_text_field( wp_unslash( $_GET['blicks_design_part'] ) ) : '';
		$swaps = [];
		foreach ( array_slice( array_filter( explode( ',', $given ) ), 0, 8 ) as $token ) {
			$draft = blicks_design_part_check( $token );
			$of    = $draft ? blicks_design_part_of( $draft ) : null;
			if ( ! $of ) {
				continue;
			}
			[ $theme, $slug ] = array_pad( explode( '//', (string) $of['id'], 2 ), 2, '' );
			if ( get_stylesheet() === $theme ) {
				$swaps[ $of['type'] . '|' . $slug ] = (string) get_post_field( 'post_content', $draft, 'raw' );
			}
		}
		if ( ! $swaps ) {
			return;
		}
		if ( ! defined( 'DONOTCACHEPAGE' ) ) {
			define( 'DONOTCACHEPAGE', true );
		}
		nocache_headers();
		header( 'X-Robots-Tag: noindex, nofollow' );
		add_filter( 'redirect_canonical', '__return_false' );
		// The app shows this in a frame, where the site's login cookie may ride along: show the page
		// as a visitor sees it, as the page previews do.
		add_filter( 'show_admin_bar', '__return_false' );
		// Core reads a customised template part, and every template, through a WP_Query by slug.
		add_filter(
			'the_posts',
			static function ( array $posts, WP_Query $query ) use ( $swaps ): array {
				$type = (string) $query->get( 'post_type' );
				foreach ( $posts as $i => $post ) {
					$key = $type . '|' . ( $post instanceof WP_Post ? $post->post_name : '' );
					if ( isset( $swaps[ $key ] ) ) {
						$swapped               = clone $post; // Not the cached object: only this request sees the draft.
						$swapped->post_content = $swaps[ $key ];
						$posts[ $i ]           = $swapped;
					}
				}
				return $posts;
			},
			10,
			2
		);
	}
);

// The drafts are the app's working copies, not pages: keep them out of page lists.
add_action(
	'pre_get_posts',
	static function ( WP_Query $query ): void {
		if ( ! is_admin() || ! $query->is_main_query() || 'page' !== $query->get( 'post_type' ) ) {
			return;
		}
		$query->set( 'meta_query', array_merge( (array) $query->get( 'meta_query' ), [ [ 'key' => BLICKS_DESIGN_PART_META, 'compare' => 'NOT EXISTS' ] ] ) );
	}
);
add_filter(
	'rest_page_query',
	static function ( array $args, WP_REST_Request $request ): array {
		if ( ! empty( $request['include'] ) ) {
			return $args;
		}
		$args['meta_query']   = (array) ( $args['meta_query'] ?? [] );
		$args['meta_query'][] = [
			'key'     => BLICKS_DESIGN_PART_META,
			'compare' => 'NOT EXISTS',
		];
		return $args;
	},
	10,
	2
);
