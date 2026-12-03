<?php
// Checks the preview helper's token maths without WordPress: `php test/preview-token.php`.
define( 'ABSPATH', __DIR__ );
function add_action(): void {}
require __DIR__ . '/../wp/mu-plugins/blicks-design-preview.php';

$key = 'k';
$now = 1000000;
$good = blicks_design_preview_sign( 7, $now + 600, $key );
$cases = [
	'a fresh token opens its post' => true === blicks_design_preview_check( $good, 7, $key, $now ),
	'not another post' => false === blicks_design_preview_check( $good, 8, $key, $now ),
	'not after it expires' => false === blicks_design_preview_check( $good, 7, $key, $now + 601 ),
	'not with another key' => false === blicks_design_preview_check( $good, 7, 'other', $now ),
	'not with an expiry pushed out' => false === blicks_design_preview_check( blicks_design_preview_sign( 7, $now + 99999, $key ), 7, $key, $now ),
	'not a malformed token' => false === blicks_design_preview_check( 'abc', 7, $key, $now ),
	'not an edited expiry' => false === blicks_design_preview_check( ( $now + 700 ) . substr( $good, strpos( $good, '.' ) ), 7, $key, $now ),
];
$failed = array_keys( array_filter( $cases, static fn ( $ok ) => ! $ok ) );
foreach ( $cases as $name => $ok ) {
	echo ( $ok ? 'ok   ' : 'FAIL ' ) . $name . "\n";
}
exit( $failed ? 1 : 0 );
