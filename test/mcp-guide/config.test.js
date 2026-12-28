import test from 'node:test';
import assert from 'node:assert/strict';

import { AGENTS, agentConfig, studioBaseUrl } from '../../src/mcp-guide/config.ts';
import { LOGOS } from '../../src/mcp-guide/logos.ts';

const BASE = 'https://example.test/directus';
// L16: agents that expand variables inside the URL get their own syntax; the rest a literal to replace.
const urls = (variable) => [`${variable}/pdf-studio/mcp`, `${variable}/mcp`];

test('S3: the base URL is the Directus in the browser, keeping the sub-path before /admin', () => {
	assert.equal(studioBaseUrl('http://localhost:8066/admin/content/pdf_settings'), 'http://localhost:8066');
	assert.equal(studioBaseUrl('https://example.test/directus/admin/content/pdf_settings?x=1#y'), BASE);
	assert.equal(studioBaseUrl('https://example.test/a/b/admin'), 'https://example.test/a/b');
	assert.equal(studioBaseUrl('https://example.test/administration/admin/content/admin'), 'https://example.test/administration');
});

test('S6: the six agents are offered, each with its documentation link', () => {
	assert.deepEqual(AGENTS.map((agent) => agent.id), ['claude', 'cursor', 'vscode', 'codex', 'pi', 'opencode']);
	assert.deepEqual(AGENTS.map((agent) => agent.label), ['Claude Code', 'Cursor', 'VS Code', 'Codex', 'Pi', 'OpenCode']);
	assert.deepEqual(AGENTS.map((agent) => agent.docs), [
		'https://code.claude.com/docs/en/mcp',
		'https://cursor.com/docs/mcp',
		'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
		'https://learn.chatgpt.com/docs/extend/mcp',
		'https://pi.dev/docs/latest/mcp',
		'https://opencode.ai/docs/mcp-servers/',
	]);
});

test('S3: Claude Code gets .mcp.json with both servers and the token from the environment', () => {
	const config = agentConfig('claude');
	const [STUDIO, NATIVE] = urls('${DIRECTUS_URL}');
	const headers = { Authorization: 'Bearer ${DIRECTUS_TOKEN}' };

	assert.equal(config.file, '.mcp.json');
	assert.equal(config.language, 'json');
	assert.deepEqual(JSON.parse(config.code), {
		mcpServers: {
			'pdf-studio': { type: 'http', url: STUDIO, headers },
			directus: { type: 'http', url: NATIVE, headers },
		},
	});
});

test('S3: Cursor gets .cursor/mcp.json with ${env:} interpolation', () => {
	const config = agentConfig('cursor');
	const [STUDIO, NATIVE] = urls('${env:DIRECTUS_URL}');
	const headers = { Authorization: 'Bearer ${env:DIRECTUS_TOKEN}' };

	assert.equal(config.file, '.cursor/mcp.json');
	assert.equal(config.language, 'json');
	assert.deepEqual(JSON.parse(config.code), {
		mcpServers: { 'pdf-studio': { url: STUDIO, headers }, directus: { url: NATIVE, headers } },
	});
});

test('S3: VS Code gets .vscode/mcp.json that prompts for the token as a password', () => {
	const config = agentConfig('vscode');
	const [STUDIO, NATIVE] = urls('${env:DIRECTUS_URL}');
	const headers = { Authorization: 'Bearer ${input:directus-token}' };

	assert.equal(config.file, '.vscode/mcp.json');
	assert.equal(config.language, 'json');
	assert.deepEqual(JSON.parse(config.code), {
		inputs: [{ type: 'promptString', id: 'directus-token', description: 'Directus token', password: true }],
		servers: {
			'pdf-studio': { type: 'http', url: STUDIO, headers },
			directus: { type: 'http', url: NATIVE, headers },
		},
	});
});

test('S3: Codex gets config.toml tables naming the environment variable', () => {
	const [STUDIO, NATIVE] = urls('${DIRECTUS_URL}');

	assert.deepEqual(agentConfig('codex'), {
		file: '~/.codex/config.toml',
		language: 'toml',
		code: [
			'[mcp_servers.pdf-studio]',
			`url = "${STUDIO}"`,
			'bearer_token_env_var = "DIRECTUS_TOKEN"',
			'',
			'[mcp_servers.directus]',
			`url = "${NATIVE}"`,
			'bearer_token_env_var = "DIRECTUS_TOKEN"',
			'',
		].join('\n'),
	});
});

test('S6: Pi gets .pi/mcp.json with a URL to replace and the token from the environment', () => {
	const config = agentConfig('pi');
	const [STUDIO, NATIVE] = urls('${DIRECTUS_URL}');
	const headers = { Authorization: 'Bearer ${DIRECTUS_TOKEN}' };

	assert.equal(config.file, '.pi/mcp.json');
	assert.equal(config.language, 'json');
	assert.deepEqual(JSON.parse(config.code), {
		mcpServers: { 'pdf-studio': { url: STUDIO, headers }, directus: { url: NATIVE, headers } },
	});
});

test('S6: OpenCode gets opencode.jsonc with {env:} substitution and OAuth off', () => {
	const config = agentConfig('opencode');
	const [STUDIO, NATIVE] = urls('{env:DIRECTUS_URL}');
	const headers = { Authorization: 'Bearer {env:DIRECTUS_TOKEN}' };

	assert.equal(config.file, 'opencode.jsonc');
	assert.equal(config.language, 'json');
	assert.deepEqual(JSON.parse(config.code), {
		mcp: {
			'pdf-studio': { type: 'remote', url: STUDIO, oauth: false, headers },
			directus: { type: 'remote', url: NATIVE, oauth: false, headers },
		},
	});
});

test('S5: no generated configuration carries a concrete host', () => {
	for (const { id } of AGENTS) assert.doesNotMatch(agentConfig(id).code, /:\/\/|localhost|127\.0\.0\.1/, id);
});

test('S7: every agent has a bundled logo with no script or external reference', () => {
	assert.deepEqual(Object.keys(LOGOS), AGENTS.map((agent) => agent.id));

	for (const [id, { svg }] of Object.entries(LOGOS)) {
		assert.match(svg, /<svg[\s>]/, id);
		assert.doesNotMatch(svg, /<script|<foreignObject|\son[a-z]+=|@import|href=|url\((?!#)/i, id);
	}

	// Single-colour marks are painted with the theme's text colour, so they follow the active theme.
	assert.deepEqual(Object.keys(LOGOS).filter((id) => LOGOS[id].mono), ['cursor', 'codex']);
});
