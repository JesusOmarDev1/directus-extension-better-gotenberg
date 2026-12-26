import { ACTIVE_ROW, TemplateError, TEMPLATE_VALUE } from '../render/index.ts';
import { isLanguageTag } from '../shared/validation.ts';
import type { RecordRow, TranslationField } from './types.ts';

/**
 * The active language of a run and the translation rows it picks (S16). The language is
 * the requested one, else the template's `pdf_language`, else en-US.
 */
export type RunLanguage = {
	/** The document's language tag, for `<html lang>` and formats; `null` for none. */
	document: string | null;
	/** The codes a translation row is looked for with, in order. */
	wanted: string[];
	/** The languages a `$t:` label is looked for in, in order. */
	labels: string[];
};

export function runLanguage(requested: string | null | undefined, template: string | null): RunLanguage {
	const asked = requested ?? '';
	const tag = asked.replace(/_/g, '-');

	// A languages collection may hold any code; only a language tag names a document language.
	const document = asked !== '' && isLanguageTag(tag) ? canonical(tag) : template;
	const wanted = asked === '' ? [template ?? 'en-US'] : [asked, ...(template === null ? [] : [template])];

	return {
		document,
		wanted,
		labels: [...new Set([wanted[0] as string, document ?? 'en-US', ...wanted])],
	};
}

function canonical(tag: string): string {
	try {
		return Intl.getCanonicalLocales(tag)[0] ?? tag;
	} catch {
		return tag;
	}
}

/** Marks every translation list of the records, so a translated field reads its active row. */
export function applyTranslations(records: readonly RecordRow[], fields: readonly TranslationField[], wanted: readonly string[]): void {
	for (const translation of fields) {
		const visit = (value: unknown, segments: readonly string[]): void => {
			if (Array.isArray(value)) {
				if (segments.length === 0) mark(value, translation, wanted);
				else for (const item of value) visit(item, segments);
			} else if (value !== null && typeof value === 'object' && segments.length > 0) {
				visit((value as RecordRow)[segments[0] as string], segments.slice(1));
			}
		};

		for (const record of records) visit(record, translation.path);
	}
}

function mark(rows: unknown[], translation: TranslationField, wanted: readonly string[]): void {
	Object.defineProperty(rows, ACTIVE_ROW, {
		configurable: true,
		value: () => {
			const found = pickRow(rows, translation, wanted);

			if (found === null) {
				throw new TemplateError(
					TEMPLATE_VALUE,
					`no translation of "${translation.path.join('.')}" for the language ${wanted[0]}`,
				);
			}

			return found;
		},
	});
}

const normalized = (code: string): string => code.toLowerCase().replace(/_/g, '-');
const base = (code: string): string => code.split('-')[0] as string;

/**
 * The exact code, then the same base language (the bare base first, else the first code
 * in order), for each wanted code in turn. Case and `_` / `-` do not matter.
 */
function pickRow(rows: unknown[], { field, key }: TranslationField, wanted: readonly string[]): unknown {
	const coded = rows
		.flatMap((row) => {
			if (row === null || typeof row !== 'object') return [];

			let code = (row as RecordRow)[field];

			// The language is an object when the template reads through it.
			if (code !== null && typeof code === 'object') code = (code as RecordRow)[key];

			return typeof code === 'string' || typeof code === 'number' ? [{ row, code: normalized(String(code)) }] : [];
		})
		.sort((a, b) => (a.code < b.code ? -1 : Number(a.code > b.code)));

	for (const language of wanted.map(normalized)) {
		const found =
			coded.find(({ code }) => code === language) ??
			coded.find(({ code }) => code === base(language)) ??
			coded.find(({ code }) => base(code) === base(language));

		if (found) return found.row;
	}

	return null;
}
