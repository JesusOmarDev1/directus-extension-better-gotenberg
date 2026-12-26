import { invalidConfiguration, PdfStudioError } from '../shared/errors.ts';
import type { Wording } from '../shared/errors.ts';
import { t, wording } from '../shared/i18n/index.ts';
import { TemplateError } from '../render/errors.ts';
import { MAX_BATCH_PDF_MIB, MAX_DOCUMENT_IMAGE_MIB, MAX_IMAGE_MIB, MAX_RUN_IMAGE_MIB } from '../shared/limits.ts';

/**
 * The generation diagnostics.
 *
 * Every message is neutral and actionable: it names the record, field or setting the
 * operator has to fix, and never prints a field value, a record body or any part of
 * the Gotenberg payload. A Gotenberg trace id is reported whenever the engine
 * returns one, because that is what the engine's own logs are keyed on.
 *
 * Each message can be rendered in any locale (S11) through the bundle-owned catalog; the
 * entry that answers a request chooses it, so nothing here receives one. the diagnostic code is the stable part and never changes. Details this
 * bundle does not own — an engine supplied text, a renderer cause — are quoted as they
 * arrived and stay in English inside a translated sentence.
 */

/** The template cannot be rendered. Raised before any record is read. */
export function templateInvalid(detail: Wording): PdfStudioError {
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
): PdfStudioError {
	const error = invalidConfiguration(wording('template.assignment_unavailable', { collection }));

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
): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_REQUEST_INVALID',
		wording('template.override_refused', { requested, collection }),
	);
}

/** A template points at a theme the requesting user cannot read. */
export function themeUnavailable(id: string | number | null): PdfStudioError {
	const detail = id === null
		? wording('theme.unavailable.none')
		: wording('theme.unavailable.unreadable', { id });

	return new PdfStudioError('PDF_STUDIO_THEME_UNAVAILABLE', detail);
}

/** Some of the selected ids came back empty, which means "not readable", not "empty record". */
export function recordUnreadable(total: number, missing: readonly string[]): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_RECORD_UNREADABLE',
		wording('records.unreadable', { missing: missing.length, total, list: missing.join(', ') }),
		missing,
	);
}

/**
 * A record could not supply what a marker asks for. `part` is the template column it stands
 * in. Only an unavailable field suggests checking the field and the permissions.
 */
export function fieldUnavailable(recordId: string, part: string, cause: Error): PdfStudioError {
	const { line, column } = cause instanceof TemplateError ? cause : { line: null, column: null };
	const key = cause.message.startsWith('field not available') ? 'field.unavailable' : 'field.unrenderable_value';
	const error = new PdfStudioError('PDF_STUDIO_FIELD_UNAVAILABLE', (locale) => t(locale, key, {
		record: recordId,
		part: `pdf_templates.${part}`,
		position: line === null ? '' : t(locale, 'template.position', { line, column: column ?? 0 }),
		cause: cause.message,
	}));

	// Keeps the marker's position for a draft check; no response serializes it.
	error.cause = cause;

	return error;
}

/** A protected record whose password field is not readable; the value is never named. */
export function passwordUnreadable(recordId: string, field: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_RECORD_UNREADABLE', wording('password.unreadable', { record: recordId, field }), [recordId]);
}

/** A protected record with nothing usable as a password: the run fails closed. */
export function passwordEmpty(recordId: string, field: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_PASSWORD_EMPTY', wording('password.empty', { record: recordId, field }));
}

/** One merged file cannot carry the password of several records. */
export function passwordMergeRefused(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_REQUEST_INVALID', wording('password.merged'));
}

/** Where a reference stands: an attribute of the markup, or a fixed description. */
export type ReferencePlace = string | { attribute: string };

function place(where: ReferencePlace, locale?: string | null): string {
	return typeof where === 'string' ? where : t(locale, 'reference.attribute', { name: where.attribute });
}

