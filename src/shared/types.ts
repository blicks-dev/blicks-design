/** Shapes shared by the daemon and the UI. */

export type Site = { id: string; name: string; url: string; username: string; builtin?: boolean };

/** The app's own bundled WordPress. */
export type SandboxState = { status: 'starting' | 'ready' | 'error'; error: string; url: string };

/** A block the user clicked in the preview: its `uniqueId`, its kind (`heading`) and its first words. */
export type PageRef = { id: string; block: string; text: string };

export type ChatItem =
	| { kind: 'user'; text: string; attachments?: string[]; refs?: PageRef[] }
	| { kind: 'assistant'; text: string }
	| { kind: 'tool'; id: string; name: string; status: 'run' | 'ok' | 'err'; summary: string; detail?: string }
	| { kind: 'error'; text: string };

/** One agent turn that wrote the page. `revisionId` holds the content as it was before the write. */
export type Turn = {
	n: number;
	prompt: string;
	revisionId: number;
	blockCount: number;
	at: string;
	undone?: boolean;
	/** How long the whole turn took, once it has ended. */
	seconds?: number;
};

export type Session = {
	id: string;
	siteId: string;
	postId: number;
	restBase: string;
	title: string;
	sdkSessionId?: string;
	items: ChatItem[];
	turns: Turn[];
	createdAt: string;
	updatedAt: string;
};

export type SessionSummary = Pick<Session, 'id' | 'siteId' | 'postId' | 'title' | 'updatedAt'> & { turns: number };

/** What the agent driver reports, already stripped of SDK detail. */
export type AgentEvent =
	| { t: 'session'; sdkSessionId: string }
	| { t: 'text'; delta: string }
	| { t: 'assistant'; text: string }
	| { t: 'tool'; id: string; name: string }
	| { t: 'tool_result'; id: string; ok: boolean; summary: string; detail?: string; wrote?: { revisionId: number; blockCount: number } }
	| { t: 'done'; ok: boolean; error?: string };

/** What the daemon pushes to the browser over SSE. */
export type PushEvent =
	| { t: 'hello'; session: Session; running: boolean }
	| { t: 'item'; index: number; item: ChatItem }
	| { t: 'delta'; text: string }
	| { t: 'status'; running: boolean }
	| { t: 'turns'; turns: Turn[] }
	| { t: 'reload' };

export type PageRow = { id: number; title: string; status: string; restBase: string };

export type PreviewInfo = { previewUrl: string | null; editUrl: string; draftUrl: string };
