export const MIN_WIDTH = 280;
export const DEFAULT_WIDTH = 380;

/** The chat column's width, held between a readable minimum and just over half the window. */
export const clampWidth = ( px: number, windowWidth: number ) => Math.round( Math.min( Math.max( px, MIN_WIDTH ), Math.max( MIN_WIDTH, Math.min( 720, windowWidth * 0.6 ) ) ) );
