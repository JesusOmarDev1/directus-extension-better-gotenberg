import { composeDocument } from '../generate/document.ts';
import { fieldUnavailable, recordUnreadable } from '../generate/diagnostics.ts';
import { generate } from '../generate/pipeline.ts';
import { loadTemplate, loadTheme } from '../generate/template.ts';
import { renderTemplate } from '../render/index.ts';
import { PdfStudioError, notReady } from '../shared/errors.ts';
import { getFailure, isReady } from '../shared/readiness.ts';
import { notReadyForRequester, requestInvalid } from './diagnostics.ts';
import type { ComposedDocument } from '../generate/document.ts';
import type { GenerateDependencies } from '../generate/pipeline.ts';
import type { DataPort, GenerateResult } from '../generate/types.ts';

/**
 * The endpoint behaviour (S6, L8).
 *
 * The endpoint is the editor path: it renders one record as HTML for a preview, and
 * it generates and hands back the deliverable for one record or a selection. Both
 * shapes reuse `src/generate/` unchanged, so template resolution, the readiness gate
 * and every diagnostic are the same ones the operation uses.
 *
 * Nothing here writes: there is no Files port, and the deliverable leaves as the
 * return value, so a failure anywhere produces no bytes to send.
 */

/** The preview is HTML, in UTF-8, and is rendered inline by the editor's browser. */
export const PREVIEW_CONTENT_TYPE = 'text/html; charset=utf-8';

/**
 * A preview runs in the editor's browser, so the response is locked down to what a
 * composed document can actually reference: inline styles it was given, and `data:`
 * images whose bytes were validated on the server. Composition already removed
 * scripts and refused remote references; this makes the browser enforce it too.
 */
export const PREVIEW_CONTENT_POLICY = [
	"default-src 'none'",
	"style-src 'unsafe-inline'",
	'img-src data:',
	"base-uri 'none'",
	"form-action 'none'",
	"frame-ancestors 'self'",
].join('; ');

/**
 * Who is asking, for the readiness answer only.
 *
 * A closed gate is one fact with two audiences (S7): an administrator is the one who
 * can correct a schema conflict, so they get the exact detail; everyone else gets a
 * message that names no collection, field or interface. The detail is reported either
 * way, so it always reaches the log.
 */
export type Requester = {
	/** True only when the request's accountability says `admin`. */
	admin?: boolean;
	/** Receives the exact initialization detail whenever the gate is closed. */
	report?: (detail: string) => void;
	/** The locale its messages are written in (S11); absent means `en-US`. */
	locale?: string | null;
};

/** The readiness gate, evaluated before anything else a route does (S3). */
export function assertReady(requester: Requester = {}): void {
	if (isReady()) return;

	const detail = getFailure();

	requester.report?.(detail);

	// The same code either way, so the status is unchanged: only the wording differs.
	throw requester.admin === true ? notReady(detail) : notReadyForRequester(requester.locale);
}

export type PreviewRequest = {
	collection: string;
	id: string;
	/** The `template` query parameter; empty resolves the template from the collection. */
	templateId?: string | null;
};

export type PreviewResult = {
	html: string;
	contentType: string;
};

/**
 * Renders one existing record as a complete HTML document.
 *
 * No settings are read and the engine is never called: a preview must work for a
 * collection an editor may look at, whether or not Gotenberg is reachable.
 */
