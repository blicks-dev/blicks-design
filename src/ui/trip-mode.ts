import type { TripTemplates } from '../shared/types';
import type { StartInput } from './Starter';

/** What a new chat works on: a page (new or existing), or a trip template previewed with one trip. */
export type Mode = 'page' | 'template';

/** The picks made in Trip template mode: a template id and a trip id, '' for none yet. */
export type TemplatePicks = { template: string; trip: string };

/** The first template and trip, once the site has said what it offers. */
export const firstPicks = ( found: TripTemplates | null ): TemplatePicks => ( {
	template: found?.templates[ 0 ]?.id ?? '',
	trip: String( found?.trips[ 0 ]?.id ?? '' ),
} );

/** The session to start for Trip template mode, or why it cannot start yet. */
export function templateStart( found: TripTemplates | null, picks: TemplatePicks ): { input: StartInput } | { error: string } {
	if ( ! found ) {
		return { error: 'Still asking the site for its trip templates.' };
	}
	const template = found.templates.find( ( t ) => t.id === picks.template );
	const trip = found.trips.find( ( t ) => String( t.id ) === picks.trip );
	if ( ! template || ! trip ) {
		return { error: found.error ?? 'Pick a template and a trip to preview it with.' };
	}
	return { input: { restBase: 'templates', restId: template.id, title: template.title, previewWith: trip.id } };
}
