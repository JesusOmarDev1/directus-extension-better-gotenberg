import { serveMcp } from './server.ts';
import { assertReady, describeFailure } from '../handler.ts';
import type { Requester } from '../handler.ts';
import { mcpOff, mcpRefused, requestInvalid, unidentifiedRequest } from '../diagnostics.ts';
import type { DataPort } from '../../generate/types.ts';
import type { HttpPort } from '../../generate/gotenberg.ts';
import type { FontsDependencies } from '../../generate/pipeline.ts';
import type { Router, Request as HostRequest, Response as HostResponse } from 'express';

export type McpRequest = {
	method?: string;
	headers?: Record<string, unknown>;
	/** Already parsed by Directus's JSON parser, which bounds it at `MAX_PAYLOAD_SIZE`. */
	body?: unknown;
	accountability?: unknown;
};

export type McpRoute = {
	requesterFor(request: McpRequest): Requester;
	dataFor(request: McpRequest): DataPort;
	http: HttpPort;
	fonts: FontsDependencies | null;
	/** Calls `abort` when the client disconnects; answers the function that stops watching. */
	watch(request: McpRequest, response: HostResponse, abort: () => void): () => void;
	/** `PUBLIC_URL`, the only browser origin that may call the route. */
	publicUrl: unknown;
	log(message: string): void;
	fail(response: HostResponse, error: unknown, locale: string | null | undefined): void;
};

/**
 * `POST /pdf-studio/mcp`: the stateless MCP server (S1–S4).
 *
 * The checks run in this order and each one refuses before anything after it: method,
 * origin, readiness gate, identity, bearer header, and the switch in `pdf_settings`.
 */
export function mountMcp(router: Router, route: McpRoute): void {
	router.all('/mcp', async (request: HostRequest & McpRequest, response: HostResponse) => {
		if (request.method !== 'POST') {
			response.setHeader('Allow', 'POST');
			send(response, 405, 'application/json; charset=utf-8', JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed.' } }));

			return;
		}

		const requester = route.requesterFor(request);
		const controller = new AbortController();
		const stopWatching = route.watch(request, response, () => controller.abort());

		try {
			const origin = header(request, 'origin');

			// DNS rebinding: a browser sends its page's origin; MCP clients send none.
			if (origin !== null && origin !== originOf(route.publicUrl)) throw mcpRefused('mcp.origin');

			assertReady(requester);

			// The public role has an accountability and no user.
			if (!(request.accountability as { user?: unknown } | null | undefined)?.user) throw unidentifiedRequest();

			// Directus also accepts its session cookie, which a browser attaches on its own.
			// A bearer header cannot be added cross-site, and Directus prefers it to the cookie.
			if (!/^bearer [^ ]+$/i.test(header(request, 'authorization') ?? '')) throw mcpRefused('mcp.bearer');

			const data = route.dataFor(request);

			if ((await data.readSettings())?.mcp_enabled !== true) throw mcpOff();

			// Directus parses only JSON bodies; anything else was never read.
			if (!/^application\/json\s*(;|$)/i.test(header(request, 'content-type') ?? '')) throw requestInvalid('request.invalid.mcp_content_type');

			const headers = new Headers();

			for (const name of ['accept', 'content-type', 'mcp-protocol-version', 'mcp-method', 'mcp-name']) {
				const value = header(request, name);

				if (value !== null) headers.set(name, value);
			}

			const body = request.body;
			const answer = await serveMcp(
				new Request('http://localhost/pdf-studio/mcp', { method: 'POST', headers, body: JSON.stringify(body) }),
				body,
				{
					data,
					http: route.http,
					fonts: route.fonts,
					signal: controller.signal,
					describeError: (error) => {
						const [entry] = describeFailure(error, requester.locale).body.errors;
						const code = entry!.extensions.code;

						route.log(`[pdf-studio] ${code}: ${error instanceof Error ? error.message : String(error)}`);

						return `${code}: ${entry!.message}`;
					},
				},
			);

			const text = await answer.text();

			if (controller.signal.aborted) return;

			send(response, answer.status, answer.headers.get('content-type'), text);
		} catch (error) {
			if (!controller.signal.aborted) route.fail(response, error, requester.locale);
		} finally {
			stopWatching();
		}
	});
}

function send(response: HostResponse, status: number, contentType: string | null, body: string): void {
	response.status(status);
	if (contentType !== null && body !== '') response.setHeader('Content-Type', contentType);
	response.setHeader('Content-Length', String(Buffer.byteLength(body, 'utf8')));
	response.setHeader('Cache-Control', 'no-store');
	response.setHeader('X-Content-Type-Options', 'nosniff');
	response.end(body);
}

/** Express lowercases header names. */
function header(request: McpRequest, name: string): string | null {
	const value = request.headers?.[name];

	return typeof value === 'string' ? value : null;
}

function originOf(url: unknown): string | null {
	try {
		return new URL(String(url)).origin;
	} catch {
		// The default `PUBLIC_URL` is `/`: no browser origin is allowed then.
		return null;
	}
}
