import { siteWide, type ChatItem, type Session } from '../shared/types';

/**
 * How much one model call may re-read before the conversation is closed and a fresh one started.
 * The rules, the catalog and the tools are about 70,000 tokens on their own; the rest is history —
 * layouts read, screenshots looked at, pages written — and it is read again on every call. A
 * small edit to a 62-block page adds about 12,000, so this leaves room for ten or so of those
 * between one fresh start and the next.
 */
export const FRESH_OVER = 200_000;

const EACH = 500;
const KEPT = 12;
const cut = ( text: string ) => {
	const flat = text.replace( /\s+/g, ' ' ).trim();
	return flat.length > EACH ? `${ flat.slice( 0, EACH ) }…` : flat;
};

/**
 * What a fresh conversation is told about the one before it: what the author asked for and what
 * the agent said it did, newest last. The page itself is not described — the agent reads it.
 */
export function recap( items: ChatItem[] ): string {
	const said = items.filter( ( i ) => ( 'user' === i.kind || 'assistant' === i.kind ) && i.text.trim() );
	if ( 0 === said.length ) {
		return '';
	}
	const files = [ ...new Set( items.flatMap( ( i ) => ( 'user' === i.kind ? i.attachments ?? [] : [] ) ) ) ];
	const left = said.length - KEPT;
	return [
		'This continues an earlier conversation about the same page. That conversation was closed to keep replies fast, so you do not have it: what follows is all that carries over. The page is as it was saved — read it again (blicks-get-post-layout, or content-get on a Blicks Connect site) before changing anything, and do not rebuild what is already there.',
		left > 0 ? `(${ left } earlier message${ 1 === left ? '' : 's' } left out.)` : '',
		...said.slice( -KEPT ).map( ( i ) => `${ 'user' === i.kind ? 'Author' : 'You' }: ${ cut( ( i as { text: string } ).text ) }` ),
		files.length ? `Files the author attached earlier are still in the working folder: ${ files.slice( -12 ).join( ', ' ) }. Read one only if this message needs it.` : '',
		'The author\'s new message:',
	].filter( Boolean ).join( '\n\n' );
}

/**
 * What a sub-task's first message carries from the chat it was started from: what was asked and
 * done there, so the style stays the same across the page and the header, say.
 */
export function handover( parent: Session ): string {
	const said = parent.items.filter( ( i ) => ( 'user' === i.kind || 'assistant' === i.kind ) && i.text.trim() ).slice( -8 );
	const what = siteWide( parent ) ? ( 'templates' === parent.restBase ? 'a template' : 'a header or footer' ) : 'a page';
	return [
		`This chat is a sub-task of another chat on the same site, about ${ what }: "${ parent.title }" (post ${ parent.postId }). You do not have that conversation; what follows is what carries over. Keep to what was decided there (colours, fonts, spacing, tone) so the two match. Read your own post before changing it.`,
		...said.map( ( i ) => `${ 'user' === i.kind ? 'Author' : 'You, there' }: ${ cut( ( i as { text: string } ).text ) }` ),
		'The sub-task:',
	].join( '\n\n' );
}
