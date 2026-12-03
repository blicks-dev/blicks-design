<?php
/**
 * Plugin Name: Blicks Design picker
 * Description: Lets the private Blicks Design app ask which Blicks block was clicked in its preview pane. Private tooling — not part of Blicks.
 * Version: 0.1.0
 *
 * Install: the app's own sandbox loads it by itself. On another site, copy this file into
 * wp-content/mu-plugins/.
 *
 * It prints one small script on a page opened through a draft preview link (and on every page of
 * the app's sandbox). The script does nothing by itself: it answers only the window that frames
 * the page, only when that window is on this computer (127.0.0.1, localhost or [::1]), and all it
 * ever says is which block was clicked — the block's id, its kind and the first words in it.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action(
	'wp_footer',
	static function (): void {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- only checks that a preview link is in use.
		if ( ! defined( 'BLICKS_DESIGN_SANDBOX' ) && ! isset( $_GET['blicks_preview'] ) && ! isset( $_GET['blicks_design_preview'] ) ) {
			return;
		}
		$script = <<<'JS'
(function () {
	if (window.parent === window) { return; }
	var APP = 'blicks-design', FRAME = 'blicks-design-frame';
	var LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
	var ID = /^bl-([0-9a-f]{8})$/;
	var origin = '', on = false, box = null, tag = null, current = null;

	function say(type, ref) {
		if (origin) { window.parent.postMessage({ source: FRAME, type: type, ref: ref || null }, origin); }
	}
	function idOf(el) {
		for (var i = 0; i < el.classList.length; i++) {
			var m = ID.exec(el.classList[i]);
			if (m) { return m[1]; }
		}
		return '';
	}
	function blockAt(node) {
		for (var el = node; el && el.nodeType === 1; el = el.parentElement) {
			if (idOf(el)) { return el; }
		}
		return null;
	}
	function describe(el) {
		var id = idOf(el), kind = '';
		for (var i = 0; i < el.classList.length; i++) {
			var c = el.classList[i];
			if (0 === c.indexOf('bl-') && !ID.test(c) && /^bl-[a-z][a-z0-9-]*$/.test(c)) { kind = c.slice(3); break; }
		}
		var text = (el.innerText || el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
		if (!text) {
			var img = el.querySelector('img[alt]');
			text = img ? img.getAttribute('alt') : '';
		}
		return { id: id, block: kind, text: text.slice(0, 120) };
	}
	function draw(el) {
		current = el;
		if (!el) { box.style.display = 'none'; return; }
		var r = el.getBoundingClientRect();
		box.style.display = 'block';
		box.style.left = r.left + 'px';
		box.style.top = r.top + 'px';
		box.style.width = r.width + 'px';
		box.style.height = r.height + 'px';
		tag.textContent = describe(el).block || 'block';
		tag.style.top = r.top < 22 ? '2px' : '-20px';
	}
	function move(e) { draw(blockAt(e.target)); }
	function redraw() { if (current) { draw(current); } }
	function click(e) {
		e.preventDefault();
		e.stopPropagation();
		e.stopImmediatePropagation();
		var el = blockAt(e.target);
		if (!el) { return; }
		var ref = describe(el);
		stop();
		say('picked', ref);
	}
	function key(e) {
		if ('Escape' === e.key) { stop(); say('cancelled'); }
	}
	function start() {
		if (on) { return; }
		on = true;
		box = document.createElement('div');
		box.style.cssText = 'position:fixed;z-index:2147483647;display:none;pointer-events:none;box-sizing:border-box;border:2px solid #002bff;border-radius:4px;background:rgba(0,43,255,.08)';
		tag = document.createElement('span');
		tag.style.cssText = 'position:absolute;left:-2px;padding:1px 6px;border-radius:4px;background:#002bff;color:#fff;font:500 11px/16px ui-monospace,Menlo,monospace;white-space:nowrap';
		box.appendChild(tag);
		document.documentElement.appendChild(box);
		document.documentElement.style.cursor = 'crosshair';
		document.addEventListener('mousemove', move, true);
		document.addEventListener('click', click, true);
		document.addEventListener('keydown', key, true);
		window.addEventListener('scroll', redraw, true);
	}
	function stop() {
		if (!on) { return; }
		on = false;
		current = null;
		document.removeEventListener('mousemove', move, true);
		document.removeEventListener('click', click, true);
		document.removeEventListener('keydown', key, true);
		window.removeEventListener('scroll', redraw, true);
		document.documentElement.style.cursor = '';
		if (box) { box.remove(); box = null; }
	}
	window.addEventListener('message', function (e) {
		var d = e.data;
		if (e.source !== window.parent || !LOCAL.test(e.origin) || !d || APP !== d.source) { return; }
		origin = e.origin;
		if ('hello' === d.type) { say('ready'); }
		if ('pick' === d.type) { start(); }
		if ('cancel' === d.type) { stop(); }
	});
})();
JS;
		wp_print_inline_script_tag( $script, [ 'id' => 'blicks-design-picker' ] );
	},
	99
);
