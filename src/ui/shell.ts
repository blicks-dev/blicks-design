/**
 * The bridge to the Mac app, when the UI runs inside it. The app draws the sidebar, toolbar,
 * menus, sheets and Settings window natively and keeps the chat and preview here: this page tells
 * it what is on screen, and it sends back what was chosen in its own controls.
 *
 * In a browser nothing here does anything: `inShell` is false and `post` is a no-op.
 */

type Handler = { postMessage: ( message: unknown ) => void };
const handler = ( window as unknown as { webkit?: { messageHandlers?: { shell?: Handler } } } ).webkit?.messageHandlers?.shell;

export const inShell = !! handler;

if ( inShell ) {
	document.documentElement.dataset.shell = 'mac';
}

/** What the page says to the app. */
export type ShellMessage =
	| { t: 'state'; view: 'home' | 'session' | 'new' | 'opening'; sessionId: string; siteId: string; title: string; draft: boolean; live: boolean; running: boolean; credits: number; canSend: boolean }
	| { t: 'preview'; width: string; mode: '' | 'pick' | 'edit'; canPick: boolean; canEdit: boolean; turns: boolean; draftUrl: string; with: string[] }
	| { t: 'changed' }
	| { t: 'addSite' }
	| { t: 'settings' }
	| { t: 'open'; url: string };

export function post( message: ShellMessage ): void {
	try {
		handler?.postMessage( message );
	} catch { /* the app went away; the page carries on */ }
}

/** What the app asks of the page. */
export type ShellCommand = { cmd: string; arg?: string };

/** Listens for the app's commands. Returns the function that stops listening. */
export function onCommand( run: ( c: ShellCommand ) => void ): () => void {
	const listener = ( e: Event ) => run( ( e as CustomEvent<ShellCommand> ).detail );
	window.addEventListener( 'bd-shell', listener );
	return () => window.removeEventListener( 'bd-shell', listener );
}

// The app calls this with evaluateJavaScript.
( window as unknown as { __bdShell: ( cmd: string, arg?: string ) => void } ).__bdShell = ( cmd, arg ) => {
	window.dispatchEvent( new CustomEvent<ShellCommand>( 'bd-shell', { detail: { cmd, arg } } ) );
};