/** Template content tried to make the engine load something from the network. */
export function remoteResource(where: ReferencePlace): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_REMOTE_RESOURCE', (locale) => t(locale, 'remote.resource', { where: place(where, locale) }));
}

/** A reference by name that the request does not carry. */
export function assetMissing(name: string, where: ReferencePlace): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ASSET_MISSING', (locale) => t(locale, 'asset.missing', { name, where: place(where, locale) }));
}

/**
 * Two font files share one name, so the document cannot address both (S13).
 *
 * A document carries the delivered fonts beside its stylesheets, and the converter
 * writes a received part under its basename: the stylesheet addresses a font by its file
 * name alone. Two files with the same name would mean one silently replaces the other, so
 * the run stops and the operator renames a file.
 */
export function fontConflict(name: string, first: string, second: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_FONT_CONFLICT', wording('font.conflict', { name, first, second }));
}

/** An embedded image whose bytes are unusable or whose type is refused. */
export function assetInvalid(detail: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ASSET_INVALID', wording('asset.invalid', { detail }));
}

/** Why a template image cannot be embedded, naming the marker and never the file (S12). */
export function imageRefused(
	reason: 'unreadable' | 'unprocessable' | 'too-large' | 'invalid' | 'unsupported',
	marker: { record: string; part: string; line: number; column: number },
): PdfStudioError {
	const key = reason === 'too-large' ? 'image.too_large' : reason === 'invalid' || reason === 'unsupported' ? 'image.unsupported' : `image.${reason}` as const;

	return new PdfStudioError('PDF_STUDIO_ASSET_INVALID', wording(key, { ...marker, maxMiB: MAX_IMAGE_MIB }));
}

/** The images of one document are over their budget. */
export function documentImagesTooLarge(record: string): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_ASSET_INVALID',
		wording('image.total.document', { record, maxMiB: MAX_DOCUMENT_IMAGE_MIB }),
	);
}

/** The images of the whole request are over their budget. */
export function runImagesTooLarge(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ASSET_INVALID', wording('image.total.run', { maxMiB: MAX_RUN_IMAGE_MIB }));
}

/**
 * The engine answered with a failure, or with something that is not a PDF.
 *
 * `detail` is composed where the engine answer is known (label, status, trace id and the
 * engine's own short text), so it is quoted as it arrived; the catalog only frames it in
 * the reader's locale.
 */
export function engineFailed(detail: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ENGINE_FAILED', wording('engine.failed', { detail }));
}

/**
 * The engine answered 429 (its queue is full) or 503 (unavailable, or its own time limit
 * ran out), so trying again may work and neither cause is claimed. Nothing the engine sent
 * reaches the message; `cause` is kept only in the error name, which the endpoint logs.
 */
export function engineBusy(cause: string): PdfStudioError {
	const error = new PdfStudioError('PDF_STUDIO_ENGINE_BUSY', wording('engine.busy'));

	error.name = `PdfStudioError [engine:${cause}]`;

	return error;
}

/** The engine did not answer in time. */
export function engineTimeout(seconds: number, label: string): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_ENGINE_TIMEOUT', wording('engine.timeout', { seconds, label }));
}

/** The selection is larger than the effective batch limit (S23). */
export function batchTooLarge(selected: number, maximum: number): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_BATCH_TOO_LARGE', wording('batch.too.large', { selected, maximum }));
}

/** A multi-record run converted more PDF bytes than the fixed cumulative budget (S1). */
export function batchTooLargePdf(): PdfStudioError {
	return new PdfStudioError(
		'PDF_STUDIO_BATCH_TOO_LARGE',
		wording('batch.too.large.output', { maximum: MAX_BATCH_PDF_MIB }),
	);
}

/** The merged document is over the bound of one engine answer (S15). */
export function batchTooLargeMerged(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_BATCH_TOO_LARGE', wording('batch.too.large.merged'));
}

/** Nothing was selected, so there is nothing to generate. */
export function noRecords(): PdfStudioError {
	return new PdfStudioError('PDF_STUDIO_NO_RECORDS', wording('no.records'));
}
