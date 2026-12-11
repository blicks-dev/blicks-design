<?php
/**
 * Plugin Name: Blicks Design lock helper
 * Description: Marks a post as being worked on by the private Blicks Design app, and tells anyone who opens it in the block editor meanwhile. Private tooling — not part of Blicks.
 * Version: 0.1.0
 *
 * Loaded by the app's bundled sandbox only. Real sites connect through Blicks Connect instead.
 *
 * WordPress's own post lock (`_edit_lock`) is ignored for the user who holds it, and the app often
 * signs in as the same account the author uses. So the app's turn is marked separately, in
 * `_blicks_design_lock`, and the block editor shows a notice and holds saving while it is fresh.
 * Core's lock is taken too when it is free, so other accounts get WordPress's usual dialog.
 *
 * @license GPL-2.0-or-later
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const BLICKS_DESIGN_LOCK_META = '_blicks_design_lock';
/** A lock the app stops refreshing (it quit mid-turn) lapses after this. */
const BLICKS_DESIGN_LOCK_TTL = 180;

/** The app's mark on a post while it is fresh, or null. */
function blicks_design_lock_mark( int $post_id ): ?array {
	$mark = get_post_meta( $post_id, BLICKS_DESIGN_LOCK_META, true );
	return is_array( $mark ) && (int) ( $mark['until'] ?? 0 ) > time() ? $mark : null;
}

/**
 * Who has the post open in the editor right now, by core's lock — unless the lock is the one the
 * app wrote itself.
 */
function blicks_design_lock_editor( int $post_id, ?array $mark ): ?array {
	$raw = (string) get_post_meta( $post_id, '_edit_lock', true );
	$parts = explode( ':', $raw );
	if ( 2 !== count( $parts ) || ( $mark && ( $mark['edit_lock'] ?? '' ) === $raw ) ) {
		return null;
	}
	$age = time() - (int) $parts[0];
	/** This filter is documented in wp-admin/includes/post.php */
	$window = (int) apply_filters( 'wp_check_post_lock_window', 150 );
	$user = get_userdata( (int) $parts[1] );
	if ( $age > $window || ! $user ) {
		return null;
	}
	return [
		'user'    => $user->display_name,
		'self'    => get_current_user_id() === $user->ID,
		'seconds' => max( 0, $age ),
	];
}

/** The answer every route gives: is the app's mark on, and is someone in the editor. */
function blicks_design_lock_state( int $post_id ): array {
	$mark = blicks_design_lock_mark( $post_id );
	return [
		'held'   => null !== $mark,
		'until'  => $mark ? gmdate( 'c', (int) $mark['until'] ) : null,
		'editor' => blicks_design_lock_editor( $post_id, $mark ),
	];
}

/** Take or refresh the mark. Core's lock too, unless another account's editor holds it. */
function blicks_design_lock_take( int $post_id, string $label ): array {
	$mark = blicks_design_lock_mark( $post_id );
	$editor = blicks_design_lock_editor( $post_id, $mark );
	$edit_lock = $mark['edit_lock'] ?? '';
	if ( ! $editor || $editor['self'] ) {
		// Not wp_set_post_lock(): it writes the same thing, but lives in an admin-only file.
		$edit_lock = time() . ':' . get_current_user_id();
		update_post_meta( $post_id, '_edit_lock', $edit_lock );
	}
	update_post_meta(
		$post_id,
		BLICKS_DESIGN_LOCK_META,
		[
			'by'        => '' !== $label ? $label : 'Blicks Design',
			'user'      => get_current_user_id(),
			'until'     => time() + BLICKS_DESIGN_LOCK_TTL,
			'edit_lock' => $edit_lock,
		]
	);
	// Who was in the editor before the take: afterwards core's lock is the app's own.
	return array_merge( blicks_design_lock_state( $post_id ), [ 'editor' => $editor ] );
}

/** Lift the mark, and core's lock when it is still the one the app wrote. */
function blicks_design_lock_release( int $post_id ): array {
	$mark = get_post_meta( $post_id, BLICKS_DESIGN_LOCK_META, true );
	if ( is_array( $mark ) && '' !== ( $mark['edit_lock'] ?? '' ) && get_post_meta( $post_id, '_edit_lock', true ) === $mark['edit_lock'] ) {
		delete_post_meta( $post_id, '_edit_lock' );
	}
	delete_post_meta( $post_id, BLICKS_DESIGN_LOCK_META );
	return blicks_design_lock_state( $post_id );
}

