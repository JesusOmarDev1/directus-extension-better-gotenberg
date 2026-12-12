import { PdfStudioError } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';

/**
 * Diagnostics that only the endpoint can raise.
 *
 * The endpoint is reached by a content editor through a URL, so two failure modes
 * exist only here: a malformed request and a request that carries no identity. Both
 * messages are neutral and say what the caller has to change. Everything else reuses
 * the generation diagnostics, so an editor and a Flow see the same wording.
 */

/** The request itself is unusable: a blank collection, a blank or missing id. */
export function requestInvalid(detail: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_REQUEST_INVALID', detail);
}

/**
 * The schema is not ready, answered to someone who cannot fix it.
 *
 * `notReady(detail)` carries the exact initialization conflict — collection, field and
 * interface names — which is what an administrator needs and what S7 keeps away from
 * every other requester. This keeps the same code, so the status does not change, with
 * a message that names no part of the schema.
 */
export function notReadyForRequester(locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_NOT_READY', t(locale, 'not_ready.neutral'));
}

/**
 * The request carries no accountability.
 *
 * This is refused instead of read: a `DataPort` built from an absent accountability
 * would read as the system user, which S7 forbids everywhere.
 */
export function unidentifiedRequest(): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_UNIDENTIFIED_REQUEST',
		'PDF Studio needs the identity of the request to read a record: send an authenticated request. Nothing was read.',
	);
}
