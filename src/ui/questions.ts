import type { PageRow } from '../shared/types';
import type { SymbolName } from './symbols.gen';

/** The get-started questions, their answers, and the first message they add up to. No DOM here, so tests can load it. */

export type Goal = 'new' | 'edit' | 'part' | 'ideas';
export type Choice = { id: string; label: string; text: string };
export type Answers = { goal?: Goal; kind?: Choice; who?: string; feel?: Choice; target?: PageRow; change?: Choice };

export const GOALS: { id: Goal; label: string; hint: string; icon: SymbolName }[] = [
	{ id: 'new', label: 'Build a new page', hint: 'From a short description', icon: 'add' },
	{ id: 'edit', label: 'Improve a page', hint: 'One the site already has', icon: 'edit_square' },
	{ id: 'part', label: 'Header or footer', hint: 'Shown on every page', icon: 'view_column' },
	{ id: 'ideas', label: 'Suggest what to build', hint: 'The agent looks at the site first', icon: 'forum' },
];

export const KINDS: Choice[] = [
	{ id: 'landing', label: 'Landing page', text: 'A landing page' },
	{ id: 'about', label: 'About', text: 'An about page that tells the story' },
	{ id: 'services', label: 'Services', text: 'A services page' },
	{ id: 'pricing', label: 'Pricing', text: 'A pricing page with three plans' },
	{ id: 'contact', label: 'Contact', text: 'A contact page with a short intro, a form and the opening hours' },
];

export const FEELS: Choice[] = [
	{ id: 'match', label: 'Match my site', text: 'Use the colours, fonts and style the rest of the site already has.' },
	{ id: 'warm', label: 'Warm and simple', text: 'Make it feel warm and simple.' },
	{ id: 'bold', label: 'Bold and modern', text: 'Make it feel bold and modern, with large type.' },
	{ id: 'calm', label: 'Calm and minimal', text: 'Keep it calm and minimal, with plenty of space.' },
	{ id: 'playful', label: 'Playful', text: 'Make it playful and colourful.' },
];

export const PAGE_CHANGES: Choice[] = [
	{ id: 'design', label: 'Refresh the design', text: 'Refresh the design: better spacing, hierarchy and images. Keep the content.' },
	{ id: 'words', label: 'Rewrite the wording', text: 'Rewrite the wording so it is clearer and shorter. Keep the layout.' },
	{ id: 'section', label: 'Add a section', text: 'Suggest one section this page is missing and add it.' },
	{ id: 'phones', label: 'Fix it on phones', text: 'Make it work well on phones: stacking, sizes and spacing.' },
];

export const PART_CHANGES: Choice[] = [
	{ id: 'clean', label: 'Clean it up', text: 'Clean it up: tidy the spacing and alignment, and keep what it links to.' },
	{ id: 'cta', label: 'Add a button', text: 'Add a clear call-to-action button that stands out from the links.' },
	{ id: 'match', label: 'Match my pages', text: 'Make it match the colours, fonts and style of the pages.' },
	{ id: 'phones', label: 'Fix it on phones', text: 'Make it work well on phones.' },
];

/** The first message the answers add up to, or '' while a question is still open. */
export function compose( a: Answers, siteName: string ): string {
	if ( 'ideas' === a.goal ) {
		return `Look at ${ siteName }: its pages, colours and fonts. Suggest three pages worth building next, each with a one-line reason, and ask me which one to start. Do not build anything yet.`;
	}
	if ( 'new' === a.goal && a.kind && a.who !== undefined && a.feel ) {
		const who = a.who.trim().replace( /[.\s]+$/, '' );
		return `${ a.kind.text }${ who ? ` for ${ who }` : '' }. ${ a.feel.text }`;
	}
	if ( ( 'edit' === a.goal || 'part' === a.goal ) && a.target && a.change ) {
		return a.change.text;
	}
	return '';
}
