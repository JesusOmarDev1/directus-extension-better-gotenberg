/**
 * The MCP client configuration shown by the guide: two servers per agent, PDF Studio's
 * read-only one and Directus's own, which saves templates. The token is only ever a
 * reference the agent resolves; no real value goes into a file.
 */

export type AgentId = 'claude' | 'cursor' | 'vscode' | 'codex';

export interface AgentConfig {
	file: string;
	language: 'json' | 'toml';
	code: string;
}

export const AGENTS: { id: AgentId; label: string; docs: string }[] = [
	{ id: 'claude', label: 'Claude Code', docs: 'https://code.claude.com/docs/en/mcp' },
	{ id: 'cursor', label: 'Cursor', docs: 'https://cursor.com/docs/mcp' },
	{ id: 'vscode', label: 'VS Code', docs: 'https://code.visualstudio.com/docs/agents/reference/mcp-configuration' },
	{ id: 'codex', label: 'Codex', docs: 'https://learn.chatgpt.com/docs/extend/mcp' },
];

const TOKEN_VARIABLE = 'DIRECTUS_TOKEN';

/** The Directus the admin is using: origin plus any sub-path in front of `/admin`. */
export function studioBaseUrl(href: string): string {
	const { origin, pathname } = new URL(href);

	return origin + pathname.replace(/\/admin(\/.*)?$/, '');
}

export function agentConfig(agent: AgentId, baseUrl: string): AgentConfig {
	const servers: [string, string][] = [
		['pdf-studio', `${baseUrl}/pdf-studio/mcp`],
		['directus', `${baseUrl}/mcp`],
	];
	const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
	const entries = (token: string, type?: 'http') => Object.fromEntries(
		servers.map(([name, url]) => [name, { ...(type && { type }), url, headers: { Authorization: `Bearer ${token}` } }]),
	);

	switch (agent) {
		case 'claude':
			return { file: '.mcp.json', language: 'json', code: json({ mcpServers: entries(`\${${TOKEN_VARIABLE}}`, 'http') }) };
		case 'cursor':
			return { file: '.cursor/mcp.json', language: 'json', code: json({ mcpServers: entries(`\${env:${TOKEN_VARIABLE}}`) }) };
		case 'vscode':
			return {
				file: '.vscode/mcp.json',
				language: 'json',
				code: json({
					inputs: [{ type: 'promptString', id: 'directus-token', description: 'Directus token', password: true }],
					servers: entries('${input:directus-token}', 'http'),
				}),
			};
		case 'codex':
			return {
				file: '~/.codex/config.toml',
				language: 'toml',
				code: servers
					.map(([name, url]) => `[mcp_servers.${name}]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "${TOKEN_VARIABLE}"\n`)
					.join('\n'),
			};
	}
}