export async function previewRecord(
	request: PreviewRequest,
	data: DataPort,
	requester: Requester = {},
): Promise<PreviewResult> {
	assertReady(requester);

	const collection = required(request.collection, 'The preview needs a collection in the path: /pdf-studio/preview/:collection/:id.');
	const id = required(request.id, 'The preview needs a record id in the path: /pdf-studio/preview/:collection/:id.');

	const template = await loadTemplate(data, {
		collection,
		templateId: request.templateId ?? null,
		locale: requester.locale,
	});
	const theme = await loadTheme(data, template.theme, requester.locale);
	const rows = await data.readRecords(collection, [id]);
	const record = rows[0];

	if (record === null || record === undefined) throw recordUnreadable(1, [id], requester.locale);

	let rendered: string;
	let header: string | null;
	let footer: string | null;

	try {
		rendered = renderTemplate(template.html, record);
		header = template.headerHtml === null ? null : renderTemplate(template.headerHtml, record);
		footer = template.footerHtml === null ? null : renderTemplate(template.footerHtml, record);
	} catch (error) {
		throw fieldUnavailable(id, error instanceof Error ? error : new Error(String(error)), requester.locale);
	}

	const composed = composeDocument({
		renderedHtml: rendered,
		headerHtml: header,
		footerHtml: footer,
		templateCss: template.css,
		themeCss: theme?.css ?? null,
		locale: requester.locale,
	});

	return { html: inlineStylesheets(composed), contentType: PREVIEW_CONTENT_TYPE };
}

export type DocumentRequest = {
	collection: string;
	/** The `id` query value or path segment, exactly as the request carried it. */
	ids: unknown;
	/** The `template` query parameter; empty resolves the template from the collection. */
	templateId?: string | null;
	/** `merged` combines a selection into one PDF; `zip` (or absent) returns separate PDFs. */
	output?: unknown;
};

/**
 * What generation needs here: the request's data port, the engine transport and the
 * operator's font tree (S13). The preview path passes no fonts: an HTML preview in the
 * editor's browser cannot resolve a part name, so it composes the stylesheets only.
 */
export type DocumentDependencies = GenerateDependencies;

/**
 * Generates the deliverable for one record or a selection and returns it as bytes.
 *
 * One record is one PDF and a selection is one ZIP, with `pdf_settings.batch_size` as
 * the cap; the whole result is in memory before the caller writes a byte, so a run
 * that fails has nothing to send and nothing was persisted.
 */
export async function streamDocument(
	request: DocumentRequest,
	dependencies: DocumentDependencies,
	requester: Requester = {},
): Promise<GenerateResult> {
	assertReady(requester);

	const collection = required(request.collection, 'The endpoint needs a collection in the path: /pdf-studio/document/:collection/:id.');
	const ids = parseSelection(request.ids);

	if (ids.length === 0) {
		throw requestInvalid(
			'The endpoint needs at least one record id: add it to the path (/pdf-studio/document/:collection/:id) or as a repeated or comma separated id query parameter.',
		);
	}

	return generate(
		{
			collection,
			ids,
			templateId: request.templateId ?? null,
			output: parseOutput(request.output),
			filenameSuffix: null,
			locale: requester.locale,
		},
		dependencies,
	);
}

function parseOutput(value: unknown): 'zip' | 'merged' | null {
	if (value === null || value === undefined) return null;

	const text = typeof value === 'string' ? value.trim().toLowerCase() : '';

	if (text === '') return null;
	if (text === 'zip' || text === 'merged') return text;

	throw requestInvalid('The output query parameter must be "zip" or "merged".');
}

/**
 * The record ids carried by a query value: a repeated `id` parameter arrives as an
 * array, a comma separated list arrives as one string, and both may be mixed. Repeats
 * and blanks are dropped; selection order is kept.
 */
export function parseSelection(value: unknown): string[] {
	const seen = new Set<string>();
	const ids: string[] = [];

	const push = (raw: unknown): void => {
		if (raw === null || raw === undefined) return;

		const id = String(raw).trim();

		if (id === '' || seen.has(id)) return;

		seen.add(id);
		ids.push(id);
	};

	const visit = (node: unknown, depth: number): void => {
		if (depth > 3 || node === null || node === undefined) return;

		if (Array.isArray(node)) {
			for (const item of node) visit(item, depth + 1);

			return;
		}

		if (typeof node === 'string') {
			for (const part of node.split(',')) push(part);

			return;
		}

		if (typeof node === 'number' && Number.isFinite(node)) push(node);
	};

	visit(value, 0);

	return ids;
}

/** One error payload entry, in the shape the Directus API itself answers with. */
export type FailureEntry = {
	message: string;
	extensions: { code: string };
};

