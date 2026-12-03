import { useEffect, useRef, useState } from 'preact/hooks';
import type { ChatItem, PageRef } from '../shared/types';
import { fileToBase64 } from './api';
import { Icon } from './icons';
import { Markdown } from './Markdown';

const MOD = /Mac|iPhone|iPad/.test( navigator.platform ) ? '⌘' : 'Ctrl';

/** "heading · Launch pages your team…" */
const refLabel = ( r: PageRef ) => [ r.block || 'block', r.text.length > 28 ? `${ r.text.slice( 0, 28 ) }…` : r.text ].filter( Boolean ).join( ' · ' );

function Item( { item }: { item: ChatItem } ) {
	if ( 'tool' === item.kind ) {
		return (
			<div class={ `bd-chip is-${ item.status }` } title={ item.detail }>
				{ 'run' === item.status
					? <Icon name="progress_activity" small spin />
					: <Icon name={ 'ok' === item.status ? 'check' : 'error' } small /> }
				<span>{ item.name }{ item.summary ? ` → ${ item.summary }` : '' }</span>
			</div>
		);
	}
	if ( 'error' === item.kind ) {
		return <div class="bd-msg is-error">{ item.text }</div>;
	}
	if ( 'assistant' === item.kind ) {
		return <div class="bd-msg is-assistant"><Markdown source={ item.text } /></div>;
	}
	return (
		<div class="bd-msg is-user">
			{ item.text }
			{ ( item.attachments?.length || item.refs?.length || item.variants ) ? (
				<div class="bd-files">
					{ item.variants && <span class="bd-badge"><Icon name="view_column" />{ item.variants } variants</span> }
					{ item.refs?.map( ( r ) => <span class="bd-badge" title={ r.text }><Icon name="arrow_selector_tool" />{ refLabel( r ) }</span> ) }
					{ item.attachments?.map( ( a ) => <span class="bd-badge"><Icon name="attach_file" />{ a.replace( 'attachments/', '' ) }</span> ) }
				</div>
			) : null }
		</div>
	);
}

export function Chat( props: {
	items: ChatItem[];
	streaming: string;
	running: boolean;
	startedAt: number;
	refs: PageRef[];
	onRemoveRef: ( id: string ) => void;
	onSend: ( text: string, files: { name: string; data: string }[], takes: number ) => Promise<void>;
	/** Variants are waiting in the preview: the next message has to wait for a choice. */
	choosing: boolean;
	/** A header, footer or template: no private copies, so no variants. */
	single?: boolean;
	onStop: () => void;
} ) {
	const [ text, setText ] = useState( '' );
	const [ files, setFiles ] = useState<File[]>( [] );
	const [ error, setError ] = useState( '' );
	const [ takes, setTakes ] = useState( 1 );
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
		if ( ! text.trim() || props.running || props.choosing ) {
			return;
		}
		if ( ! props.single && takes > 1 && files.length ) {
			setError( 'Attachments are not carried into variants yet. Remove them, or send one version.' );
			return;
		}
		setError( '' );
		try {
			await props.onSend( text, await Promise.all( files.map( fileToBase64 ) ), props.single ? 1 : takes );
			setText( '' );
			setFiles( [] );
			setTakes( 1 );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
	};

	return (
		<div class="bd-chat">
			<div class="bd-msgs">
				{ 0 === props.items.length && ! props.streaming && (
					<p class="bd-empty">Describe the page you want, or attach a mock-up or screenshot.</p>
				) }
				{ props.items.map( ( item ) => <Item item={ item } /> ) }
				{ props.streaming && <div class="bd-msg is-assistant"><Markdown source={ props.streaming } /></div> }
				{ props.running && (
					<div class="bd-working" role="status">
						<Icon name="progress_activity" small spin />
						Working · { Math.max( 0, Math.round( ( now - props.startedAt ) / 1000 ) ) }s
					</div>
				) }
				<div ref={ end } />
			</div>
			<div class="bd-composer">
				{ ( files.length > 0 || props.refs.length > 0 ) && (
					<div class="bd-composer-files">
						{ props.refs.map( ( r ) => (
							<button class="bd-badge" title={ `Stop pointing at this ${ r.block || 'block' }` } onClick={ () => props.onRemoveRef( r.id ) }>
								<Icon name="arrow_selector_tool" />{ refLabel( r ) }<Icon name="close" />
							</button>
						) ) }
						{ files.map( ( f, i ) => (
							<button class="bd-badge is-quiet" title="Remove this file" onClick={ () => setFiles( files.filter( ( _, j ) => j !== i ) ) }>
								{ f.name }<Icon name="close" />
							</button>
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
				{ error && <p class="bd-error">{ error }</p> }
				<div class="bd-composer-row">
					<input ref={ picker } type="file" accept="image/*,.html,.json,.css,.md,.txt" multiple hidden
						onChange={ ( e ) => {
							const input = e.target as HTMLInputElement;
							setFiles( [ ...files, ...Array.from( input.files ?? [] ) ] );
							input.value = '';
						} } />
					<button class="bd-btn is-quiet is-icon" aria-label="Attach a file" title="Attach a file" onClick={ () => picker.current?.click() }>
						<Icon name="attach_file" />
					</button>
					{ ! props.single && <button class={ `bd-btn is-sm ${ takes > 1 ? 'is-on' : 'is-quiet' }` } aria-label={ `Versions to build: ${ takes }. Press to change.` }
						title="Build two or three different takes side by side and keep one. Each take is a full run, so it costs that many times more."
						onClick={ () => setTakes( takes >= 3 ? 1 : takes + 1 ) }>
						<Icon name="view_column" small />{ 1 === takes ? '1 version' : `${ takes } variants` }
					</button> }
					<span class="bd-grow" />
					{ ! props.running && <span class="bd-caption">{ props.choosing ? 'Keep or discard the variants first' : `${ MOD } Enter to send` }</span> }
					{ props.running
						? <button class="bd-btn is-icon is-danger" aria-label="Stop" title="Stop" onClick={ props.onStop }><Icon name="stop" /></button>
						: <button class="bd-btn is-primary is-icon" aria-label="Send" title="Send" disabled={ ! text.trim() || props.choosing } onClick={ () => void send() }><Icon name="arrow_upward" /></button> }
				</div>
			</div>
		</div>
	);
}
