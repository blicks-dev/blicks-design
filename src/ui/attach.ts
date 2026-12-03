import { fileToBase64 } from './api';
import { MAX_SIDE, sliceName, slicePlan } from './slices';

type Sent = { name: string; data: string };

/**
 * A file as it is sent: itself, and for a tall picture also its pieces, cut here in the browser.
 * Anything that cannot be read as a picture goes as it is.
 */
export async function prepare( file: File ): Promise<Sent[]> {
	const whole = await fileToBase64( file );
	if ( ! /^image\/(png|jpeg|webp)$/.test( file.type ) ) {
		return [ whole ];
	}
	try {
		const picture = await createImageBitmap( file );
		const plan = slicePlan( picture.width, picture.height );
		const scale = Math.min( 1, MAX_SIDE / picture.width );
		const pieces = plan.map( ( slice, i ) => {
			const canvas = document.createElement( 'canvas' );
			canvas.width = Math.round( picture.width * scale );
			canvas.height = Math.round( slice.h * scale );
			canvas.getContext( '2d' )?.drawImage( picture, 0, slice.y, picture.width, slice.h, 0, 0, canvas.width, canvas.height );
			return { name: sliceName( file.name, i + 1, plan.length ), data: canvas.toDataURL( 'image/jpeg', 0.9 ).split( ',' )[ 1 ] ?? '' };
		} );
		picture.close();
		return [ whole, ...pieces ];
	} catch {
		return [ whole ];
	}
}
