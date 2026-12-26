/**
 * Errors raised by this bundle.
 *
 * A plain subclass is used on purpose: `@directus/errors` is available inside the
 * API process, but importing it would add a runtime dependency the bundler has to
 * treat as external. The message and the `code` are what the API log and response
 * show, so both stay stable and actionable.
 */
export type FailureKind = 'configuration' | 'timeout' | 'engine' | 'busy' | 'template' | 'access' | 'other';

/** The Studio page where an administrator fixes the cause. */
export type FailureTarget = 'collection' | 'template' | 'settings' | 'policies';

type ErrorCodeRecord = {
	/** The HTTP status the endpoint answers with. */
	status: number;
	/** Selects the Studio wording (`failure.<kind>.*`). */
	kind: FailureKind;
	target?: FailureTarget;
	/** Whether Studio offers to try the same request again. */
	retry: boolean;
	/**
	 * Whether the message is safe to copy into the failure details. The others may quote
	 * a setting value, an engine or renderer text, or a server path.
	 */
	copyMessage: boolean;
};

/** One record per code; the endpoint and Studio derive what they do with it from here. */
export const ERROR_CODES = {
	PDF_STUDIO_NOT_READY: { status: 503, kind: 'other', retry: true, copyMessage: false },
	PDF_STUDIO_REQUEST_INVALID: { status: 400, kind: 'other', retry: true, copyMessage: true },
	PDF_STUDIO_UNIDENTIFIED_REQUEST: { status: 401, kind: 'other', retry: true, copyMessage: false },
	PDF_STUDIO_NO_RECORDS: { status: 400, kind: 'other', retry: true, copyMessage: false },
	// The same selection meets the same batch limit again (S25).
	PDF_STUDIO_BATCH_TOO_LARGE: { status: 413, kind: 'other', retry: false, copyMessage: true },
	PDF_STUDIO_RECORD_UNREADABLE: { status: 403, kind: 'access', target: 'policies', retry: false, copyMessage: true },
	PDF_STUDIO_THEME_UNAVAILABLE: { status: 403, kind: 'template', target: 'template', retry: false, copyMessage: true },
	PDF_STUDIO_TEMPLATE_INVALID: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: true },
	PDF_STUDIO_FIELD_UNAVAILABLE: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: false },
	// The record holds no password, so it is fixed in the data and the request can be repeated.
	PDF_STUDIO_PASSWORD_EMPTY: { status: 422, kind: 'other', retry: true, copyMessage: true },
	PDF_STUDIO_REMOTE_RESOURCE: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: false },
	PDF_STUDIO_ASSET_MISSING: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: false },
	PDF_STUDIO_ASSET_INVALID: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: false },
	PDF_STUDIO_FONT_CONFLICT: { status: 500, kind: 'other', retry: true, copyMessage: false },
	PDF_STUDIO_THEME_IN_USE: { status: 409, kind: 'other', retry: true, copyMessage: false },
	PDF_STUDIO_INVALID_CONFIGURATION: { status: 500, kind: 'configuration', target: 'collection', retry: false, copyMessage: false },
	PDF_STUDIO_SETTINGS_INVALID: { status: 500, kind: 'configuration', target: 'settings', retry: false, copyMessage: false },
	PDF_STUDIO_PAYLOAD_INVALID: { status: 500, kind: 'other', retry: true, copyMessage: false },
	PDF_STUDIO_ENGINE_FAILED: { status: 502, kind: 'engine', target: 'settings', retry: true, copyMessage: false },
	PDF_STUDIO_ENGINE_TIMEOUT: { status: 504, kind: 'timeout', target: 'settings', retry: true, copyMessage: true },
	PDF_STUDIO_ENGINE_BUSY: { status: 503, kind: 'busy', retry: true, copyMessage: true },
	PDF_STUDIO_TEMPLATE_SYNTAX: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: false },
	PDF_STUDIO_TEMPLATE_VALUE: { status: 500, kind: 'template', target: 'template', retry: false, copyMessage: false },
	PDF_STUDIO_MCP_OFF: { status: 403, kind: 'other', retry: false, copyMessage: true },
	PDF_STUDIO_MCP_REFUSED: { status: 403, kind: 'other', retry: false, copyMessage: true },
	PDF_STUDIO_INTERNAL_ERROR: { status: 500, kind: 'other', retry: true, copyMessage: true },
} as const satisfies Record<string, ErrorCodeRecord>;

export type PdfStudioErrorCode = keyof typeof ERROR_CODES;

export const PDF_STUDIO_CODES = Object.keys(ERROR_CODES) as PdfStudioErrorCode[];

/** The record of a code received from a response, which may not be one of this bundle's. */
export function errorCodeRecord(code: string | null): ErrorCodeRecord | undefined {
	return code !== null && Object.hasOwn(ERROR_CODES, code) ? ERROR_CODES[code as PdfStudioErrorCode] : undefined;
}

/** A message as given, or one rendered in whichever locale the reader asks for. */
export type Wording = string | ((locale?: string | null) => string);

/**
 * `message` is the English wording; `messageFor` renders it in a requester's locale (S11),
 * so the code that raises a diagnostic never needs to know who is asking.
 */
export class PdfStudioError extends Error {
	readonly code: PdfStudioErrorCode;

	/** The unreadable ids of a `PDF_STUDIO_RECORD_UNREADABLE`, all of them sent by the caller. */
	readonly records?: readonly string[];

	readonly #wording: Wording;

	constructor(code: PdfStudioErrorCode, wording: Wording, records?: readonly string[]) {
		super(typeof wording === 'function' ? wording() : wording);
		this.#wording = wording;
		this.records = records;
		this.name = 'PdfStudioError';
		this.code = code;
	}

	messageFor(locale?: string | null): string {
		return typeof this.#wording === 'function' ? this.#wording(locale) : this.#wording;
	}
}

/** The schema has not been initialized, or initialization reported a conflict. */
export function notReady(detail: string): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_NOT_READY',
		`PDF Studio is not available: ${detail} Restart Directus once the problem is corrected.`,
	);
}

/** A template, theme or settings value is missing or unusable. */
export function invalidConfiguration(detail: Wording): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_INVALID_CONFIGURATION', detail);
}

/**
 * A `pdf_settings` value the boundary schema refused (S12).
 *
 * The message names the field path and what it must be. The library's own error text
 * is never included: it describes a schema, not a setting an administrator can fix.
 */
export function settingsInvalid(field: string, requirement: string): PdfStudioError {
	const subject = field === '' ? 'pdf_settings' : `pdf_settings.${field}`;

	return new PdfStudioError(
		'PDF_STUDIO_SETTINGS_INVALID',
		`${subject} is invalid: ${requirement}. Correct that field and run the generation again; a malformed value is never used.`,
	);
}

/**
 * The payload this bundle would hand to Gotenberg failed its own boundary schema (S12).
 *
 * The payload is built by the bundle, so this is a defect or a template supplied name,
 * never record data: the detail names the payload entry, never a field value.
 */
export function payloadInvalid(detail: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_PAYLOAD_INVALID', `The Gotenberg request is invalid: ${detail} It was not sent.`);
}
