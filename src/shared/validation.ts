import * as v from 'valibot';

import { payloadInvalid, settingsInvalid } from './errors.ts';
import { MAX_BATCH_RECORDS } from './limits.ts';

/**
 * The bundle's two validation boundaries (S12).
 *
 * Values enter this bundle from outside TypeScript: the `pdf_settings` row and the
 * payload the bundle hands to Gotenberg. Each one is parsed here before it is used, and
 * each refusal becomes a bundle diagnostic that names the offending field or payload
 * entry. A library error is never surfaced: it describes a schema, while the reader
 * needs to know which setting to correct.
 *
 * Nothing is coerced. A value that is the wrong type is refused instead of being
 * stringified, because a silently coerced setting is a silently wrong document.
 */

/**
 * The characters a part name may use.
 *
 * The converter writes a received part under its basename, and the document addresses it
 * by that name, so a part name is a bare file name: no path separator at all. Every part
 * this bundle sends is one — `index.html`, `global.css`, `fonts.css`, the delivered font
 * file names and the zero padded PDFs — so a separator in a name could only ever address
 * something the converter does not create (L16).
 */
const PART_NAME = /^[A-Za-z0-9._-]+$/;

export function isPartName(value: string): boolean {
	return PART_NAME.test(value) && value !== '.' && value !== '..';
}

/** An absolute `http`/`https` URL that names a host and carries no credentials. */
function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);

		// `fetch` quotes a URL with credentials in its error, which would log the password.
		if (url.username !== '' || url.password !== '') return false;

		return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
	} catch {
		return false;
	}
}

/** A whole number of at least one; zero and negatives are configuration mistakes. */
const positiveInteger = v.pipe(v.number(), v.integer(), v.minValue(1));

/** One stage the engine executes after conversion or merge (S34). */
export type EngineStage = { op: string; [key: string]: unknown };

/**
 * The `pdf_settings` row.
 *
 * `gotenberg_url` is required and must be usable as a request base; the other three are
 * optional, because "empty" is a documented meaning: the hard batch ceiling, the default
 * timeout, and no filename prefix.
 */
export const pdfSettingsSchema = v.object({
	gotenberg_url: v.pipe(v.string(), v.nonEmpty(), v.check(isHttpUrl)),
	filename_prefix: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
	batch_size: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_BATCH_RECORDS)))),
	timeout_seconds: v.optional(v.nullable(positiveInteger)),
	color_mode: v.optional(v.nullable(v.picklist(['color', 'gray', 'cmyk', 'rgb']))),
	optimize: v.optional(v.nullable(v.boolean())),
	// Any stored shape is accepted: `activePasses` reads it, so it never stops a generation.
	optimize_passes: v.optional(v.unknown()),
});

export type PdfSettings = v.InferOutput<typeof pdfSettingsSchema>;

/**
 * What each field must be, in the words of the diagnostic rather than the schema.
 */
const SETTINGS_REQUIREMENTS: Record<string, string> = {
	gotenberg_url: 'it must be an absolute http or https URL with a host and without a user name or password',
	filename_prefix: 'it must be text of at most 64 characters',
	batch_size: `it must be a positive whole number no greater than ${MAX_BATCH_RECORDS}`,
	timeout_seconds: 'it must be a positive whole number',
	color_mode: 'it must be "color", "gray", "cmyk" or "rgb"',
	optimize: 'it must be true or false',
};

/** Parses the settings row, or refuses it with the first invalid field path named. */
export function parsePdfSettings(input: unknown): PdfSettings {
	const result = v.safeParse(pdfSettingsSchema, input);

	if (result.success) return result.output;

	const field = v.getDotPath(result.issues[0]) ?? '';

	throw settingsInvalid(field, SETTINGS_REQUIREMENTS[field] ?? 'it must be a valid value');
}

// #endregion

/** `es`, `es-MX`, `es_MX` or a word such as `spanish`: what a languages collection may hold. */
export function isLanguageCode(value: string): boolean {
	return /^(?=.{1,35}$)[A-Za-z0-9]+([-_][A-Za-z0-9]+)*$/.test(value);
}

