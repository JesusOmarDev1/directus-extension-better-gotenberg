import { generate, uniqueIds } from '../generate/pipeline.ts';
import { previewHtml, templateLanguages } from '../generate/record.ts';
import { ERROR_CODES, PDF_STUDIO_CODES, PdfStudioError, notReady } from '../shared/errors.ts';
import type { PdfStudioErrorCode } from '../shared/errors.ts';
import { getFailure, isReady } from '../shared/readiness.ts';
import { notReadyForRequester, requestInvalid, type InvalidRequestKey } from './diagnostics.ts';
import type { GenerateDependencies } from '../generate/pipeline.ts';
import type { DataPort, GenerateResult, Language } from '../generate/types.ts';

/**
 * The endpoint behaviour (S6, L8).
 *
 * The endpoint is the editor path: it renders one record as HTML for a preview, and
 * it generates and hands back the deliverable for one record or a selection. Both
 * shapes reuse `src/generate/` unchanged, so template resolution, the readiness gate
 * and every diagnostic stay in one place.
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
	throw requester.admin === true ? notReady(detail) : notReadyForRequester();
}

export type PreviewRequest = {
	collection: string;
	id: string;
	/** The `template` query parameter; it may only repeat the collection's assigned id (S2). */
	templateId?: string | null;
	/** The `lang` query parameter (S16). */
	language?: string | null;
};

export type PreviewResult = {
	html: string;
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

	const collection = required(request.collection, 'request.invalid.preview_collection');
	const id = required(request.id, 'request.invalid.preview_id');

	return { html: await previewHtml({ collection, id, templateId: request.templateId, language: request.language }, data) };
}

/** The languages the Studio selector offers for a collection (S17). */
export async function listLanguages(
	request: { collection: string; templateId?: string | null },
	data: DataPort,
	requester: Requester = {},
): Promise<Language[]> {
	assertReady(requester);

	const collection = required(request.collection, 'request.invalid.document_collection');

	return templateLanguages({ collection, templateId: request.templateId }, data);
}

export type DocumentRequest = {
	collection: string;
	/** The `id` query value or path segment, exactly as the request carried it. */
	ids: unknown;
	/**
	 * True when `ids` is the `:id` path segment: it is one literal record id, so a
	 * comma in it is part of the id rather than a separator.
	 */
	literalId?: boolean;
	/** The `template` query parameter; it may only repeat the collection's assigned id (S2). */
	templateId?: string | null;
	/** The `lang` query parameter (S16). */
	language?: string | null;
	/**
	 * `merged` combines a selection into one PDF; `zip` (or absent) returns separate PDFs.
	 * `preview`, on the one-record route only, is the unencrypted copy the Studio dialog shows.
	 */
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
 * One record is one PDF and a selection is one ZIP (or one merged PDF when requested),
 * capped by the effective batch limit; the whole result is in memory before the caller
 * writes a byte, so a run that fails has nothing to send and nothing was persisted.
 */
export async function streamDocument(
	request: DocumentRequest,
	dependencies: DocumentDependencies,
	requester: Requester = {},
): Promise<GenerateResult> {
	assertReady(requester);

	const collection = required(request.collection, 'request.invalid.document_collection');
	const ids = request.literalId === true ? literalSelection(request.ids) : parseSelection(request.ids);

	if (ids.length === 0) throw requestInvalid('request.invalid.document_ids');

	return generate(
		{
			collection,
			ids,
			templateId: request.templateId ?? null,
			language: request.language ?? null,
			output: parseOutput(request.output, request.literalId === true),
			filenameSuffix: null,
		},
		dependencies,
	);
}

function parseOutput(value: unknown, single: boolean): 'zip' | 'merged' | 'preview' | null {
	if (value === null || value === undefined) return null;

	const text = typeof value === 'string' ? value.trim().toLowerCase() : '';

	if (text === '') return null;
	if (text === 'zip' || text === 'merged' || (single && text === 'preview')) return text;

	throw requestInvalid('request.invalid.output');
}

/** The `:id` path segment is one literal id; commas inside it stay part of the id. */
function literalSelection(value: unknown): string[] {
	if (value === null || value === undefined) return [];

	if (typeof value !== 'string' && typeof value !== 'number') return [];

	return uniqueIds([value]);
}

/**
 * The record ids carried by a query value: a repeated `id` parameter arrives as an
 * array, a comma separated list arrives as one string, and both may be mixed. Repeats
 * and blanks are dropped; selection order is kept.
 */
export function parseSelection(value: unknown): string[] {
	const raw: unknown[] = [];

	const visit = (node: unknown, depth: number): void => {
		if (depth > 3 || node === null || node === undefined) return;

		if (Array.isArray(node)) {
			for (const item of node) visit(item, depth + 1);

			return;
		}

		if (typeof node === 'string') {
			raw.push(...node.split(','));

			return;
		}

		if (typeof node === 'number' && Number.isFinite(node)) raw.push(node);
	};

	visit(value, 0);

	return uniqueIds(raw);
}

/** One error payload entry, in the shape the Directus API itself answers with. */
export type FailureEntry = {
	message: string;
	extensions: { code: string; records?: readonly string[] };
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
export const STATUS_BY_CODE = Object.fromEntries(
	PDF_STUDIO_CODES.map((code) => [code, ERROR_CODES[code].status]),
) as Record<PdfStudioErrorCode, number>;

const INTERNAL_CODE = 'PDF_STUDIO_INTERNAL_ERROR';
const INTERNAL_MESSAGE = 'PDF Studio could not complete the request. Check the Directus log for the details.';

export function describeFailure(error: unknown, locale?: string | null): Failure {
	if (error instanceof PdfStudioError) {
		return {
			status: ERROR_CODES[error.code].status,
			body: {
				errors: [{
					message: error.messageFor(locale),
					extensions: { code: error.code, ...(error.records && { records: error.records }) },
				}],
			},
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
function required(value: unknown, key: InvalidRequestKey): string {
	const text = typeof value === 'string' ? value.trim() : '';

	if (text === '') throw requestInvalid(key);

	return text;
}
