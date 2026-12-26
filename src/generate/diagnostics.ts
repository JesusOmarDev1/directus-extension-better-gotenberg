import { invalidConfiguration, PdfStudioError } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import { MAX_BATCH_PDF_MIB } from '../shared/limits.ts';

/**
 * The generation diagnostics.
 *
 * Every message is neutral and actionable: it names the record, field or setting the
 * operator has to fix, and never prints a field value, a record body or any part of
 * the Gotenberg payload. A Gotenberg trace id is reported whenever the engine
 * returns one, because that is what the engine's own logs are keyed on.
 *
 * Each message is rendered in the requester's locale (S11) through the bundle-owned
 * catalog; the diagnostic code is the stable part and never changes. Details this
 * bundle does not own — an engine supplied text, a renderer cause — are quoted as they
 * arrived and stay in English inside a translated sentence.
 */

/** The template cannot be rendered. Raised before any record is read. */
export function templateInvalid(detail: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_TEMPLATE_INVALID', detail);
}

/**
 * The assignment cannot be resolved for the requester (S1, S2).
 *
 * An absent assignment, an unreadable assignment and an assigned template the caller
 * cannot read share this one public configuration diagnostic, so assignment state is
 * not disclosed before the caller-scoped template read. `cause` is kept only in the
 * error name, which the endpoint logs server-side and never sends in the response.
 */
export function templateAssignmentUnavailable(
	collection: string,
	cause: 'unassigned' | 'assignment-unreadable' | 'assigned-template-unreadable',
	locale?: string | null,
): PdfStudioError {
	const error = invalidConfiguration(t(locale, 'template.assignment_unavailable', { collection }));

	error.name = `PdfStudioError [assignment:${cause}]`;

	return error;
}

/**
 * A client supplied `template` value that contradicts the collection's assignment (S2).
 *
 * Templates are configured once on the collection; a request may restate the assigned
 * id, never choose another one. The restatement is compared only after the assigned
 * template was read with the caller's permissions, so a caller who cannot read that
 * template learns nothing about whether a value matched. This is a request error, not
 * a configuration one. The diagnostic names the rejected caller value and the
 * collection, never the configured template id.
 */
export function templateOverrideRefused(
	requested: string,
	collection: string,
	locale?: string | null,
): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_REQUEST_INVALID',
		t(locale, 'template.override_refused', { requested, collection }),
	);
}

/** A template points at a theme the requesting user cannot read. */
export function themeUnavailable(id: string | number | null, locale?: string | null): PdfStudioError {
	const detail = id === null
		? t(locale, 'theme.unavailable.none')
		: t(locale, 'theme.unavailable.unreadable', { id });

	return new PdfStudioError('PDF_STUDIO_THEME_UNAVAILABLE', detail);
}

/** Some of the selected ids came back empty, which means "not readable", not "empty record". */
export function recordUnreadable(total: number, missing: readonly string[], locale?: string | null): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_RECORD_UNREADABLE',
		t(locale, 'records.unreadable', { missing: missing.length, total, list: missing.join(', ') }),
		missing,
	);
}

/** The template references a field the record does not carry for this requester. */
export function fieldUnavailable(recordId: string, cause: Error, locale?: string | null): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_FIELD_UNAVAILABLE',
		t(locale, 'field.unavailable', { record: recordId, cause: cause.message }),
	);
}

/** Template content tried to make the engine load something from the network. */
export function remoteResource(where: string, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_REMOTE_RESOURCE', t(locale, 'remote.resource', { where }));
}

/** A reference by name that the request does not carry. */
export function assetMissing(name: string, where: string, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ASSET_MISSING', t(locale, 'asset.missing', { name, where }));
}

/**
 * Two font files share one name, so the document cannot address both (S13).
 *
 * A document carries the delivered fonts beside its stylesheets, and the converter
 * writes a received part under its basename: the stylesheet addresses a font by its file
 * name alone. Two files with the same name would mean one silently replaces the other, so
 * the run stops and the operator renames a file.
 */
export function fontConflict(name: string, first: string, second: string, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_FONT_CONFLICT', t(locale, 'font.conflict', { name, first, second }));
}

/** An embedded image whose bytes are unusable or whose type is refused. */
export function assetInvalid(detail: string, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ASSET_INVALID', t(locale, 'asset.invalid', { detail }));
}

/**
 * The engine answered with a failure, or with something that is not a PDF.
 *
 * `detail` is composed where the engine answer is known (label, status, trace id and the
 * engine's own short text), so it is quoted as it arrived; the catalog only frames it in
 * the requester's locale.
 */
export function engineFailed(detail: string, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ENGINE_FAILED', t(locale, 'engine.failed', { detail }));
}

/**
 * The engine answered 429 (its queue is full) or 503 (unavailable, or its own time limit
 * ran out), so trying again may work and neither cause is claimed. Nothing the engine sent
 * reaches the message; `cause` is kept only in the error name, which the endpoint logs.
 */
export function engineBusy(cause: string, locale?: string | null): PdfStudioError {
	const error = new PdfStudioError('PDF_STUDIO_ENGINE_BUSY', t(locale, 'engine.busy'));

	error.name = `PdfStudioError [engine:${cause}]`;

	return error;
}

/** The engine did not answer in time. */
export function engineTimeout(seconds: number, label: string, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ENGINE_TIMEOUT', t(locale, 'engine.timeout', { seconds, label }));
}

/** The selection is larger than the effective batch limit (S23). */
export function batchTooLarge(selected: number, maximum: number, locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_BATCH_TOO_LARGE', t(locale, 'batch.too.large', { selected, maximum }));
}

/** A multi-record run converted more PDF bytes than the fixed cumulative budget (S1). */
export function batchTooLargePdf(locale?: string | null): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_BATCH_TOO_LARGE',
		t(locale, 'batch.too.large.output', { maximum: MAX_BATCH_PDF_MIB }),
	);
}

/** The merged document is over the bound of one engine answer (S15). */
export function batchTooLargeMerged(locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_BATCH_TOO_LARGE', t(locale, 'batch.too.large.merged'));
}

/** Nothing was selected, so there is nothing to generate. */
export function noRecords(locale?: string | null): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_NO_RECORDS', t(locale, 'no.records'));
}
