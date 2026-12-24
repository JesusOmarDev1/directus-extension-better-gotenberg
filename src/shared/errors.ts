/**
 * Errors raised by this bundle.
 *
 * A plain subclass is used on purpose: `@directus/errors` is available inside the
 * API process, but importing it would add a runtime dependency the bundler has to
 * treat as external. The message and the `code` are what the API log and response
 * show, so both stay stable and actionable.
 */
export const PDF_STUDIO_CODES = [
	'PDF_STUDIO_NOT_READY',
	'PDF_STUDIO_REQUEST_INVALID',
	'PDF_STUDIO_UNIDENTIFIED_REQUEST',
	'PDF_STUDIO_NO_RECORDS',
	'PDF_STUDIO_BATCH_TOO_LARGE',
	'PDF_STUDIO_RECORD_UNREADABLE',
	'PDF_STUDIO_THEME_UNAVAILABLE',
	'PDF_STUDIO_TEMPLATE_INVALID',
	'PDF_STUDIO_FIELD_UNAVAILABLE',
	'PDF_STUDIO_REMOTE_RESOURCE',
	'PDF_STUDIO_ASSET_MISSING',
	'PDF_STUDIO_ASSET_INVALID',
	'PDF_STUDIO_FONT_CONFLICT',
	'PDF_STUDIO_THEME_IN_USE',
	'PDF_STUDIO_INVALID_CONFIGURATION',
	'PDF_STUDIO_SETTINGS_INVALID',
	'PDF_STUDIO_PAYLOAD_INVALID',
	'PDF_STUDIO_ENGINE_FAILED',
	'PDF_STUDIO_ENGINE_TIMEOUT',
	'PDF_STUDIO_ENGINE_BUSY',
	'PDF_STUDIO_TEMPLATE_SYNTAX',
	'PDF_STUDIO_TEMPLATE_VALUE',
	'PDF_STUDIO_INTERNAL_ERROR',
] as const;

export type PdfStudioErrorCode = (typeof PDF_STUDIO_CODES)[number];

export class PdfStudioError extends Error {
	readonly code: PdfStudioErrorCode;

	/** The unreadable ids of a `PDF_STUDIO_RECORD_UNREADABLE`, all of them sent by the caller. */
	readonly records?: readonly string[];

	constructor(code: PdfStudioErrorCode, message: string, records?: readonly string[]) {
		super(message);
		this.records = records;
		this.name = 'PdfStudioError';
		this.code = code;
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
export function invalidConfiguration(detail: string): PdfStudioError {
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
