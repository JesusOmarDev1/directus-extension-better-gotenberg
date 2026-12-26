import { PdfStudioError } from '../shared/errors.ts';
import { wording, type MessageKey } from '../shared/i18n/index.ts';

/**
 * Diagnostics that only the endpoint can raise.
 *
 * The endpoint is reached by a content editor through a URL, so two failure modes
 * exist only here: a malformed request and a request that carries no identity. Both
 * messages are neutral and say what the caller has to change. Everything else reuses
 * the generation diagnostics, so every requester sees the same wording.
 */

export type InvalidRequestKey = Extract<MessageKey, `request.invalid.${string}`>;

/** The request itself is unusable: a missing path value or an invalid query. */
export function requestInvalid(key: InvalidRequestKey, params?: Record<string, string | number>): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_REQUEST_INVALID', wording(key, params));
}

/**
 * The schema is not ready, answered to someone who cannot fix it.
 *
 * `notReady(detail)` carries the exact initialization conflict — collection, field and
 * interface names — which is what an administrator needs and what S7 keeps away from
 * every other requester. This keeps the same code, so the status does not change, with
 * a message that names no part of the schema.
 */
export function notReadyForRequester(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_NOT_READY', wording('not_ready.neutral'));
}

/**
 * The request carries no accountability.
 *
 * This is refused instead of read: a `DataPort` built from an absent accountability
 * would read as the system user, which S7 forbids everywhere.
 */
export function unidentifiedRequest(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_UNIDENTIFIED_REQUEST', wording('request.unidentified'));
}

/** The MCP switch in `pdf_settings` is off (S3). */
export function mcpOff(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_MCP_OFF', wording('mcp.off'));
}

/** The MCP route refuses a request a web page could have made on someone's behalf. */
export function mcpRefused(key: 'mcp.origin' | 'mcp.bearer'): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_MCP_REFUSED', wording(key));
}
