(() => {
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const $ = (s, r = document) => r.querySelector(s);
	const $$ = (s, r = document) => [...r.querySelectorAll(s)];

	// Nav glass once the page scrolls.
	const nav = $('#nav');
	const onScroll = () => nav.classList.toggle('scrolled', scrollY > 8);
	addEventListener('scroll', onScroll, { passive: true });
	onScroll();

	// Fade things in as they enter.
	const io = new IntersectionObserver((es) => es.forEach((e) => {
		if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
	}), { threshold: 0.12 });
	$$('.reveal').forEach((el) => (still ? el.classList.add('in') : io.observe(el)));

	// Hero demo: one loop of ask, build, check, point and refine.
	const d = Object.fromEntries($$('[data-demo]').map((el) => [el.dataset.demo, el]));
	const phases = $$('.phases li');
	const set = (el, cls, on) => el && el.classList.toggle(cls, on);
	const render = (t) => {
		set(d.m1, 'off', t < 1);
		set(d.dots, 'gone', !(t === 2 || t === 3));
		set(d.m2, 'off', t < 7);
		set(d.s1, 'off', t < 4); set(d.s2, 'off', t < 5); set(d.s3, 'off', t < 6);
		set(d.chk, 'off', t < 9);
		set(d.m3, 'off', t < 11);
		set(d.empty, 'off', t >= 3);
		set(d.b1, 'off', t < 3);
		set(d.b2, 'off', t < 4); set(d.head, 'off', t < 4); set(d.b3, 'off', t < 5);
		set(d.g1, 'off-pop', t < 5); set(d.g2, 'off-pop', t < 6); set(d.g3, 'off-pop', t < 6);
		set(d.b4, 'off', t < 6);
		set(d.head, 'big', t >= 12);
		const picking = t >= 10 && t < 15;
		set(d.sel, 'off', !picking);
		if (d.sel) d.sel.querySelector('em').textContent = t >= 12 ? 'Heading · 44 / 46' : 'Heading · 32 / 36';
		d.scan.style.opacity = t === 8 || t === 9 ? 1 : 0;
		const [w1, w2, w3] = d.scan.children;
		set(w1, 'ok', t === 9); set(w2, 'ok', t === 9); set(w3, 'ok', t === 9);
		d.cursor.style.left = picking ? '46%' : '82%';
		d.cursor.style.top = picking ? '150px' : '380px';
		d.cursor.style.opacity = t >= 9 ? 1 : 0;
		d.draft.textContent = t === 0 ? 'Build a landing page for a guided Everest…' : t === 10 ? 'Make this bigger and warmer.' : 'Describe a change, or paste a screenshot…';
		const busy = (t >= 3 && t < 8) || t === 11;
		d.status.textContent = busy ? 'Building' : t >= 8 && t < 11 ? 'Checked' : 'Ready';
		set(d.status, 'busy', busy);
		const phase = t < 3 ? 0 : t < 8 ? 1 : t < 10 ? 2 : 3;
		phases.forEach((li, i) => set(li, 'on', i === phase));
	};
	if (d.status) {
		if (still) render(13);
		else {
			let t = 0;
			render(t);
			setInterval(() => { t = t >= 16 ? 0 : t + 1; render(t); }, 1200);
		}
	}

	// Statement: words fill in as it scrolls through the screen.
	const scrub = $('[data-scrub]');
	if (scrub) {
		const hl = new Set((scrub.dataset.hl || 'Describe,build,Point,Publish').split(','));
		scrub.innerHTML = scrub.textContent.trim().split(/\s+/).map((w) => {
			const bare = w.replace(/[^\w]/g, '');
			return `<span class="w${hl.has(bare) ? ' hl' : ''}">${w}</span>`;
		}).join(' ');
		const words = $$('.w', scrub);
		const fill = () => {
			const r = scrub.getBoundingClientRect();
			const vh = innerHeight;
			const p = Math.min(1, Math.max(0, (vh * 0.85 - r.top) / (r.height + vh * 0.35)));
			const n = Math.round(p * words.length);
			words.forEach((w, i) => w.classList.toggle('lit', i < n));
		};
		if (still) words.forEach((w) => w.classList.add('lit'));
		else { addEventListener('scroll', fill, { passive: true }); fill(); }
	}

	// How it works: the step in the middle of the screen drives the sticky card.
	const steps = $$('.how-step');
	const cards = $$('.how-card');
	const pick = (i) => {
		steps.forEach((s, k) => s.classList.toggle('on', k === i));
		cards.forEach((c, k) => c.classList.toggle('on', k === i));
	};
	pick(0);
	const sio = new IntersectionObserver((es) => es.forEach((e) => {
		if (e.isIntersecting) pick(Number(e.target.dataset.step));
	}), { rootMargin: '-45% 0px -45% 0px' });
	steps.forEach((s) => sio.observe(s));

	// What you can make: tabs reshuffle the stacked boards.
	const caps = [
		'A landing page from one sentence, with photos placed and the copy written.',
		'One brief becomes a plan: pages, header, footer, colours and fonts, built together.',
		'Site-wide headers, footers and templates, on sites that use a block theme.',
		'Paste a screenshot and say "build this". It rebuilds it with real blocks.',
		'Two or three versions side by side, each on its own private copy. Keep one.',
	];
	const tabs = $$('.make-tabs button');
	const boards = $$('.board');
	const cap = $('[data-cap]');
	let cur = 0;
	let timer;
	const show = (i) => {
		cur = i;
		tabs.forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
		boards.forEach((b, k) => {
			b.classList.remove('p0', 'p1', 'p2');
			b.classList.add('p' + ((k - i + 3 * 5) % 3));
		});
		cap.textContent = caps[i];
	};
	const auto = () => { clearInterval(timer); if (!still && cap) timer = setInterval(() => show((cur + 1) % tabs.length), 3800); };
	tabs.forEach((b, k) => b.addEventListener('click', () => { show(k); auto(); }));
	if (cap) show(0);
	const mio = new IntersectionObserver(([e]) => (e.isIntersecting ? auto() : clearInterval(timer)), { threshold: 0.3 });
	if ($('.make')) mio.observe($('.make'));

	// Bento tiles play their animation once on phones, where there is no hover.
	if (matchMedia('(hover: none)').matches) {
		const tio = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('play', e.isIntersecting)), { threshold: 0.6 });
		$$('.tile').forEach((t) => tio.observe(t));
	}
})();