add_action(
	'rest_api_init',
	static function (): void {
		register_rest_route(
			'blicks-design/v1',
			'/lock/(?P<id>\d+)',
			[
				'methods'             => 'GET, POST, DELETE',
				'permission_callback' => static fn ( WP_REST_Request $request ): bool => current_user_can( 'edit_post', (int) $request['id'] ),
				'callback'            => static function ( WP_REST_Request $request ) {
					$id = (int) $request['id'];
					if ( ! get_post( $id ) ) {
						return new WP_Error( 'blicks_design_no_post', 'No such post.', [ 'status' => 404 ] );
					}
					switch ( $request->get_method() ) {
						case 'POST':
							return blicks_design_lock_take( $id, sanitize_text_field( (string) $request->get_param( 'by' ) ) );
						case 'DELETE':
							return blicks_design_lock_release( $id );
						default:
							return blicks_design_lock_state( $id );
					}
				},
			]
		);
	}
);

// The editor asks on each heartbeat whether the app is still at work on the post it shows.
add_filter(
	'heartbeat_received',
	static function ( array $response, array $data ): array {
		$id = (int) ( $data['blicks_design_lock'] ?? 0 );
		if ( $id > 0 && current_user_can( 'edit_post', $id ) ) {
			$mark = blicks_design_lock_mark( $id );
			$response['blicks_design_lock'] = $mark ? [ 'by' => (string) $mark['by'] ] : false;
		}
		return $response;
	},
	10,
	2
);

add_action(
	'enqueue_block_editor_assets',
	static function (): void {
		$screen = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
		$post = get_post();
		if ( ! $screen || 'post' !== $screen->base || ! $post ) {
			return;
		}
		$mark = blicks_design_lock_mark( $post->ID );
		wp_enqueue_script( 'heartbeat' );
		wp_add_inline_script(
			'wp-edit-post',
			'window.blicksDesignLock = ' . wp_json_encode(
				[
					'post' => $post->ID,
					'by'   => $mark ? (string) $mark['by'] : '',
				]
			) . ';' . <<<'JS'
( function () {
	var state = window.blicksDesignLock, held = false, wasHeld = false, overridden = false;
	var notices = function () { return wp.data.dispatch( 'core/notices' ); };
	var editor = function () { return wp.data.dispatch( 'core/editor' ); };
	function hold( by ) {
		held = wasHeld = true;
		if ( overridden ) { return; }
		editor().lockPostSaving( 'blicks-design-lock' );
		notices().createWarningNotice( by + ' is working on this page. Saving here now would overwrite its changes, so saving is paused until it finishes.', {
			id: 'blicks-design-lock', isDismissible: false,
			actions: [ { label: 'Edit anyway', onClick: function () {
				overridden = true;
				editor().unlockPostSaving( 'blicks-design-lock' );
				notices().removeNotice( 'blicks-design-lock' );
			} } ]
		} );
	}
	function free() {
		held = false;
		editor().unlockPostSaving( 'blicks-design-lock' );
		notices().removeNotice( 'blicks-design-lock' );
		if ( wasHeld ) {
			wasHeld = false;
			notices().createInfoNotice( 'Finished. Reload to see the latest version.', {
				id: 'blicks-design-lock-done',
				actions: [ { label: 'Reload', onClick: function () { window.location.reload(); } } ]
			} );
		}
	}
	wp.domReady( function () {
		if ( state.by ) { hold( state.by ); }
		jQuery( document ).on( 'heartbeat-send', function ( e, data ) { data.blicks_design_lock = state.post; } );
		jQuery( document ).on( 'heartbeat-tick', function ( e, data ) {
			if ( ! ( 'blicks_design_lock' in data ) ) { return; }
			if ( data.blicks_design_lock && ! held ) { overridden = false; hold( data.blicks_design_lock.by ); }
			else if ( ! data.blicks_design_lock && held ) { free(); }
		} );
	} );
} )();
JS
		);
	}
);
