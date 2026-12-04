import { describe, expect, it } from 'vitest';
import { cleanSettings, standing } from '../src/daemon/settings';
import { versionIn } from '../src/daemon/providers';
import { codexSaid, planFor, rulesFor } from '../src/daemon/cli-agent';

const base = { provider: 'claude' as const, models: {}, instructions: '' };

describe( 'cleanSettings', () => {
	it( 'keeps a known CLI and refuses an unknown one', () => {
		expect( cleanSettings( { provider: 'codex' }, base ).provider ).toBe( 'codex' );
		expect( cleanSettings( { provider: 'rm -rf' }, base ).provider ).toBe( 'claude' );
	} );
	it( 'takes a model name but never a flag or a command', () => {
		expect( cleanSettings( { models: { claude: ' opus ' } }, base ).models.claude ).toBe( 'opus' );
		expect( cleanSettings( { models: { opencode: 'anthropic/claude-sonnet-5-5' } }, base ).models.opencode ).toBe( 'anthropic/claude-sonnet-5-5' );
		expect( cleanSettings( { models: { codex: '--dangerous' } }, base ).models.codex ).toBeUndefined();
		expect( cleanSettings( { models: { codex: 'a; rm -rf ~' } }, base ).models.codex ).toBeUndefined();
	} );
	it( 'clears a model with an empty name and leaves the others', () => {
		const had = { ...base, models: { claude: 'opus', gemini: 'flash' } };
		expect( cleanSettings( { models: { claude: '' } }, had ).models ).toEqual( { gemini: 'flash' } );
	} );
	it( 'changes only what is given', () => {
		const had = { ...base, instructions: 'British English.' };
		expect( cleanSettings( { provider: 'gemini' }, had ).instructions ).toBe( 'British English.' );
	} );
	it( 'caps the instructions', () => {
		expect( cleanSettings( { instructions: 'x'.repeat( 9000 ) }, base ).instructions ).toHaveLength( 8000 );
	} );
} );

describe( 'standing', () => {
	it( 'is nothing when there are no instructions', () => {
		expect( standing( '  \n' ) ).toBe( '' );
	} );
	it( 'puts the instructions under their own heading', () => {
		expect( standing( 'No exclamation marks.' ) ).toMatch( /^<standing-instructions>[\s\S]+No exclamation marks\.\n<\/standing-instructions>$/ );
	} );
} );

describe( 'versionIn', () => {
	it( 'finds the version in what a CLI prints', () => {
		expect( versionIn( '2.1.311 (Claude Code)' ) ).toBe( '2.1.311' );
		expect( versionIn( 'codex-cli 0.98.0-alpha.3\n' ) ).toBe( '0.98.0-alpha.3' );
		expect( versionIn( 'nothing here' ) ).toBe( '' );
	} );
} );

describe( 'planFor', () => {
	const opts = { rules: 'RULES', prompt: 'Build "it" $HOME', url: 'http://127.0.0.1:4319/mcp/abc', model: 'm-1' };
	it( 'gives Codex the prompt on standard input and the server as a config override', () => {
		const plan = planFor( 'codex', opts );
		expect( plan.stdin ).toBe( opts.prompt );
		expect( plan.args ).toContain( 'mcp_servers.blicks.url="http://127.0.0.1:4319/mcp/abc"' );
		expect( plan.args.slice( -3 ) ).toEqual( [ '-m', 'm-1', '-' ] );
		expect( plan.files[ 'AGENTS.md' ] ).toBe( 'RULES' );
	} );
	it( 'gives Gemini a trusted server and no shell', () => {
		const plan = planFor( 'gemini', opts );
		const settings = JSON.parse( plan.files[ '.gemini/settings.json' ] );
		expect( settings.mcpServers.blicks ).toMatchObject( { httpUrl: opts.url, trust: true } );
		expect( settings.excludeTools ).toContain( 'run_shell_command' );
		expect( plan.args ).not.toContain( 'yolo' );
		expect( plan.args[ 1 ] ).toBe( opts.prompt );
	} );
	it( 'gives opencode a remote server and denies shell and web', () => {
		const plan = planFor( 'opencode', { ...opts, model: undefined } );
		const config = JSON.parse( plan.files[ 'opencode.jsonc' ] );
		expect( config.mcp.servers.blicks ).toEqual( { type: 'remote', url: opts.url, oauth: false } );
		expect( config.permissions.filter( ( r: { effect: string } ) => 'deny' === r.effect ).map( ( r: { action: string } ) => r.action ) ).toEqual( [ 'shell', 'webfetch' ] );
		expect( plan.args ).toEqual( [ 'run', opts.prompt ] );
	} );
} );