// Connect page: a connection's areas change, and the audit log fills.
(() => {
	const segs = [...document.querySelectorAll('.seg')];
	const log = document.querySelector('[data-cx="log"]');
	if (!segs.length || !log) return;
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const place = (seg, i) => {
		const items = [...seg.children];
		const el = items[i];
		items.forEach((x, k) => x.classList.toggle('on', k === i));
		seg.style.setProperty('--x', el.offsetLeft + 'px');
		seg.style.setProperty('--w', el.offsetWidth + 'px');
		seg.classList.toggle('at-off', i === 0);
	};
	// Steps: [area, setting]; then a log line.
	const final = [2, 2, 1, 2];
	const script = [
		[0, 1, 'content-list', true], [0, 2, 'content-create-draft · page 42', true],
		[1, 1, 'site-styles-get', true], [1, 2, 'site-styles-set', true],
		[2, 1, 'menus-get', true], [3, 1, 'media-list', true],
		[3, 2, 'media-upload-from-url', true], [-1, 0, 'content-set-status · refused', false],
		[-1, 0, 'design-update-part · header', true],
	];
	const add = (text, ok) => {
		const li = document.createElement('li');
		li.innerHTML = `<b class="${ok ? '' : 'no'}">${ok ? 'allowed' : 'refused'}</b><span></span>`;
		li.lastChild.textContent = text;
		log.append(li);
		while (log.children.length > 4) log.firstChild.remove();
	};
	const start = () => {
		segs.forEach((s) => place(s, 0));
		log.innerHTML = '';
	};
	if (still) { segs.forEach((s, i) => place(s, final[i])); script.slice(-4).forEach((x) => add(x[2], x[3])); return; }
	start();
	let k = 0;
	setInterval(() => {
		if (k >= script.length + 2) { k = 0; start(); return; }
		const step = script[k++];
		if (!step) return;
		if (step[0] >= 0) place(segs[step[0]], step[1]);
		add(step[2], step[3]);
	}, 1300);
	addEventListener('resize', () => segs.forEach((s) => { const i = [...s.children].findIndex((x) => x.classList.contains('on')); place(s, Math.max(0, i)); }));
})();
