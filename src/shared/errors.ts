/**
 * Errors raised by this bundle.
 *
 * A plain subclass is used on purpose: `@directus/errors` is available inside the
 * API process, but importing it would add a runtime dependency the bundler has to
 * treat as external. The message and the `code` are what the API log and response
 * show, so both stay stable and actionable.
 */
export class PdfStudioError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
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
