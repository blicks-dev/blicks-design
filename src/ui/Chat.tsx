import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { ChatItem, PageRef, SubTarget } from '../shared/types';
import { prepare } from './attach';
import { isSlice, uniqueName } from './slices';
import { Icon } from './icons';
import { Markdown } from './Markdown';

const MOD = /Mac|iPhone|iPad/.test( navigator.platform ) ? '⌘' : 'Ctrl';

/** "heading · Launch pages your team…" */
const refLabel = ( r: PageRef ) => [ r.block || 'block', r.text.length > 28 ? `${ r.text.slice( 0, 28 ) }…` : r.text ].filter( Boolean ).join( ' · ' );

/** "Header or footer", "Template", "Page", "New page". */
const targetKind = ( t: SubTarget ) => 'template-parts' === t.restBase ? 'Header or footer' : 'templates' === t.restBase ? 'Template' : t.postId ? 'Page' : 'New page';

type SubActions = { onStartSub: ( index: number ) => Promise<void>; onOpen: ( id: string ) => void };

/** The agent's offer of a sub-task, in one line: what it works on, and Start, then Open. The task unfolds on a click. */
function SubCard( { item, index, act, running }: { item: Extract<ChatItem, { kind: 'subtask' }>; index: number; act: { current: SubActions }; running: boolean } ) {
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const [ more, setMore ] = useState( false );
	return (
		<div class={ `bd-sub-card${ more ? ' is-open' : '' }` }>
			<button class="bd-sub-main" aria-expanded={ more } title={ more ? 'Hide the task' : item.task } onClick={ () => setMore( ! more ) }>
				{ running ? <Icon name="progress_activity" small spin /> : <Icon name="subdirectory_arrow_right" small /> }
				<strong>{ item.target.title }</strong>
				<span class="bd-sub-kind">{ targetKind( item.target ) }</span>
				<span class="bd-sub-task">{ item.task }</span>
			</button>
			{ item.sessionId
				? <button class="bd-btn is-quiet is-sm" onClick={ () => act.current.onOpen( item.sessionId! ) }>{ running ? 'Working' : 'Open' }<Icon name="chevron_right" small /></button>
				: <button class="bd-btn is-primary is-sm" disabled={ busy } onClick={ async () => {
					setBusy( true );
					setError( '' );
					try {
						await act.current.onStartSub( index );
					} catch ( err ) {
						setError( ( err as Error ).message );
						setBusy( false );
					}
				} }>{ busy ? 'Starting…' : 'Start' }</button> }
			{ error && <p class="bd-error">{ error }</p> }
		</div>
	);
}

