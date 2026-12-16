import { defineEndpoint } from '@directus/extensions-sdk';

import { createHttpPort } from '../generate/http.ts';
import { createFontsSource } from '../generate/fonts-node.ts';
import { endpointDataPort } from './data.ts';
import { unidentifiedRequest } from './diagnostics.ts';
import {
	PREVIEW_CONTENT_POLICY,
	assertReady,
	contentDisposition,
	describeFailure,
	parseSelection,
	previewRecord,
	streamDocument,
} from './handler.ts';
import type { Requester } from './handler.ts';
import type { Router, Request, Response } from 'express';
import type { FontsDependencies } from '../generate/pipeline.ts';
import type { HttpPort } from '../generate/gotenberg.ts';
import type { DataPort, GenerateResult } from '../generate/types.ts';

/**
 * The endpoint entry (S6, L8).
 *
 * A content editor reaches the bundle here, over HTTP, with the identity Directus
 * already resolved for the request. Flows stay the admin and automation path, which
 * is why no content role needs a permission over `directus_flows` (L7, L8).
 *
 * Three routes, one response shape each:
 *
 * | Route                                  | Answer                                        |
 * | -------------------------------------- | --------------------------------------------- |
 * | `GET /preview/:collection/:id`          | `text/html; charset=utf-8`, one record.        |
 * | `GET /document/:collection/:id`         | `application/pdf`, `attachment`, one record.   |
 * | `GET /document/:collection?id=a&id=b`   | `application/zip`, `attachment`, a selection.  |
 *
 * `?template=<id>` selects a template on any of them; without it the template is
 * resolved from the record's collection, exactly as for the operation.
 *
 * Every read carries the request's accountability, with one deliberate exception:
 * `pdf_settings` is read as system, because it is administrator-owned operational
 * configuration and requiring editors to read it would break this path (see `./data.ts`).
 *
 * Nothing is persisted: there is no Files port in this path, the deliverable is built
 * in memory and written once, and a failure answers a neutral JSON body instead of
 * bytes, so a caller can never mistake a half response for a document.
 *
 * A closed readiness gate is answered per audience (S7): an administrator receives the
 * exact schema conflict, because they can correct it, and every other requester
 * receives a neutral unavailable message. The conflict itself is always logged, so
 * hiding it from a requester never loses it.
 */

/** What the endpoint reads from the context the host passes to `handler`. */
export type EndpointContext = {
	services: unknown;
	database: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
	logger?: unknown;
};

/** Ports a test may replace; production builds them from the host. */
export type EndpointPorts = {
	http?: HttpPort;
	/** The operator's font tree (S13); production resolves it from the host. */
	fonts?: FontsDependencies | null;
};

/** The parts of the request this endpoint reads. */
type RequestLike = {
	params?: Record<string, unknown>;
	query?: Record<string, unknown>;
	/** The request headers; only `Directus-Locale` is read from them (S11). */
	headers?: unknown;
	/** Resolved by Directus for this request; never replaced by a system context. */
	accountability?: unknown;
};

/**
 * The header a client uses to ask for a message language (S11).
 *
 * Directus itself does not set it and the API owns no extension-translation loading,
 * so this is a bundle convention on top of a normal request header: a caller that
 * sends `Directus-Locale: es-MX` gets the Spanish diagnostics, and every caller that
 * does not gets `en-US`. It only chooses wording, never a permission or a value.
 */
const LOCALE_HEADER = 'Directus-Locale';

