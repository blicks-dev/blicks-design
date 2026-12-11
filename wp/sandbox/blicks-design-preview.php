<?php
/**
 * Plugin Name: Blicks Design preview helper
 * Description: Lets the private Blicks Design app show a draft in its preview pane, through a signed link that lasts 15 minutes and opens one post. Private tooling — not part of Blicks.
 * Version: 0.1.0
 *
 * Loaded by the app's bundled sandbox only. Real sites connect through Blicks Connect instead.
 *
 * A draft only renders for a signed-in user, and a browser will not send the site's login cookie
 * into a frame on another origin. So the app asks this helper (over REST, as a user who can edit
 * the post) for a link carrying an HMAC of the post ID and an expiry, and frames that.
 *
 * @license GPL-2.0-or-later
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const BLICKS_DESIGN_PREVIEW_TTL = 900;

/** The token for one post until one moment: "<expiry>.<hmac>". */
function blicks_design_preview_sign( int $post_id, int $expires, string $key ): string {
	return $expires . '.' . hash_hmac( 'sha256', $post_id . '|' . $expires, $key );
}

/** Whether a token opens this post right now. */
function blicks_design_preview_check( string $token, int $post_id, string $key, int $now ): bool {
	$parts = explode( '.', $token );
	if ( 2 !== count( $parts ) || ! ctype_digit( $parts[0] ) || '' === $key || $post_id < 1 ) {
		return false;
	}
	$expires = (int) $parts[0];
	if ( $expires < $now || $expires > $now + BLICKS_DESIGN_PREVIEW_TTL ) {
		return false;
	}
	return hash_equals( blicks_design_preview_sign( $post_id, $expires, $key ), $token );
}

/** The signing key: made once, stored unautoloaded, never sent anywhere. */
function blicks_design_preview_key(): string {
	$key = (string) get_option( 'blicks_design_preview_key', '' );
	if ( '' === $key ) {
		$key = wp_generate_password( 64, true, true );
		add_option( 'blicks_design_preview_key', $key, '', false );
	}
	return $key;
}

add_action(
	'rest_api_init',
	static function (): void {
		register_rest_route(
			'blicks-design/v1',
			'/preview/(?P<id>\d+)',
			[
				'methods' => 'GET',
				'permission_callback' => static fn ( WP_REST_Request $request ): bool => current_user_can( 'edit_post', (int) $request['id'] ),
				'callback' => static function ( WP_REST_Request $request ) {
					$id = (int) $request['id'];
					$post = get_post( $id );
					if ( ! $post ) {
						return new WP_Error( 'blicks_design_no_post', 'No such post.', [ 'status' => 404 ] );
					}
					$expires = time() + BLICKS_DESIGN_PREVIEW_TTL;
					return [
						'url' => add_query_arg(
							[
								'page' === $post->post_type ? 'page_id' : 'p' => $id,
								'blicks_design_preview' => blicks_design_preview_sign( $id, $expires, blicks_design_preview_key() ),
							],
							home_url( '/' )
						),
						'expires' => $expires,
					];
				},
			]
		);
	}
);

add_action(
	'pre_get_posts',
	static function ( WP_Query $query ): void {
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- the HMAC is the check.
		if ( ! $query->is_main_query() || is_admin() || empty( $_GET['blicks_design_preview'] ) ) {
			return;
		}
		$token = sanitize_text_field( wp_unslash( $_GET['blicks_design_preview'] ) );
		$id = absint( $_GET['page_id'] ?? $_GET['p'] ?? 0 );
		// phpcs:enable
		if ( ! blicks_design_preview_check( $token, $id, blicks_design_preview_key(), time() ) ) {
			return;
		}

		// A short-lived private view: no cache may keep it, no crawler may index it.
		if ( ! defined( 'DONOTCACHEPAGE' ) ) {
			define( 'DONOTCACHEPAGE', true );
		}
		nocache_headers();
		header( 'X-Robots-Tag: noindex, nofollow' );
		add_filter( 'redirect_canonical', '__return_false' );
		add_filter( 'show_admin_bar', '__return_false' );

		// Let this one unpublished post past WordPress's "is this public?" check. `the_posts` runs
		// right after that check and before the query's posts are cached, so the real status goes
		// back there — a persistent object cache must never hold the draft as published.
		add_filter(
			'posts_results',
			static function ( array $posts, WP_Query $q ) use ( $id ): array {
				if ( ! $q->is_main_query() || 1 !== count( $posts ) || $id !== (int) $posts[0]->ID || 'trash' === $posts[0]->post_status ) {
					return $posts;
				}
				$post = $posts[0];
				$status = $post->post_status;
				$post->post_status = 'publish';
				$restore = static function ( array $shown ) use ( $post, $status, &$restore ): array {
					$post->post_status = $status;
					remove_filter( 'the_posts', $restore, PHP_INT_MIN );
					return $shown;
				};
				add_filter( 'the_posts', $restore, PHP_INT_MIN );
				return $posts;
			},
			10,
			2
		);
	}
);
