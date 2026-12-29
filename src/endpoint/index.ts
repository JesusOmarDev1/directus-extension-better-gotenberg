import { PdfStudioError } from '../shared/errors.ts';
import { defineEndpoint } from '@directus/extensions-sdk';

import { mountMcp } from './mcp/route.ts';
import { createHttpPort } from '../generate/http.ts';
import { createFontsSource } from '../generate/fonts-node.ts';
import { createAccountableDataPort } from '../generate/accountable.ts';
import { isLanguageCode } from '../shared/validation.ts';
import { requestInvalid, unidentifiedRequest } from './diagnostics.ts';
import {
	PREVIEW_CONTENT_POLICY,
	assertReady,
	contentDisposition,
	describeFailure,
	listLanguages,
	parseSelection,
	previewRecord,
	streamDocument,
} from './handler.ts';
import type { Requester } from './handler.ts';
import { PREVIEW_CONTENT_TYPE } from './handler.ts';
import type { Router, Request, Response } from 'express';
import type { FontsDependencies } from '../generate/pipeline.ts';
import type { HttpPort } from '../generate/gotenberg.ts';
import type { DataPort, GenerateResult } from '../generate/types.ts';

/**
 * The endpoint entry (S6, L8).
 *
 * A content editor reaches the bundle here, over HTTP, with the identity Directus
 * already resolved for the request. No content role needs a permission over
 * `directus_flows` (L7, L8).
 *
 * Five routes, one response shape each:
 *
 * | Route                                  | Answer                                        |
 * | -------------------------------------- | --------------------------------------------- |
 * | `GET /preview/:collection/:id`          | `text/html; charset=utf-8`, one record.        |
 * | `GET /document/:collection/:id`         | `application/pdf`, `attachment`, one record.   |
 * | `GET /document/:collection?id=a&id=b`   | `application/zip`, `attachment`, a selection.  |
 * | `GET /languages/:collection`            | `application/json`, the selector's languages.  |
 * | `POST /mcp`                             | `application/json`, the MCP server.            |
 *
 * `?template=<id>` may only repeat the template assigned to the record's collection in
 * its configuration, and only as one integer id; a repeated, structured or non-integer
 * value is a bad request answered before any read (S2).
 *
 * Every read carries the request's accountability, with two deliberate configuration
 * exceptions: `pdf_settings` and the collection's template assignment key
 * (`directus_collections.meta.pdf_studio_template_ref`) are read as system, because
 * requiring editors to read either would break this path; the assignment lookup returns
 * the assigned template id alone (see `../generate/accountable.ts`).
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
	/** The host environment; `PUBLIC_URL` is read for the MCP origin check. */
	env?: Record<string, unknown>;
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
	 * The two exceptions are `pdf_settings` and the collection's template assignment
	 * key, which `createAccountableDataPort` reads as system configuration; the assignment read
	 * returns only the assigned template id; see `../generate/accountable.ts`.
	 */
	const dataFor = (request: RequestLike): DataPort => {
		const accountability = request.accountability;

		if (accountability === null || accountability === undefined) throw unidentifiedRequest();

		return createAccountableDataPort(
			{ services: context.services, database: context.database, getSchema: (options) => context.getSchema(options), logger: context.logger },
			accountability,
		);
	};

	mountMcp(router, {
		requesterFor,
		dataFor,
		http,
		fonts,
		watch: watchDisconnect,
		publicUrl: context.env?.PUBLIC_URL,
		log,
		fail: (response, error, locale) => fail(response, error, locale, log),
	});

	router.get('/preview/:collection/:id', async (request: Request & RequestLike, response: Response) => {
		const requester = requesterFor(request);

		try {
			// The gate comes first: an unready schema answers before any read (S3).
			assertReady(requester);

			const result = await previewRecord(
				{
					collection: text(request.params?.collection),
					id: text(request.params?.id),
					templateId: templateQuery(request.query),
					language: languageQuery(request.query),
				},
				dataFor(request),
				requester,
			);

			if (isDestroyed(response)) return;

			response.status(200);
			response.setHeader('Content-Type', PREVIEW_CONTENT_TYPE);
			response.setHeader('Content-Length', String(Buffer.byteLength(result.html, 'utf8')));
			response.setHeader('Content-Security-Policy', PREVIEW_CONTENT_POLICY);
			response.setHeader('X-Content-Type-Options', 'nosniff');
			response.setHeader('Cache-Control', 'no-store');
			response.end(result.html);
		} catch (error) {
			fail(response, error, requester.locale, log);
		}
	});

	router.get('/document/:collection/:id', async (request: Request & RequestLike, response: Response) => {
		const controller = new AbortController();
		const stopWatching = watchDisconnect(request, response, () => controller.abort());

		const requester = requesterFor(request);

		try {
			assertReady(requester);

			if (isDestroyed(response)) return;

			const result = await streamDocument(
				{
					collection: text(request.params?.collection),
					ids: request.params?.id,
					literalId: true,
					templateId: templateQuery(request.query),
					language: languageQuery(request.query),
					output: request.query?.output,
				},
				{ data: dataFor(request), http, fonts, signal: controller.signal },
				requester,
			);

			if (controller.signal.aborted || isDestroyed(response)) return;

			send(response, result, log);
		} catch (error) {
			if (controller.signal.aborted || isDestroyed(response)) return;

			fail(response, error, requester.locale, log);
		} finally {
			stopWatching();
		}
	});

	router.get('/document/:collection', async (request: Request & RequestLike, response: Response) => {
		const controller = new AbortController();
		const stopWatching = watchDisconnect(request, response, () => controller.abort());

		const requester = requesterFor(request);

		try {
			assertReady(requester);

			if (isDestroyed(response)) return;

			const result = await streamDocument(
				{
					collection: text(request.params?.collection),
					ids: parseSelection(request.query?.id),
					templateId: templateQuery(request.query),
					language: languageQuery(request.query),
					output: request.query?.output,
				},
				{ data: dataFor(request), http, fonts, signal: controller.signal },
				requester,
			);

			if (controller.signal.aborted || isDestroyed(response)) return;

			send(response, result, log);
		} catch (error) {
			if (controller.signal.aborted || isDestroyed(response)) return;

			fail(response, error, requester.locale, log);
		} finally {
			stopWatching();
		}
	});

	router.get('/languages/:collection', async (request: Request & RequestLike, response: Response) => {
		const requester = requesterFor(request);

		try {
			assertReady(requester);

			const languages = await listLanguages(
				{ collection: text(request.params?.collection), templateId: templateQuery(request.query) },
				dataFor(request),
				requester,
			);

			if (isDestroyed(response)) return;

			const body = JSON.stringify({ data: languages });

			response.status(200);
			response.setHeader('Content-Type', 'application/json; charset=utf-8');
			response.setHeader('Content-Length', String(Buffer.byteLength(body, 'utf8')));
			response.setHeader('X-Content-Type-Options', 'nosniff');
			response.setHeader('Cache-Control', 'no-store');
			response.end(body);
		} catch (error) {
			fail(response, error, requester.locale, log);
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
function send(response: Response, result: GenerateResult, log: (message: string) => void): void {
	if (isDestroyed(response)) return;

	const body = Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);

	response.status(200);
	response.setHeader('Content-Type', result.contentType);
	response.setHeader('Content-Length', String(body.byteLength));
	response.setHeader('Content-Disposition', contentDisposition(result.filename));
	// Tells the Studio dialog that its unencrypted copy is not the file to hand out.
	if (result.protected) response.setHeader('X-PDF-Studio-Protected', 'true');
	// A fixed token, never the stored value: Studio words the warning itself.
	if (result.unreadablePasses) {
		response.setHeader('X-PDF-Studio-Warning', 'optimize-passes-unreadable');
		log('[pdf-studio] the stored optimize_passes cannot be read; all optimization passes ran');
	}
	response.setHeader('X-Content-Type-Options', 'nosniff');
	response.setHeader('Cache-Control', 'no-store');
	response.end(body);
}

/** Answers one failure as neutral JSON. Never a stack trace, never a partial body. */
function fail(response: Response, error: unknown, locale: string | null | undefined, log: (message: string) => void): void {
	const failure = describeFailure(error, locale);

	log(`[pdf-studio] ${failure.body.errors[0]?.extensions.code ?? 'unknown'}: ${describeForLog(error, locale)}`);

	if (isDestroyed(response)) return;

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

type EventSource = {
	on?(event: string, listener: () => void): unknown;
	off?(event: string, listener: () => void): unknown;
	removeListener?(event: string, listener: () => void): unknown;
};

/** Watches requester disconnects and always removes the listeners it attached. */
function watchDisconnect(request: unknown, response: unknown, onDisconnect: () => void): () => void {
	const listeners: { source: EventSource; event: string; listener: () => void }[] = [];

	const listen = (source: unknown, event: string): void => {
		if (source === null || typeof source !== 'object') return;

		const target = source as EventSource;

		if (typeof target.on !== 'function') return;

		target.on(event, onDisconnect);
		listeners.push({ source: target, event, listener: onDisconnect });
	};

	listen(response, 'close');
	listen(request, 'aborted');

	let stopped = false;

	return () => {
		if (stopped) return;

		stopped = true;

		for (const { source, event, listener } of listeners) {
			if (typeof source.off === 'function') source.off(event, listener);
			else source.removeListener?.(event, listener);
		}

		listeners.length = 0;
	};
}

function isDestroyed(response: Response): boolean {
	return (response as { destroyed?: unknown }).destroyed === true;
}

/** The server side detail for the log; it never reaches the caller. */
function describeForLog(error: unknown, locale?: string | null): string {
	if (error instanceof PdfStudioError) return `${error.name}: ${error.messageFor(locale)}`;

	return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** A logger that cannot fail the response it is logging. */
function logFailure(logger: unknown): (message: string) => void {
	const target = logger as { error?: (message: string) => void } | undefined;

	return (message) => {
		try {
			// Messages quote request values: a line break or escape in one must not write a
			// second log line or drive the operator's terminal.
			target?.error?.(message.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (character) =>
				`\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`));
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

/**
 * The `template` query parameter, parsed strictly (S2).
 *
 * Absent means "use the template assigned to the collection". Present means exactly one
 * positive integer id: a repeated parameter arrives as an array, a structured one as an
 * object, and anything else is not an id. Every one of those is refused as a bad request
 * before the request reaches the pipeline, so no malformed value is ever silently dropped
 * or coerced to its first element.
 */
function templateQuery(query: Record<string, unknown> | undefined): string | null {
	if (query === null || query === undefined || !Object.hasOwn(query, 'template')) return null;

	const raw = query.template;

	if (typeof raw === 'string') {
		const value = raw.trim();

		// The assignment is a nullable integer column (T1); a leading zero, a sign, a
		// decimal or any other text is not a template id.
		if (/^[1-9][0-9]*$/.test(value)) return value;
	}

	throw requestInvalid('request.invalid.template');
}

/** The `lang` query parameter, as strict as `template`: absent, or exactly one language code (S16). */
function languageQuery(query: Record<string, unknown> | undefined): string | null {
	if (query === null || query === undefined || !Object.hasOwn(query, 'lang')) return null;

	const raw = query.lang;

	if (typeof raw === 'string' && isLanguageCode(raw.trim())) return raw.trim();

	throw requestInvalid('request.invalid.lang');
}

export default defineEndpoint({
	id: 'pdf-studio',
	handler: (router, context) => mountEndpoint(router, context as unknown as EndpointContext),
});