export type Failure = {
	status: number;
	body: { errors: FailureEntry[] };
};

/**
 * What a caller sees for one failure.
 *
 * A bundle diagnostic keeps its own neutral message, because those messages are
 * written to be shown. Anything else becomes one generic answer: an unexpected
 * error's text may quote a connection string or a field value, so it never leaves
 * the process.
 */
const STATUS_BY_CODE: Record<string, number> = {
	PDF_STUDIO_NOT_READY: 503,
	PDF_STUDIO_REQUEST_INVALID: 400,
	PDF_STUDIO_UNIDENTIFIED_REQUEST: 401,
	PDF_STUDIO_NO_RECORDS: 400,
	PDF_STUDIO_BATCH_TOO_LARGE: 413,
	PDF_STUDIO_RECORD_UNREADABLE: 403,
	PDF_STUDIO_THEME_UNAVAILABLE: 403,
	PDF_STUDIO_TEMPLATE_INVALID: 500,
	PDF_STUDIO_FIELD_UNAVAILABLE: 500,
	PDF_STUDIO_REMOTE_RESOURCE: 500,
	PDF_STUDIO_ASSET_MISSING: 500,
	PDF_STUDIO_ASSET_INVALID: 500,
	PDF_STUDIO_FONT_CONFLICT: 500,
	PDF_STUDIO_THEME_IN_USE: 409,
	PDF_STUDIO_INVALID_CONFIGURATION: 500,
	PDF_STUDIO_SETTINGS_INVALID: 500,
	PDF_STUDIO_OPTIONS_INVALID: 400,
	PDF_STUDIO_PAYLOAD_INVALID: 500,
	PDF_STUDIO_ENGINE_FAILED: 502,
	PDF_STUDIO_ENGINE_TIMEOUT: 504,
	PDF_STUDIO_UPLOAD_FAILED: 500,
};

const INTERNAL_CODE = 'PDF_STUDIO_INTERNAL_ERROR';
const INTERNAL_MESSAGE = 'PDF Studio could not complete the request. Check the Directus log for the details.';

export function describeFailure(error: unknown): Failure {
	if (error instanceof PdfStudioError) {
		return {
			status: STATUS_BY_CODE[error.code] ?? 500,
			body: { errors: [{ message: error.message, extensions: { code: error.code } }] },
		};
	}

	return {
		status: 500,
		body: { errors: [{ message: INTERNAL_MESSAGE, extensions: { code: INTERNAL_CODE } }] },
	};
}

/**
 * A `Content-Disposition` value for a generated filename.
 *
 * The readable name is emitted twice: an ASCII only `filename` for old clients, and
 * the exact name as an RFC 5987 `filename*`. Quotes, backslashes and control
 * characters are replaced in the plain form and percent encoded in the encoded form,
 * so no part of a filename can start a new header or break out of the quoted string.
 */
export function contentDisposition(filename: string): string {
	const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');

	return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(filename)}`;
}

function encodeRfc5987(value: string): string {
	return encodeURIComponent(value).replace(/['()*]/g, (character) =>
		`%${character.charCodeAt(0).toString(16).toUpperCase()}`,
	);
}

/** A required, trimmed request value. */
function required(value: unknown, detail: string): string {
	const text = typeof value === 'string' ? value.trim() : '';

	if (text === '') throw requestInvalid(detail);

	return text;
}

/**
 * Turns the composed document's stylesheet links into inline `style` elements.
 *
 * Composition addresses its stylesheets by the names the converter serves them under,
 * which a browser cannot resolve: the preview would lose every style. The stylesheets
 * are the ones composition already validated, and `</style` is escaped so a stylesheet
 * cannot end the element early.
 */
function inlineStylesheets(document: ComposedDocument): string {
	let html = document.html;

	for (const asset of document.assets) {
		const link = `<link rel="stylesheet" href="${asset.name}">`;
		const style = `<style data-asset="${asset.name}">\n${asset.text.replace(/<\/style/gi, '<\\/style')}\n</style>`;

		html = html.replace(link, style);
	}

	return html;
}
