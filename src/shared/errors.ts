/**
 * Errors raised by this bundle.
 *
 * A plain subclass is used on purpose: `@directus/errors` is available inside the
 * API process, but importing it would add a runtime dependency the bundler has to
 * treat as external. The message and the `code` are what a Flow log shows, so both
 * stay stable and actionable.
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
