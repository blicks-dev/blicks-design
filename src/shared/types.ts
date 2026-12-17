/** Shapes shared by the daemon and the UI. */

/**
 * `kind`: which plugin the site is driven through. Blicks (the default, for sites saved before) or Blicks Connect.
 * `blicks`: on a Connect site, whether Blicks is active too, so Connect also offers Blicks' tools.
 */
export type Site = { id: string; name: string; url: string; username: string; builtin?: boolean; kind?: SiteKind; blicks?: boolean; sandbox?: SandboxState };
export type SiteKind = 'blicks' | 'connect';

/** The app's own bundled WordPress. */
/** installed: its WordPress is on disk. An added sandbox never started has none yet, and its first start sets it up. */
export type SandboxState = { status: 'stopped' | 'starting' | 'ready' | 'error'; error: string; url: string; installed?: boolean };

/** A block the user clicked in the preview: its `uniqueId`, its kind (`heading`) and its first words. */
export type PageRef = { id: string; block: string; text: string };

/** New wording for one block, made in the preview and not saved yet. `before` is what it read. */
export type TextEdit = { id: string; block: string; before: string; text: string };

export type ChatItem =
	| { kind: 'user'; text: string; attachments?: string[]; refs?: PageRef[]; variants?: number }
	| { kind: 'assistant'; text: string }
	| { kind: 'tool'; id: string; name: string; status: 'run' | 'ok' | 'err'; summary: string; detail?: string }
	| { kind: 'error'; text: string }
	/** The agent's offer of a sub-task: a change outside this chat's post, done in a chat of its own. */
	| { kind: 'subtask'; task: string; target: SubTarget; sessionId?: string };

/** What a sub-task works on: a page by id, a new page (no id), or a header, footer or template. */
export type SubTarget = { title: string; restBase: string; postId?: number; restId?: string };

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

/** One of several takes on the same request, built on a private copy of the page. */
export type VariantOption = { n: number; postId: number; status: 'run' | 'ok' | 'err'; note: string; blockCount: number; previewUrl?: string | null };

/** The takes waiting for the author to keep one. The page itself is untouched until then. */
export type VariantSet = { prompt: string; at: string; options: VariantOption[] };

export type Session = {
	id: string;
	siteId: string;
	postId: number;
	restBase: string;
	/** A header, footer or template is addressed by `theme//slug`, not by its number. */
	restId?: string;
	slug?: string;
	/**
	 * A header, footer or template worked on through a draft copy: `postId` is then the copy (a
	 * private draft page) and this is the original's post. Unset on sessions made before drafts,
	 * and on sites that cannot make one: those write to the original, live.
	 */
	liveId?: number;
	/** A hash of the original's content when the copy was made or last published, to catch edits made meanwhile. */
	base?: string;
	title: string;
	/** The chat this one was started from, as a sub-task. */
	parentId?: string;
	/** What the parent chat hands over: told to the agent with the first message only. */
	brief?: string;
	sdkSessionId?: string;
	/** Set when the last conversation was closed for size: the next message opens a new one with a recap. */
	fresh?: boolean;
	items: ChatItem[];
	turns: Turn[];
	variants?: VariantSet | null;
	createdAt: string;
	updatedAt: string;
};

export type SessionSummary = Pick<Session, 'id' | 'siteId' | 'postId' | 'restBase' | 'restId' | 'title' | 'updatedAt' | 'parentId'> & {
	turns: number;
	/** The agent is at work on it now. */
	running?: boolean;
};

/** A header, footer or template rather than a page. WordPress gives it no draft. */
export const siteWide = ( at: { restBase: string } ): boolean => 'template-parts' === at.restBase || 'templates' === at.restBase;

/** The site's theme as a whole: its design system, templates, parts and menus, drafted together. */
export const isTheme = ( at: { restBase: string } ): boolean => 'theme' === at.restBase;

/** One pending change in the draft theme, as Review lists it. */
export type ThemeChange = {
	kind: 'color' | 'type' | 'language' | 'part' | 'template';
	label: string;
	before: string | null;
	after: string;
	/** A header or footer: the chat its draft is kept in. */
	sessionId?: string;
	/** A new template: its `theme//slug`. */
	restId?: string;
};

export type ThemeTemplate = { slug: string; for: string; exists: boolean; source: 'theme' | 'custom' | 'draft' | null; id: string | null };

export type ContrastPair = { fill: string; text: string; ratio: number; readable: boolean };

/** What the theme panel shows. `system` is the draft's design system when there is one, else the site's. */
export type ThemeState = {
	ok: true;
	system: {
		values: Record<string, Record<string, string>>;
		typeRoles: Record<string, Record<string, string>>;
		language: { active: string | null; languages: { id: string; name: string; description: string }[] };
		fonts: { slug: string; name: string }[];
		contrast: ContrastPair[];
		/** Whether Blicks copies the design system into the theme's Global Styles. Off: Blicks blocks only. */
		themeSync: { supported: boolean; on: boolean };
	};
	draft: boolean;
	kits: { id: string; name: string; language: string; colors: Record<string, string>; fonts: { heading: string | null; body: string | null } }[];
	templates: ThemeTemplate[];
	parts: { id: string; title: string; area: string | null; changed: boolean; drafting: boolean }[];
	patterns: { id: number; title: string; synced: boolean; uses: number }[];
	menus: { id: number; title: string }[];
	changes: ThemeChange[];
	/** How many things Publish would put live. */
	count: number;
};

