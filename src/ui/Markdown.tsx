import type { ComponentChildren } from 'preact';
import { parse, spans, type Span } from './md';

function inline( list: Span[] ): ComponentChildren {
	return list.map( ( span ) => {
		switch ( span.t ) {
			case 'text':
				return span.text;
			case 'code':
				return <code>{ span.text }</code>;
			case 'strong':
				return <strong>{ inline( span.spans ) }</strong>;
			case 'em':
				return <em>{ inline( span.spans ) }</em>;
			case 'link':
				return <a href={ span.href } target="_blank" rel="noreferrer">{ inline( span.spans ) }</a>;
		}
	} );
}

const text = ( source: string ) => inline( spans( source ) );

/** The agent's reply, drawn from parsed data: no reply text ever reaches the page as HTML. */
export function Markdown( { source }: { source: string } ) {
	return (
		<div class="bd-md">
			{ parse( source ).map( ( block ) => {
				switch ( block.t ) {
					case 'p':
						return <p>{ text( block.text ) }</p>;
					case 'h':
						return block.level <= 2 ? <h3>{ text( block.text ) }</h3> : <h4>{ text( block.text ) }</h4>;
					case 'code':
						return <pre><code>{ block.text }</code></pre>;
					case 'ul':
						return <ul>{ block.items.map( ( item ) => <li>{ text( item ) }</li> ) }</ul>;
					case 'ol':
						return <ol>{ block.items.map( ( item ) => <li>{ text( item ) }</li> ) }</ol>;
					case 'table':
						return (
							<div class="bd-md-table">
								<table>
									<thead><tr>{ block.head.map( ( cell ) => <th>{ text( cell ) }</th> ) }</tr></thead>
									<tbody>{ block.rows.map( ( row ) => <tr>{ row.map( ( cell ) => <td>{ text( cell ) }</td> ) }</tr> ) }</tbody>
								</table>
							</div>
						);
				}
			} ) }
		</div>
	);
}
