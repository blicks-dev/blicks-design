import { useEffect, useRef, useState } from 'preact/hooks';
import type { VariantOption, VariantSet } from '../shared/types';
import { Icon } from './icons';

// Each take is drawn as a desktop page and shrunk to fit, so the columns compare like with like.
const PAGE_WIDTH = 1280;

/** A page at desktop width, scaled down to the room it has. */
function Scaled( { src, title }: { src: string; title: string } ) {
	const box = useRef<HTMLDivElement>( null );
	const [ size, setSize ] = useState( { w: 0, h: 0 } );
	useEffect( () => {
		const el = box.current;
		if ( ! el ) {
			return;
		}
		const measure = () => setSize( { w: el.clientWidth, h: el.clientHeight } );
		measure();
		const watch = new ResizeObserver( measure );
		watch.observe( el );
		return () => watch.disconnect();
	}, [] );
	const scale = size.w ? Math.min( 1, size.w / PAGE_WIDTH ) : 1;
	return (
		<div ref={ box } class="bd-variant-page">
			{ size.w > 0 && (
				<iframe title={ title } src={ src }
					style={ { width: `${ size.w / scale }px`, height: `${ size.h / scale }px`, transform: `scale(${ scale })` } } />
			) }
		</div>
	);
}

function Column( props: { option: VariantOption; busy: boolean; keeping: boolean; alone: boolean; onKeep: () => void; onFocus: () => void } ) {
	const { option } = props;
	const name = `Variant ${ option.n }`;
	return (
		<article class="bd-variant" aria-label={ name }>
			<header class="bd-variant-head">
				<button class="bd-btn is-quiet is-sm" title={ props.alone ? 'Show all variants' : 'Look at this one alone' } onClick={ props.onFocus }>{ name }</button>
				{ 'run' === option.status && <span class="bd-working"><Icon name="progress_activity" small spin />{ option.blockCount ? 'Checking' : 'Building' }</span> }
				<span class="bd-grow" />
				{ 'ok' === option.status && <button class="bd-btn is-sm" disabled={ props.busy } onClick={ props.onKeep }>{ props.keeping ? <Icon name="progress_activity" small spin /> : <Icon name="check" small /> }{ props.keeping ? 'Putting it on the page' : 'Keep this' }</button> }
			</header>
			{ 'ok' === option.status && option.previewUrl && <Scaled src={ option.previewUrl } title={ name } /> }
			{ 'ok' === option.status && ! option.previewUrl && <p class="bd-variant-note">Built ({ option.blockCount } blocks), but this site has no inline preview to show it with.</p> }
			{ 'run' === option.status && <p class="bd-variant-note">A private copy of the page is being rebuilt. The page itself is untouched.</p> }
			{ 'err' === option.status && <p class="bd-variant-note is-err">{ option.note }</p> }
			{ 'ok' === option.status && option.note && <p class="bd-variant-foot" title={ option.note }>{ option.note }</p> }
		</article>
	);
}

/** The takes on one request, side by side, until the author keeps one or discards them all. */
export function Variants( props: { set: VariantSet; busy: boolean; keeping: number; onKeep: ( n: number ) => void; onDiscard: () => void } ) {
	const [ focus, setFocus ] = useState( 0 );
	const shown = focus ? props.set.options.filter( ( o ) => o.n === focus ) : props.set.options;
	return (
		<div class="bd-variants">
			<div class="bd-variants-row" style={ { '--cols': shown.length } }>
				{ shown.map( ( option ) => (
					<Column key={ option.n } option={ option } busy={ props.busy } keeping={ props.keeping === option.n } alone={ focus === option.n }
						onKeep={ () => props.onKeep( option.n ) } onFocus={ () => setFocus( focus === option.n ? 0 : option.n ) } />
				) ) }
			</div>
		</div>
	);
}
