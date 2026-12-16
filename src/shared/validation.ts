import * as v from 'valibot';

import { optionsInvalid, payloadInvalid, settingsInvalid } from './errors.ts';

/**
 * The bundle's three validation boundaries (S12).
 *
 * Values enter this bundle from outside TypeScript: the `pdf_settings` row, the options
 * a Flow resolves, and the payload the bundle hands to Gotenberg. Each one is parsed
 * here before it is used, and each refusal becomes a bundle diagnostic that names the
 * offending field or payload entry. A library error is never surfaced: it describes a
 * schema, while the reader needs to know which setting or option to correct.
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

function isPartName(value: string): boolean {
	return PART_NAME.test(value) && value !== '.' && value !== '..';
}

/** An absolute `http`/`https` URL that names a host. */
function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);

		return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
	} catch {
		return false;
	}
}

/** A whole number of at least one; zero and negatives are configuration mistakes. */
const positiveInteger = v.pipe(v.number(), v.integer(), v.minValue(1));

// #region pdf_settings

/**
 * The `pdf_settings` row.
 *
 * `gotenberg_url` is required and must be usable as a request base; the other three are
 * optional, because "empty" is a documented meaning: no cap, the default timeout, and
 * no filename prefix.
 */
export const pdfSettingsSchema = v.object({
	gotenberg_url: v.pipe(v.string(), v.nonEmpty(), v.check(isHttpUrl)),
	filename_prefix: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(64)))),
	batch_size: v.optional(v.nullable(positiveInteger)),
	timeout_seconds: v.optional(v.nullable(positiveInteger)),
});

export type PdfSettings = v.InferOutput<typeof pdfSettingsSchema>;

/** What each field must be, in the words of the diagnostic rather than the schema. */
const SETTINGS_REQUIREMENTS: Record<string, string> = {
	gotenberg_url: 'it must be an absolute http or https URL with a host',
	filename_prefix: 'it must be text of at most 64 characters',
	batch_size: 'it must be a positive whole number',
	timeout_seconds: 'it must be a positive whole number',
};

/** Parses the settings row, or refuses it with the first invalid field path named. */
export function parsePdfSettings(input: unknown): PdfSettings {
	const result = v.safeParse(pdfSettingsSchema, input);

	if (result.success) return result.output;

	const field = v.getDotPath(result.issues[0]) ?? '';

	throw settingsInvalid(field, SETTINGS_REQUIREMENTS[field] ?? 'it must be a valid value');
}

// #endregion

// #region operation options

/**
 * The ids option, in the shapes the operation documents.
 *
 * A string covers a JSON document and a comma separated list; the array covers the
 * trigger key selection; the loose object covers a whole trigger payload
 * (`{ collection, ids }` or `{ collection, keys }`), which the operation has always
 * accepted. Anything else — a bare number, an array of numbers — is a caller mistake.
 */
const idsOption = v.union([v.string(), v.array(v.string()), v.looseObject({})]);

/** The operation's static options, validated before the handler uses any of them. */
export const flowOperationOptionsSchema = v.object({
	collection: v.optional(v.nullable(v.string())),
	ids: v.optional(v.nullable(idsOption)),
	template: v.optional(v.nullable(v.string())),
	output: v.optional(v.nullable(v.picklist(['zip', 'merged']))),
	filename_suffix: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(80)))),
	locale: v.optional(v.nullable(v.string())),
	persist: v.optional(v.nullable(v.picklist(['files', 'none']))),
});

export type ValidatedOperationOptions = {
	collection: string | null;
	/** Left exactly as supplied: `parseRecordIds` owns the accepted shapes. */
	ids: unknown;
	template: string | null;
	output: 'zip' | 'merged' | null;
	filename_suffix: string | null;
	locale: string | null;
	/** Where the deliverable goes: uploaded to Files (default) or dropped after the Flow log records the run. */
	persist: 'files' | 'none' | null;
};

/** What each option accepts, in the words of the diagnostic rather than the schema. */
const OPTION_REQUIREMENTS: Record<string, string> = {
	collection: 'it must be text',
	ids: 'it must be a string, an array of strings, or the trigger payload object',
	template: 'it must be text',
	output: 'it must be "zip" or "merged"',
	filename_suffix: 'it must be text of at most 80 characters',
	locale: 'it must be text',
	persist: 'it must be "files" or "none"',
};

/**
 * Parses the operation options, or refuses them with the first offending option named.
 *
 * An empty `collection` is accepted on purpose: it means "take it from the trigger
 * payload", and the handler reports a payload without one with its own diagnostic.
 */
export function parseOperationOptions(input: unknown): ValidatedOperationOptions {
	const result = v.safeParse(flowOperationOptionsSchema, input);

	if (!result.success) {
		const option = v.getDotPath(result.issues[0]) ?? '';

		throw optionsInvalid(option, OPTION_REQUIREMENTS[option] ?? 'it must be a valid value');
	}

	return {
		collection: result.output.collection ?? null,
		ids: result.output.ids,
		template: result.output.template ?? null,
		output: result.output.output ?? null,
		filename_suffix: result.output.filename_suffix ?? null,
		locale: result.output.locale ?? null,
		persist: result.output.persist ?? null,
	};
}

// #endregion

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
