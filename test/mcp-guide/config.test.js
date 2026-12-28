import test from 'node:test';
import assert from 'node:assert/strict';

import { AGENTS, agentConfig, studioBaseUrl } from '../../src/mcp-guide/config.ts';

const BASE = 'https://example.test/directus';
const STUDIO = `${BASE}/pdf-studio/mcp`;
const NATIVE = `${BASE}/mcp`;

test('S3: the base URL is the Directus in the browser, keeping the sub-path before /admin', () => {
	assert.equal(studioBaseUrl('http://localhost:8066/admin/content/pdf_settings'), 'http://localhost:8066');
	assert.equal(studioBaseUrl('https://example.test/directus/admin/content/pdf_settings?x=1#y'), BASE);
	assert.equal(studioBaseUrl('https://example.test/a/b/admin'), 'https://example.test/a/b');
	assert.equal(studioBaseUrl('https://example.test/administration/admin/content/admin'), 'https://example.test/administration');
});

test('S3: the four agents are offered, each with its documentation link', () => {
	assert.deepEqual(AGENTS.map((agent) => agent.id), ['claude', 'cursor', 'vscode', 'codex']);
	assert.deepEqual(AGENTS.map((agent) => agent.label), ['Claude Code', 'Cursor', 'VS Code', 'Codex']);
	assert.deepEqual(AGENTS.map((agent) => agent.docs), [
		'https://code.claude.com/docs/en/mcp',
		'https://cursor.com/docs/mcp',
		'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
		'https://learn.chatgpt.com/docs/extend/mcp',
	]);
});

test('S3: Claude Code gets .mcp.json with both servers and the token from the environment', () => {
	const config = agentConfig('claude', BASE);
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
	const config = agentConfig('cursor', BASE);
	const headers = { Authorization: 'Bearer ${env:DIRECTUS_TOKEN}' };

	assert.equal(config.file, '.cursor/mcp.json');
	assert.equal(config.language, 'json');
	assert.deepEqual(JSON.parse(config.code), {
		mcpServers: { 'pdf-studio': { url: STUDIO, headers }, directus: { url: NATIVE, headers } },
	});
});

test('S3: VS Code gets .vscode/mcp.json that prompts for the token as a password', () => {
	const config = agentConfig('vscode', BASE);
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
	assert.deepEqual(agentConfig('codex', BASE), {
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
