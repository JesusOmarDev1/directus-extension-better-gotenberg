import { listTemplates } from './tools/list-templates.ts';
import { describeCollection } from './tools/describe-collection.ts';
import { templateGuide } from './tools/template-guide.ts';
import { previewTemplate, validateTemplateTool } from './tools/draft-tools.ts';
import { MAX_MCP_MESSAGES } from '../../shared/limits.ts';
import { textAnswer } from './tools/types.ts';
import type { McpContext, McpTool } from './tools/types.ts';

const TOOLS: readonly McpTool[] = [templateGuide, describeCollection, listTemplates, validateTemplateTool, previewTemplate];

/** Kept equal to `package.json` by a test. */
const VERSION = '0.1.0';

const INSTRUCTIONS =
	'PDF Studio helps you author the PDF templates of this Directus instance: inspect what exists and check drafts. ' +
	'Work in this order: 1) template_guide (read "overview", then "syntax"); 2) describe_collection for the fields ' +
	'(list_templates for the themes); 3) validate_template until OK; 4) preview_template and look at the image ' +
	"(choose a record that exercises the template: find its id with the Directus MCP server's items tool, or use one " +
	'the user gives; without id the first readable record is used); ' +
	'5) show the human the result and get an explicit OK; 6) save with the Directus MCP server; 7) ask an ' +
	'administrator to assign the template to the collection. ' +
	'It never saves, creates, changes or deletes anything. To save a template or theme, use the Directus MCP server ' +
	'(or the Directus API), and only after the human has seen the change and explicitly said OK.';

export type McpCall = McpContext;

/**
 * Serves one POST with the official SDK: a new server per request, no session, plain
 * JSON answers. The SDK is imported on the first request that reaches it, so an instance
 * with the switch off never loads it.
 */
export async function serveMcp(request: Request, body: unknown, call: McpCall): Promise<Response> {
	// The SDK runs every message of a batch at once and only caps it at 100, with no option.
	if (Array.isArray(body) && body.length > MAX_MCP_MESSAGES) {
		const message = `Invalid Request: Batch must not exceed ${MAX_MCP_MESSAGES} messages`;

		return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message } }, { status: 400 });
	}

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
					// The SDK's own validator: unknown arguments are refused, and no schema library is added.
					inputSchema: inputSchema(sdk, tool),
				},
				async (args) => {
					try {
						return await tool.run(args, call);
					} catch (error) {
						return textAnswer(call.describeError(error), true);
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

/** The SDK's own JSON Schema validator, so no schema library is added. */
function inputSchema(sdk: typeof import('@modelcontextprotocol/server'), tool: McpTool) {
	const schema = sdk.fromJsonSchema<Record<string, unknown>>({
		type: 'object',
		properties: tool.input,
		required: tool.required ?? [],
		additionalProperties: false,
	});
	const standard = schema['~standard'];

	return {
		'~standard': {
			...standard,
			// Its own refusal of an unknown argument does not name it.
			validate: (value: unknown) => {
				const unknown = Object.keys((value ?? {}) as object).filter((name) => !Object.hasOwn(tool.input, name));

				if (unknown.length === 0) return standard.validate(value);

				const accepted = Object.keys(tool.input).join(', ') || 'none';

				return { issues: [{ message: `unknown argument ${unknown.join(', ').slice(0, 200)}; accepted: ${accepted}` }] };
			},
		},
	};
}

/** Reads the whole answer before the server that produces it is closed. */
async function buffered(response: Response): Promise<Response> {
	const bytes = await response.arrayBuffer();

	return new Response(bytes.byteLength === 0 ? null : bytes, { status: response.status, headers: response.headers });
}