/** A header, footer or template built on the app's own draft copy: nothing is live until it is published. */
export const onDraft = ( at: { restBase: string; liveId?: number } ): boolean => siteWide( at ) && !! at.liveId;

/** A header, footer or template written straight to the site: an older session, or a site that cannot keep a draft. */
export const writesLive = ( at: { restBase: string; liveId?: number } ): boolean => siteWide( at ) && ! at.liveId;

/**
 * Whether a session builds with Blicks blocks: every session on a Blicks site, and the pages of a
 * Blicks Connect site where Blicks is active. A Connect site's headers, footers and templates stay
 * core block markup, drafted by Connect.
 */
export const buildsBlicks = ( site: Pick<Site, 'kind' | 'blicks'>, at?: { restBase: string } ): boolean =>
	'connect' !== site.kind || ( !! site.blicks && ! ( at && ( siteWide( at ) || isTheme( at ) ) ) );

/** What the agent driver reports, already stripped of SDK detail. */
export type AgentEvent =
	| { t: 'session'; sdkSessionId: string }
	| { t: 'text'; delta: string }
	| { t: 'assistant'; text: string }
	| { t: 'tool'; id: string; name: string }
	| { t: 'tool_result'; id: string; ok: boolean; summary: string; detail?: string; wrote?: { revisionId: number; blockCount: number } }
	/** The most one model call of the turn had to read: rules, tools and the conversation so far. */
	| { t: 'usage'; context: number }
	| { t: 'done'; ok: boolean; error?: string };

/** What the daemon pushes to the browser over SSE. */
export type PushEvent =
	| { t: 'hello'; session: Session; running: boolean; /** When the current run started, ms since epoch. */ since?: number }
	| { t: 'item'; index: number; item: ChatItem }
	| { t: 'delta'; text: string }
	| { t: 'status'; running: boolean }
	| { t: 'turns'; turns: Turn[] }
	| { t: 'variants'; variants: VariantSet | null }
	| { t: 'reload' }
	/** Something the author should know now, shown above the page. */
	| { t: 'notice'; text: string };

/** A post's lock, as the site reports it. `editor`: someone has it open in WordPress's editor. */
export type LockState = { held: boolean; until: string | null; editor: { user: string; self: boolean; seconds: number } | null };

export type PageRow = { id: number; title: string; status: string; restBase: string; restId?: string; slug?: string; area?: string };

/** The services that need an API key, and Openverse, which needs none. */
export type KeyedProvider = 'pexels' | 'pixabay';
export type ImageProvider = KeyedProvider | 'openverse';

/** One stock photo put on a site for a session: a line of the session's `credits.json`. */
export type ImageCredit = {
	/** `pexels:123`, `pixabay:456` or `openverse:<uuid>`. */
	id: string;
	provider: ImageProvider;
	photographer: string;
	photographerUrl: string;
	/** The photo's page on the service. */
	pageUrl: string;
	license: string;
	licenseUrl: string;
	alt: string;
	/** What was searched for when it was found. */
	query: string;
	width: number;
	height: number;
	/** Where it was uploaded: the site, its id in that site's media library, and its address there. */
	siteUrl: string;
	mediaId: number;
	url: string;
	at: string;
};

export type PreviewInfo = {
	previewUrl: string | null;
	editUrl: string;
	draftUrl: string;
	/** Sub-task drafts the preview shows in place of the live ones: "Header", "Footer". */
	with?: string[];
};

/** The coding CLIs the app can run a build with. */
export type ProviderId = 'claude' | 'codex' | 'gemini' | 'opencode';

export type AppSettings = {
	/** Which CLI builds. */
	provider: ProviderId;
	/** The model each CLI is asked for. None means the CLI's own default. */
	models: Partial<Record<ProviderId, string>>;
	/** The author's standing instructions, given to the agent in every conversation. */
	instructions: string;
};

export type ProviderInfo = {
	id: ProviderId;
	name: string;
	by: string;
	state: 'ready' | 'experimental';
	installed: boolean;
	version: string;
	path: string;
	install: string;
	url: string;
	models: string[];
};

/** One page of a whole-site plan. */
export type SitePlanPage = { title: string; slug: string; sections: string; front: boolean };

/** A look for a whole site: Blicks colour tokens and two of the site's own fonts, by slug. */
/** A build's colours and fonts. `kit`: one of the site's saved looks, applied whole (language too). */
export type SiteStyle = { name: string; colors: Record<string, string>; heading: string; body: string; kit?: string };

/** What a whole-site build will make, as the author can still change it. */
export type SitePlan = { title: string; tagline: string; pages: SitePlanPage[]; header: string; footer: string; styles: SiteStyle[] };

/** One thing a build makes: a page, or the header or footer. */
export type SiteBuildItem = {
	title: string;
	/** Set on the header and footer. */
	area?: 'header' | 'footer';
	slug?: string;
	front?: boolean;
	sessionId?: string;
	postId?: number;
	state: 'waiting' | 'building' | 'done' | 'failed' | 'live';
	error?: string;
	link?: string;
};

/** A whole-site build: the plan it ran, the look it set, and each page's chat. */
export type SiteBuild = {
	id: string;
	siteId: string;
	brief: string;
	plan: SitePlan;
	style: SiteStyle;
	status: 'building' | 'review' | 'publishing' | 'published' | 'failed';
	/** Each step done so far, said plainly: "Colours and fonts set". */
	steps: string[];
	error?: string;
	parts: SiteBuildItem[];
	pages: SiteBuildItem[];
	createdAt: string;
	updatedAt: string;
};