describe( 'codexSaid', () => {
	it( 'reads the agent\'s message and nothing else', () => {
		expect( codexSaid( '{"type":"item.completed","item":{"type":"agent_message","text":"Done."}}' ) ).toBe( 'Done.' );
		expect( codexSaid( '{"type":"item.completed","item":{"type":"mcp_tool_call"}}' ) ).toBe( '' );
		expect( codexSaid( 'not json' ) ).toBe( '' );
	} );
} );

describe( 'rulesFor', () => {
	it( 'says where the tools come from, then gives the rules', () => {
		expect( rulesFor( 'Codex CLI', 'THE RULES' ) ).toMatch( /through Codex CLI[\s\S]+MCP server `blicks`[\s\S]+THE RULES$/ );
	} );
} );

import { editorNotice, holdLock } from '../src/daemon/lock';

describe( 'holdLock', () => {
	it( 'takes, then releases only after the take answered', async () => {
		const calls: string[] = [];
		const api = { lock: async ( id: number, action: string ) => {
			calls.push( `${ action }:${ id }` );
			return { held: 'take' === action, until: null, editor: null };
		} };
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const lock = holdLock( api as any, 7 );
		await lock.release();
		await lock.release();
		expect( calls ).toEqual( [ 'take:7', 'release:7' ] );
	} );
	it( 'never throws, and skips release on a site with no lock', async () => {
		const calls: string[] = [];
		const api = { lock: async ( _id: number, action: string ) => {
			calls.push( action );
			return null;
		} };
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const lock = holdLock( api as any, 7 );
		expect( await lock.first ).toBeNull();
		await lock.release();
		expect( calls ).toEqual( [ 'take' ] );
	} );
} );

describe( 'editorNotice', () => {
	it( 'says nothing when nobody is in the editor', () => {
		expect( editorNotice( { held: true, until: null, editor: null } ) ).toBe( '' );
		expect( editorNotice( null ) ).toBe( '' );
	} );
	it( 'names another person, or speaks to the author', () => {
		expect( editorNotice( { held: true, until: null, editor: { user: 'Sam', self: false, seconds: 3 } } ) ).toMatch( /^Sam has this page open/ );
		expect( editorNotice( { held: true, until: null, editor: { user: 'Me', self: true, seconds: 3 } } ) ).toMatch( /^This page is open in the WordPress editor/ );
	} );
} );

import { onDraft, writesLive } from '../src/shared/types';
import { decide } from '../src/daemon/agent';

describe( 'drafts of headers, footers and templates', () => {
	it( 'tells a draft session from a live one and a page', () => {
		expect( onDraft( { restBase: 'template-parts', liveId: 37 } ) ).toBe( true );
		expect( writesLive( { restBase: 'template-parts', liveId: 37 } ) ).toBe( false );
		expect( writesLive( { restBase: 'templates' } ) ).toBe( true );
		expect( onDraft( { restBase: 'pages', liveId: 3 } ) ).toBe( false );
	} );

	it( 'holds a Connect agent on a draft to the page it is kept in', () => {
		// A draft session passes no restId, so it is a page as far as writes go.
		const draft = { postId: 81 };
		expect( decide( 'mcp__site__blicks-connect-content-update', { id: 81 }, '/w', draft ).allow ).toBe( true );
		expect( decide( 'mcp__site__blicks-connect-design-update-part', { id: 'tt5//header' }, '/w', draft ).allow ).toBe( false );
		expect( decide( 'mcp__site__blicks-connect-content-update', { id: 37 }, '/w', draft ).allow ).toBe( false );
	} );
} );

import { handover } from '../src/daemon/recap';
import type { Session } from '../src/shared/types';

describe( 'sub-tasks', () => {
	it( 'hands a sub-task what the parent chat asked and did', () => {
		const parent = { id: 'p', siteId: 's', postId: 12, restBase: 'pages', title: 'Coffee landing', items: [
			{ kind: 'user', text: 'Dark theme, warm orange accents' },
			{ kind: 'tool', id: 't', name: 'edit-blocks', status: 'ok', summary: '' },
			{ kind: 'assistant', text: 'Made it dark with orange buttons.' },
		], turns: [], createdAt: '', updatedAt: '' } as Session;
		const brief = handover( parent );
		expect( brief ).toContain( '"Coffee landing"' );
		expect( brief ).toContain( 'Author: Dark theme, warm orange accents' );
		expect( brief ).toContain( 'You, there: Made it dark' );
		expect( brief ).not.toContain( 'edit-blocks' );
		expect( brief.endsWith( 'The sub-task:' ) ).toBe( true );
	} );
} );