/**
 * A language tag as `<html lang>` and the PDF take it: language, optional script, region
 * and variants (`es`, `es-MX`, `zh-Hant-TW`). The Studio field validation uses the same source.
 */
export const LANGUAGE_TAG_PATTERN = '^[A-Za-z]{2,3}(-[A-Za-z]{4})?(-([A-Za-z]{2}|[0-9]{3}))?(-([A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*$';

export function isLanguageTag(value: string): boolean {
	return new RegExp(LANGUAGE_TAG_PATTERN).test(value);
}

/** An IANA zone name the runtime knows; a bare offset such as `+05:00` is not one. */
export function isTimeZone(value: string): boolean {
	if (/^[+-]/.test(value)) return false;

	try {
		new Intl.DateTimeFormat('en-US', { timeZone: value });

		return true;
	} catch {
		return false;
	}
}

// #region Gotenberg payload

/** One multipart part, as the engine receives it: only the name is constrained. */
const gotenbergPartSchema = v.object({ name: v.pipe(v.string(), v.check(isPartName)) });

const gotenbergPartsSchema = v.pipe(v.array(gotenbergPartSchema), v.minLength(1));

/** One merge stage: an object with a string `op`. */
function isStage(value: unknown): boolean {
	return value !== null && typeof value === 'object' && typeof (value as { op?: unknown }).op === 'string';
}

/** The `stages` field: JSON text that parses to an array of stages. */
function isStagesJson(value: string): boolean {
	try {
		const parsed: unknown = JSON.parse(value);

		return Array.isArray(parsed) && parsed.every(isStage);
	} catch {
		return false;
	}
}

const stagesSchema = v.pipe(v.string(), v.check(isStagesJson));

/**
 * The conversion payload: `index.html` plus the stylesheets and the delivered fonts, and
 * no other names.
 *
 * A name the engine cannot address (`bad name`, `../escape.css`) would make the engine
 * reject the whole request, so it is refused here, before anything leaves the process.
 * A delivered font keeps its bare file name as its part name, never a path.
 */
export const gotenbergConvertRequestSchema = v.pipe(
	v.object({
		parts: gotenbergPartsSchema,
		stages: v.optional(stagesSchema),
	}),
	v.check((value) => value.parts.some((part) => part.name === 'index.html'), 'the payload needs index.html'),
);

/** The merge payload: the converted PDFs plus the required merge stages. */
export const gotenbergMergeRequestSchema = v.object({
	parts: gotenbergPartsSchema,
	stages: stagesSchema,
});

export type GotenbergPartName = { name: string };

/** Refuses a conversion payload the engine would reject, before the fetch. */
export function assertGotenbergConvertRequest(parts: readonly GotenbergPartName[]): void {
	const result = v.safeParse(gotenbergConvertRequestSchema, { parts });

	if (result.success) return;

	throw payloadInvalid(describePartsIssue(result.issues[0], parts));
}

/** Refuses a merge payload the engine would reject, before the fetch. */
export function assertGotenbergMergeRequest(parts: readonly GotenbergPartName[], stages: string): void {
	const result = v.safeParse(gotenbergMergeRequestSchema, { parts, stages });

	if (result.success) return;

	throw payloadInvalid(
		v.getDotPath(result.issues[0]) === 'stages'
			? 'the merge stages field is not a list of operations with a string op.'
			: describePartsIssue(result.issues[0], parts),
	);
}

/** A neutral description of the first rejected part, or of the payload as a whole. */
function describePartsIssue(issue: v.BaseIssue<unknown>, parts: readonly GotenbergPartName[]): string {
	const path = v.getDotPath(issue);
	const named = path === null ? null : /^parts\.(\d+)\.name$/.exec(path);

	if (named !== null) {
		const name = parts[Number(named[1])]?.name ?? '';

		return `the part name "${name}" is not accepted by the engine: only letters, digits, dot, underscore and hyphen are allowed, with no path separator.`;
	}

	if (path === 'parts') return 'the payload carries no file parts.';

	return 'the payload carries no index.html part, so the engine has nothing to convert.';
}

// #endregion
