import { listTemplates } from './tools/list-templates.ts';
import type { McpTool } from './tools/types.ts';
import type { DataPort } from '../../generate/types.ts';

const TOOLS: readonly McpTool[] = [listTemplates];

/** Kept equal to `package.json` by a test. */
const VERSION = '0.1.0';

const INSTRUCTIONS =
	'PDF Studio helps you author the PDF templates of this Directus instance: inspect what exists and check drafts. ' +
	'It never saves, creates, changes or deletes anything. To save a template or theme, use the Directus MCP server ' +
	'(or the Directus API), and only after the human has seen the change and explicitly said OK.';

export type McpCall = {
	data: DataPort;
	/** The answer for a failed tool: a stable code and a message, never a stack. */
	describeError(error: unknown): string;
};

/**
 * Serves one POST with the official SDK: a new server per request, no session, plain
 * JSON answers. The SDK is imported on the first request that reaches it, so an instance
 * with the switch off never loads it.
 */
export async function serveMcp(request: Request, body: unknown, call: McpCall): Promise<Response> {
	const sdk = await import('@modelcontextprotocol/server');

	const createServer = () => {
		const server = new sdk.McpServer(
			{ name: 'pdf-studio', version: VERSION },
			{ instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
		);

		for (const tool of TOOLS) {
			server.registerTool(
				tool.name,
				{
					title: tool.title,
					description: tool.description,
					annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
				},
				async () => {
					try {
						return { content: [{ type: 'text' as const, text: JSON.stringify(await tool.run(call.data)) }] };
					} catch (error) {
						return { isError: true, content: [{ type: 'text' as const, text: call.describeError(error) }] };
					}
				},
			);
		}

		return server;
	};

	// The 2025 revisions: the SDK's own stateless fallback answers as an event stream,
	// so the transport is wired here to answer plain JSON.
	if (await sdk.isLegacyRequest(request, body)) {
		const server = createServer();
		const transport = new sdk.WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });

		try {
			await server.connect(transport);

			return await buffered(await transport.handleRequest(request, { parsedBody: body }));
		} finally {
			await server.close();
		}
	}

	// 2026-07-28. Its one streaming method would hold the request open, so it does not exist here.
	const message = body as { id?: string | number; method?: unknown };

	if (message?.method === 'subscriptions/listen') {
		return Response.json({ jsonrpc: '2.0', id: message.id ?? null, error: { code: -32601, message: 'Method not found' } }, { status: 404 });
	}

	const handler = sdk.createMcpHandler(createServer, { legacy: 'reject' });

	try {
		return await buffered(await handler.fetch(request, { parsedBody: body }));
	} finally {
		await handler.close();
	}
}

/** Reads the whole answer before the server that produces it is closed. */
async function buffered(response: Response): Promise<Response> {
	const bytes = await response.arrayBuffer();

	return new Response(bytes.byteLength === 0 ? null : bytes, { status: response.status, headers: response.headers });
}
