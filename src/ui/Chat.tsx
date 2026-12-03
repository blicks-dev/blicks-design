import { useEffect, useRef, useState } from 'preact/hooks';
import type { ChatItem } from '../shared/types';
import { fileToBase64 } from './api';

function Item( { item }: { item: ChatItem } ) {
	if ( 'tool' === item.kind ) {
		return (
			<div class={ `bc-chip is-${ item.status }` } title={ item.detail }>
				<span class="bc-dot" />
				{ item.name }{ item.summary ? ` → ${ item.summary }` : 'run' === item.status ? '…' : '' }
			</div>
		);
	}
	if ( 'error' === item.kind ) {
		return <div class="bc-msg is-error">{ item.text }</div>;
	}
	return (
		<div class={ `bc-msg is-${ item.kind }` }>
			{ item.text }
			{ 'user' === item.kind && item.attachments?.map( ( a ) => <span class="bc-tag">{ a.replace( 'attachments/', '' ) }</span> ) }
		</div>
	);
}

export function Chat( props: {
	items: ChatItem[];
	streaming: string;
	running: boolean;
	startedAt: number;
	onSend: ( text: string, files: { name: string; data: string }[] ) => Promise<void>;
	onStop: () => void;
} ) {
	const [ text, setText ] = useState( '' );
	const [ files, setFiles ] = useState<File[]>( [] );
	const [ error, setError ] = useState( '' );
	const [ now, setNow ] = useState( Date.now() );
	const end = useRef<HTMLDivElement>( null );
	const picker = useRef<HTMLInputElement>( null );

	useEffect( () => end.current?.scrollIntoView( { block: 'end' } ), [ props.items.length, props.streaming ] );
	useEffect( () => {
		if ( ! props.running ) {
			return;
		}
		const timer = setInterval( () => setNow( Date.now() ), 1000 );
		return () => clearInterval( timer );
	}, [ props.running ] );

	const send = async () => {
		if ( ! text.trim() || props.running ) {
			return;
		}
		setError( '' );
		try {
			await props.onSend( text, await Promise.all( files.map( fileToBase64 ) ) );
			setText( '' );
			setFiles( [] );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
	};

	return (
		<section class="bc-chat" aria-label="Chat">
			<div class="bc-msgs">
				{ 0 === props.items.length && ! props.streaming && (
					<p class="bc-empty">Describe the page you want, or attach a mock-up or screenshot.</p>
				) }
				{ props.items.map( ( item ) => <Item item={ item } /> ) }
				{ props.streaming && <div class="bc-msg is-assistant is-streaming">{ props.streaming }</div> }
				{ props.running && <div class="bc-working">Working… { Math.max( 0, Math.round( ( now - props.startedAt ) / 1000 ) ) }s</div> }
				<div ref={ end } />
			</div>
			<div class="bc-composer">
				{ files.length > 0 && (
					<div class="bc-row">
						{ files.map( ( f, i ) => (
							<button class="bc-tag" title="Remove" onClick={ () => setFiles( files.filter( ( _, j ) => j !== i ) ) }>{ f.name } ✕</button>
						) ) }
					</div>
				) }
				<textarea value={ text } placeholder="Describe a change…" aria-label="Message"
					onInput={ ( e ) => setText( ( e.target as HTMLTextAreaElement ).value ) }
					onKeyDown={ ( e ) => {
						if ( 'Enter' === e.key && ( e.metaKey || e.ctrlKey ) ) {
							e.preventDefault();
							void send();
						}
					} } />
				{ error && <p class="bc-error">{ error }</p> }
				<div class="bc-row">
					<input ref={ picker } type="file" accept="image/*,.html,.json,.css,.md,.txt" multiple hidden
						onChange={ ( e ) => {
							const input = e.target as HTMLInputElement;
							setFiles( [ ...files, ...Array.from( input.files ?? [] ) ] );
							input.value = '';
						} } />
					<button onClick={ () => picker.current?.click() }>Attach</button>
					<span class="bc-grow" />
					{ props.running
						? <button class="dan" onClick={ props.onStop }>Stop</button>
						: <button class="pri" disabled={ ! text.trim() } onClick={ () => void send() }>Send</button> }
				</div>
			</div>
		</section>
	);
}