function Item( { item, index, act, running }: { item: ChatItem; index: number; act: { current: SubActions }; running: string[] } ) {
	if ( 'subtask' === item.kind ) {
		return <SubCard item={ item } index={ index } act={ act } running={ !! item.sessionId && running.includes( item.sessionId ) } />;
	}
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
					{ item.attachments?.filter( ( a ) => ! isSlice( a ) ).map( ( a ) => <span class="bd-badge"><Icon name="attach_file" />{ a.replace( 'attachments/', '' ) }</span> ) }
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
	/** Starts the sub-task the agent offered at this index; opens a started one. */
	onStartSub: ( index: number ) => Promise<void>;
	onOpen: ( id: string ) => void;
	/** Above the messages: the chat this one is a sub-task of, and its own sub-tasks. */
	head?: ComponentChildren;
	/** Sub-tasks whose agent is at work now. */
	runningSubs: string[];
	/** Words to put in the message box, for the author to finish; `at` changes with each ask. */
	prefill?: { text: string; at: number };
	/** What the empty chat suggests, when it is not a page. */
	hint?: string;
	/** Offered beside the pointed-at blocks on a Blicks Connect page: keep them as a pattern. */
	canSavePattern?: boolean;
} ) {
	// The cards call through this, so the memoised list need not be rebuilt when the handlers change.
	const act = useRef<SubActions>( props );
	act.current = props;
	const [ text, setText ] = useState( '' );
	/** The text came from a button in the panel and waits to be finished and sent. */
	const [ primed, setPrimed ] = useState( false );
	const [ files, setFiles ] = useState<File[]>( [] );
	const [ error, setError ] = useState( '' );
	const [ takes, setTakes ] = useState( 1 );
	const [ now, setNow ] = useState( Date.now() );
	const [ over, setOver ] = useState( false );
	// Pasted pictures are all called `image.png`: give each its own name so none overwrites another.
	const attach = ( added: File[] ) => setFiles( ( had ) => {
		const next = [ ...had ];
		for ( const file of added ) {
			const name = uniqueName( 'image.png' === file.name ? 'pasted.png' : file.name, next.map( ( f ) => f.name ) );
			next.push( name === file.name ? file : new File( [ file ], name, { type: file.type } ) );
		}
		return next;
	} );
	// Built once per change to the list: a streamed word or the timer's tick then leaves every
	// message, and its Markdown, alone.
	const busySubs = props.runningSubs.join( ',' );
	const list = useMemo( () => props.items.map( ( item, i ) => <Item key={ i } item={ item } index={ i } act={ act } running={ props.runningSubs } /> ), [ props.items, busySubs ] );
	const end = useRef<HTMLDivElement>( null );
	const picker = useRef<HTMLInputElement>( null );
	const box = useRef<HTMLTextAreaElement>( null );
	useEffect( () => {
		if ( props.prefill ) {
			setPrimed( true );
			setText( props.prefill.text );
			requestAnimationFrame( () => {
				box.current?.focus();
				box.current?.setSelectionRange( props.prefill!.text.length, props.prefill!.text.length );
			} );
		}
	}, [ props.prefill?.at ] );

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
			await props.onSend( text, ( await Promise.all( files.map( prepare ) ) ).flat(), props.single ? 1 : takes );
			setText( '' );
			setPrimed( false );
			setFiles( [] );
			setTakes( 1 );
		} catch ( err ) {
			setError( ( err as Error ).message );
		}
	};

	return (
		<div class={ `bd-chat${ over ? ' is-drop' : '' }` }
			onDragOver={ ( e ) => {
				if ( e.dataTransfer?.types.includes( 'Files' ) ) {
					e.preventDefault();
					setOver( true );
				}
			} }
			onDragLeave={ ( e ) => e.currentTarget === e.target && setOver( false ) }
			onDrop={ ( e ) => {
				e.preventDefault();
				setOver( false );
				attach( Array.from( e.dataTransfer?.files ?? [] ) );
			} }>
			{ props.head }
			<div class="bd-msgs">
				{ 0 === props.items.length && ! props.streaming && (
					<p class="bd-empty">{ props.hint ?? 'Describe the page you want, or paste or drop a screenshot or mock-up to build from.' }</p>
				) }
				{ list }
				{ props.streaming && <div class="bd-msg is-assistant"><Markdown source={ props.streaming } /></div> }
				{ props.running && (
					<div class="bd-working" role="status">
						<Icon name="progress_activity" small spin />
						Working · { Math.max( 0, Math.round( ( now - props.startedAt ) / 1000 ) ) }s
					</div>
				) }
				<div ref={ end } />
			</div>
			<div class={ `bd-composer${ primed && '' !== text.trim() ? ' is-primed' : '' }` }>
				{ ( files.length > 0 || props.refs.length > 0 ) && (
					<div class="bd-composer-files">
						{ props.refs.map( ( r ) => (
							<button class="bd-badge" title={ `Stop pointing at this ${ r.block || 'block' }` } onClick={ () => props.onRemoveRef( r.id ) }>
								<Icon name="arrow_selector_tool" />{ refLabel( r ) }<Icon name="close" />
							</button>
						) ) }
						{ props.canSavePattern && props.refs.length > 0 && (
							<button class="bd-badge is-on" title="Save what you pointed at as a synced pattern, to use on other pages"
								onClick={ () => {
									setText( 'Save the section I pointed at as a synced pattern called “”. Follow "Saving a pattern".' );
									requestAnimationFrame( () => {
										const at = box.current?.value.indexOf( '“”' ) ?? -1;
										box.current?.focus();
										at >= 0 && box.current?.setSelectionRange( at + 1, at + 1 );
									} );
								} }>
								Save as pattern
							</button>
						) }
						{ files.map( ( f, i ) => (
							<button class="bd-badge is-quiet" title="Remove this file" onClick={ () => setFiles( files.filter( ( _, j ) => j !== i ) ) }>
								{ f.name }<Icon name="close" />
							</button>
						) ) }
					</div>
				) }
				{ primed && '' !== text.trim() && <p class="bd-primed">Ready to send: finish the sentence, then Send</p> }
				<textarea ref={ box } value={ text } placeholder="Describe a change…" aria-label="Message"
					onInput={ ( e ) => {
						const value = ( e.target as HTMLTextAreaElement ).value;
						setText( value );
						'' === value.trim() && setPrimed( false );
					} }
					onPaste={ ( e ) => {
						const pasted = Array.from( e.clipboardData?.files ?? [] );
						if ( pasted.length ) {
							e.preventDefault();
							attach( pasted );
						}
					} }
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
							attach( Array.from( input.files ?? [] ) );
							input.value = '';
						} } />
					<button class="bd-btn is-quiet is-icon" aria-label="Attach a file" title="Attach a file. You can also paste or drop a screenshot." onClick={ () => picker.current?.click() }>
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
