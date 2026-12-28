/**
 * The MCP client configuration shown by the guide: two servers per agent, PDF Studio's
 * read-only one and Directus's own, which saves templates. The token is only ever a
 * reference the agent resolves; no real value goes into a file.
 *
 * The server address is the DIRECTUS_URL variable (no trailing slash). Claude Code, Cursor,
 * VS Code and OpenCode expand it inside the URL; Codex and Pi do not document that, so their
 * URL carries a literal ${DIRECTUS_URL} for the developer to replace.
 */

export type AgentId = 'claude' | 'cursor' | 'vscode' | 'codex' | 'pi' | 'opencode';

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
	{ id: 'pi', label: 'Pi', docs: 'https://pi.dev/docs/latest/mcp' },
	{ id: 'opencode', label: 'OpenCode', docs: 'https://opencode.ai/docs/mcp-servers/' },
];

const TOKEN_VARIABLE = 'DIRECTUS_TOKEN';
const URL_VARIABLE = 'DIRECTUS_URL';

/** The Directus the admin is using: origin plus any sub-path in front of `/admin`. */
export function studioBaseUrl(href: string): string {
	const { origin, pathname } = new URL(href);

	return origin + pathname.replace(/\/admin(\/.*)?$/, '');
}

export function agentConfig(agent: AgentId): AgentConfig {
	const base = {
		claude: `\${${URL_VARIABLE}}`,
		cursor: `\${env:${URL_VARIABLE}}`,
		vscode: `\${env:${URL_VARIABLE}}`,
		codex: `\${${URL_VARIABLE}}`,
		pi: `\${${URL_VARIABLE}}`,
		opencode: `{env:${URL_VARIABLE}}`,
	}[agent];
	const servers: [string, string][] = [
		['pdf-studio', `${base}/pdf-studio/mcp`],
		['directus', `${base}/mcp`],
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
		case 'pi':
			return { file: '.pi/mcp.json', language: 'json', code: json({ mcpServers: entries(`\${${TOKEN_VARIABLE}}`) }) };
		case 'opencode':
			// OpenCode 1 refuses the newer `mcp.servers` layout; its current schema still accepts this one.
			return {
				file: 'opencode.jsonc',
				language: 'json',
				code: json({
					mcp: Object.fromEntries(servers.map(([name, url]) => [
						name,
						{ type: 'remote', url, oauth: false, headers: { Authorization: `Bearer {env:${TOKEN_VARIABLE}}` } },
					])),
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