export function mountEndpoint(router: Router, context: EndpointContext, ports: EndpointPorts = {}): void {
	const http = ports.http ?? createHttpPort();
	const fonts = ports.fonts === undefined ? createFontsSource() : ports.fonts;
	const log = logFailure(context.logger);

	/** The readiness audience of one request: never a read, only a flag the host set. */
	const requesterFor = (request: RequestLike): Requester => ({
		admin: isAdmin(request.accountability),
		locale: headerValue(request.headers, LOCALE_HEADER),
		report: (detail) => log(`[pdf-studio] the readiness gate is closed: ${detail}`),
	});

	/**
	 * One `DataPort` per request, so every record, template and theme read is
	 * permission checked for the requester and the schema cache stays per request.
	 * An absent accountability is refused rather than passed down: `ItemsService`
	 * without one reads as the system user (S7).
	 *
	 * The single exception is `pdf_settings`, which `endpointDataPort` reads as system
	 * because it is administrator-owned operational configuration; see `./data.ts`.
	 */
	const dataFor = (request: RequestLike): DataPort => {
		const accountability = request.accountability;

		if (accountability === null || accountability === undefined) throw unidentifiedRequest();

		return endpointDataPort(
			{ services: context.services, database: context.database, getSchema: (options) => context.getSchema(options) },
			accountability,
		);
	};

	router.get('/preview/:collection/:id', async (request: Request & RequestLike, response: Response) => {
		try {
			const requester = requesterFor(request);

			// The gate comes first: an unready schema answers before any read (S3).
			assertReady(requester);

			const result = await previewRecord(
				{
					collection: text(request.params?.collection),
					id: text(request.params?.id),
					templateId: optionalText(request.query?.template),
				},
				dataFor(request),
				requester,
			);

			response.status(200);
			response.setHeader('Content-Type', result.contentType);
			response.setHeader('Content-Length', String(Buffer.byteLength(result.html, 'utf8')));
			response.setHeader('Content-Security-Policy', PREVIEW_CONTENT_POLICY);
			response.setHeader('X-Content-Type-Options', 'nosniff');
			response.setHeader('Cache-Control', 'no-store');
			response.end(result.html);
		} catch (error) {
			fail(response, error, log);
		}
	});

	router.get('/document/:collection/:id', async (request: Request & RequestLike, response: Response) => {
		try {
			const requester = requesterFor(request);

			assertReady(requester);

			const result = await streamDocument(
				{
					collection: text(request.params?.collection),
					ids: request.params?.id,
					templateId: optionalText(request.query?.template),
					output: request.query?.output,
				},
				{ data: dataFor(request), http, fonts },
				requester,
			);

			send(response, result);
		} catch (error) {
			fail(response, error, log);
		}
	});

	router.get('/document/:collection', async (request: Request & RequestLike, response: Response) => {
		try {
			const requester = requesterFor(request);

			assertReady(requester);

			const result = await streamDocument(
				{
					collection: text(request.params?.collection),
					ids: parseSelection(request.query?.id),
					templateId: optionalText(request.query?.template),
					output: request.query?.output,
				},
				{ data: dataFor(request), http, fonts },
				requester,
			);

			send(response, result);
		} catch (error) {
			fail(response, error, log);
		}
	});
}

/**
 * Writes the deliverable.
 *
 * Every byte is already in memory, so the headers and the body are written once, at
 * the end, with an explicit `Content-Length`: a truncated response is a transport
 * error for the caller instead of a document that looks complete.
 */
function send(response: Response, result: GenerateResult): void {
	const body = Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);

	response.status(200);
	response.setHeader('Content-Type', result.contentType);
	response.setHeader('Content-Length', String(body.byteLength));
	response.setHeader('Content-Disposition', contentDisposition(result.filename));
	response.setHeader('X-Content-Type-Options', 'nosniff');
	response.setHeader('Cache-Control', 'no-store');
	response.end(body);
}

/** Answers one failure as neutral JSON. Never a stack trace, never a partial body. */
function fail(response: Response, error: unknown, log: (message: string) => void): void {
	const failure = describeFailure(error);

	log(`[pdf-studio] ${failure.body.errors[0]?.extensions.code ?? 'unknown'}: ${describeForLog(error)}`);

	// A response that already started cannot be corrected: tear it down so the caller
	// sees a broken transfer rather than a short document that claims success.
	if (response.headersSent) {
		response.destroy();

		return;
	}

	const body = JSON.stringify(failure.body);

	response.status(failure.status);
	response.setHeader('Content-Type', 'application/json; charset=utf-8');
	response.setHeader('Content-Length', String(Buffer.byteLength(body, 'utf8')));
	response.setHeader('Cache-Control', 'no-store');
	response.setHeader('X-Content-Type-Options', 'nosniff');
	response.end(body);
}

/** The server side detail for the log; it never reaches the caller. */
function describeForLog(error: unknown): string {
	return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** A logger that cannot fail the response it is logging. */
function logFailure(logger: unknown): (message: string) => void {
	const target = logger as { error?: (message: string) => void } | undefined;

	return (message) => {
		try {
			target?.error?.(message);
		} catch {
			// Logging is best effort: the response is what decides the request.
		}
	};
}

/**
 * Reads the admin flag the host resolved for this request.
 *
 * It is read, never trusted as a permission of its own: it decides the wording of a
 * readiness answer, and every actual read still goes through `accountability`.
 */
function isAdmin(accountability: unknown): boolean {
	if (accountability === null || typeof accountability !== 'object') return false;

	return (accountability as { admin?: unknown }).admin === true;
}

/**
 * One header value, matched without regard to case (Express lowercases the names it
 * exposes) and without trusting its type: anything but a non-empty string is absent.
 */
function headerValue(headers: unknown, name: string): string | null {
	if (headers === null || typeof headers !== 'object') return null;

	const target = name.toLowerCase();

	for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
		if (key.toLowerCase() !== target) continue;

		const first = Array.isArray(value) ? value[0] : value;

		if (typeof first !== 'string') return null;

		const trimmed = first.trim();

		return trimmed === '' ? null : trimmed;
	}

	return null;
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function optionalText(value: unknown): string | null {
	const first = Array.isArray(value) ? value[0] : value;
	const trimmed = text(first);

	return trimmed === '' ? null : trimmed;
}

export default defineEndpoint({
	id: 'pdf-studio',
	handler: (router, context) => mountEndpoint(router, context as unknown as EndpointContext),
});
