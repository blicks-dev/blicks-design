import type { Site, VariantSet } from '../shared/types';
import { Mcp } from './catalog';
import { refusal } from './send';
import { basicAuth } from './sites';

/** How each variant is told to differ, so three runs do not come back as the same page three times. */
const DIRECTIONS = [
	'the most direct reading of the request: the layout a careful designer would reach for first',
	'a bolder reading: a clearly different structure and emphasis — another arrangement of the same content, stronger contrast in scale',
	'a quieter reading: fewer elements, more space, restraint — say the same thing with less',
];

export const MAX_VARIANTS = 3;

export function variantCount( asked: unknown ): number {
	const n = Math.floor( Number( asked ) );
	return Number.isFinite( n ) ? Math.min( Math.max( n, 2 ), MAX_VARIANTS ) : 2;
}

/** What one variant's agent is asked: the author's request, plus the direction that sets it apart. */
export function variantPrompt( request: string, n: number, of: number ): string {
	return [
		request,
		`You are making variant ${ n } of ${ of } of this request. The author will see all ${ of } side by side and keep one, so each must differ from the others in layout and visual treatment — not in wording alone. Yours is ${ DIRECTIONS[ ( n - 1 ) % DIRECTIONS.length ] }.`,
		'The post you were given is a private copy of the page, made for this variant: write to it as usual. Leave every part of the page the request does not touch exactly as it is, so the variants can be compared. End with one sentence saying what sets this variant apart.',
	].join( '\n\n' );
}

/** The line that tells the chat how a set of variants ended. */
export function variantsSummary( set: VariantSet ): string {
	const ready = set.options.filter( ( o ) => 'ok' === o.status ).length;
	const failed = set.options.length - ready;
	if ( 0 === ready ) {
		return 'None of the variants could be built. Discard them in the preview and try again.';
	}
	return `${ ready } variant${ 1 === ready ? ' is' : 's are' } ready in the preview${ failed ? ` (${ failed } could not be built)` : '' }. Pick the one to keep; the page itself has not changed yet.`;
}

/**
 * Puts a variant's layout on the session's page. It travels as block JSON through the site's own
 * Blicks, the same way the agent writes, so the write is validated and leaves a revision to undo to.
 */
export async function applyVariant( site: Site, password: string, fromPostId: number, toPostId: number ): Promise<{ revisionId: number; blockCount: number }> {
	const mcp = new Mcp( `${ site.url }/wp-json/blicks/mcp`, basicAuth( site.username, password ) );
	await mcp.open();
	const layout = await mcp.call( 'blicks-get-post-layout', { id: fromPostId } );
	const blocks = layout.blocks ?? [];
	if ( 0 === blocks.length ) {
		throw new Error( 'That variant is empty.' );
	}
	const written = await mcp.call( 'blicks-update-post-layout', { id: toPostId, blocks } );
	if ( true !== written.written ) {
		throw new Error( `The page would not take that variant. ${ refusal( written ).join( ' · ' ) }`.slice( 0, 600 ) );
	}
	return { revisionId: Number( written.revisionId ) || 0, blockCount: Number( written.blockCount ) || 0 };
}
