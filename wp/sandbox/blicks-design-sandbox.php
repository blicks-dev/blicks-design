<?php
/**
 * Plugin Name: Blicks Design sandbox
 * Description: Only ever loaded inside Blicks Design's own bundled WordPress (never on a real site). Lets the app sign in over plain http on 127.0.0.1 and hands it an application password.
 * Version: 0.1.0
 *
 * @license GPL-2.0-or-later
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// Refuse to do anything outside the sandbox the app boots: the app defines this constant.
if ( ! defined( 'BLICKS_DESIGN_SANDBOX' ) || ! BLICKS_DESIGN_SANDBOX ) {
	return;
}

// Application passwords are off over http unless the environment is local; this site only
// listens on the loopback address.
add_filter( 'wp_is_application_passwords_available', '__return_true' );

// Blicks ships with MCP access off; the app talks to the site through nothing else.
add_action(
	'init',
	static function (): void {
		if ( class_exists( '\\Blicks\\Mcp\\Access' ) && ! \Blicks\Mcp\Access::enabled() ) {
			\Blicks\Mcp\Access::setEnabled( true );
		}
	},
	1
);

/**
 * Makes the app's application password once and leaves it where the app can read it: a file
 * inside the sandbox's own folder on disk, which only this machine's user can open.
 */
add_action(
	'init',
	static function (): void {
		$file = WP_CONTENT_DIR . '/blicks-design-credentials.json';
		if ( file_exists( $file ) ) {
			return;
		}
		$admins = get_users( [ 'role' => 'administrator', 'number' => 1 ] );
		if ( ! $admins ) {
			return;
		}
		$made = WP_Application_Passwords::create_new_application_password( $admins[0]->ID, [ 'name' => 'Blicks Design' ] );
		if ( is_wp_error( $made ) ) {
			return;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- sandbox only.
		file_put_contents( $file, wp_json_encode( [ 'username' => $admins[0]->user_login, 'password' => $made[0] ] ) );
		chmod( $file, 0600 );
	}
);

/**
 * A sign-in link for the sandbox's own admin. The sandbox has no password anyone knows, so the
 * app asks (over REST, as the admin its application password belongs to) for a link that is good
 * for one minute, and opens it — for "Open in editor", and for its own check that every block is
 * valid in the editor.
 */
function blicks_design_sandbox_login_token( int $user_id, int $expires ): string {
	$key = function_exists( 'blicks_design_preview_key' ) ? blicks_design_preview_key() : wp_salt( 'auth' );
	// "login|" keeps a preview token from ever passing as a sign-in token.
	return $expires . '.' . hash_hmac( 'sha256', 'login|' . $user_id . '|' . $expires, $key );
}

add_action(
	'rest_api_init',
	static function (): void {
		register_rest_route(
			'blicks-design/v1',
			'/login',
			[
				'methods' => 'GET',
				'permission_callback' => static fn (): bool => current_user_can( 'manage_options' ),
				'callback' => static function ( WP_REST_Request $request ): array {
					$user = get_current_user_id();
					return [
						'url' => add_query_arg(
							[
								'blicks_design_login' => $user . '.' . blicks_design_sandbox_login_token( $user, time() + 60 ),
								'to' => rawurlencode( (string) $request->get_param( 'to' ) ),
							],
							home_url( '/' )
						),
					];
				},
			]
		);
	}
);

add_action(
	'init',
	static function (): void {
		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- the HMAC is the check.
		if ( empty( $_GET['blicks_design_login'] ) ) {
			return;
		}
		$parts = explode( '.', sanitize_text_field( wp_unslash( $_GET['blicks_design_login'] ) ) );
		$to = isset( $_GET['to'] ) ? sanitize_text_field( rawurldecode( wp_unslash( $_GET['to'] ) ) ) : '';
		// phpcs:enable
		if ( 3 !== count( $parts ) || ! ctype_digit( $parts[0] ) || ! ctype_digit( $parts[1] ) ) {
			return;
		}
		$user = (int) $parts[0];
		$expires = (int) $parts[1];
		if ( $expires < time() || $expires > time() + 60 || ! hash_equals( blicks_design_sandbox_login_token( $user, $expires ), $parts[1] . '.' . $parts[2] ) || ! get_userdata( $user ) ) {
			return;
		}
		wp_set_auth_cookie( $user, false );
		// Only ever into this site's own admin.
		wp_safe_redirect( admin_url( ltrim( preg_replace( '#^/?wp-admin/#', '', $to ), '/' ) ) );
		exit;
	},
	2
);

/*
 * A page the app shows in a frame is shown as a visitor sees it. The app and the sandbox are both
 * on 127.0.0.1, and a browser keys cookies by host, not port: once "Open in WordPress" has signed
 * the browser in here, every frame of the sandbox would carry that sign-in too. The browser marks
 * a frame's requests itself (Sec-Fetch-Dest), so this also holds for links clicked inside one.
 * Draft previews need no sign-in: they open through their own signed link.
 */
add_filter(
	'determine_current_user',
	static function ( $user ) {
		$dest = isset( $_SERVER['HTTP_SEC_FETCH_DEST'] ) ? sanitize_key( wp_unslash( $_SERVER['HTTP_SEC_FETCH_DEST'] ) ) : '';
		if ( 'iframe' !== $dest || is_admin() || wp_doing_ajax() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return $user;
		}
		return 0;
	},
	99
);
