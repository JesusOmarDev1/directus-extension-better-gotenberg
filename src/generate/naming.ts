/**
 * Filenames.
 *
 * Two names exist for every run and they are deliberately different (S4/S24):
 * - the internal entry name, `0001.pdf`, which is sortable and is what the merge
 *   stage orders by;
 * - the operator facing filename: `{prefix}{suffix}.pdf`, built from the configured
 *   prefix, a readable field for one record, or the count contract
 *   `{prefix}{count}-documents.{pdf|zip}` for a batch or merged selection.
 */

export type ContentType = 'application/pdf' | 'application/zip';

/** Zero padding so lexical order equals selection order for any realistic batch. */
const INTERNAL_WIDTH = 4;

const MAX_SEGMENT = 80;

/**
 * A filename segment that cannot escape a folder, cannot be empty, and keeps
 * readable letters, digits, dots, underscores and dashes.
 */
export function sanitizeSegment(value: unknown): string {
	return clean(value).replace(/^[-.]+|[-.]+$/g, '').replace(/[-.]+$/, '');
}

/**
 * The configured prefix is kept verbatim apart from unsafe characters: an operator
 * who writes `acme-` expects `acme-`, not `acme`.
 */
function sanitizePrefix(value: unknown): string {
	return clean(value).replace(/^[.]+/, '');
}

function clean(value: unknown): string {
	if (value === null || value === undefined) return '';

	return String(value)
		.normalize('NFC')
		.trim()
		.replace(/[^\p{L}\p{N}._-]+/gu, '-')
		.replace(/-{2,}/g, '-')
		.slice(0, MAX_SEGMENT);
}

/** The title, then the description, then the record id: the first readable one wins. */
export function readableSuffix(record: Record<string, unknown> | null | undefined): string {
	for (const field of ['title', 'description'] as const) {
		const candidate = sanitizeSegment(record?.[field]);

		if (candidate !== '') return candidate;
	}

	return sanitizeSegment(record?.id);
}

export type FilenameInput = {
	/** `pdf_settings.filename_prefix`, used verbatim. */
	prefix: string | null | undefined;
	/** The operator's suffix override, which never replaces the prefix. */
	override?: string | null;
	record?: Record<string, unknown> | null;
	count: number;
	contentType: ContentType;
};

/**
 * The name the operator sees.
 *
 * A zip and a multi-record merged PDF are named after the selection count because no
 * single record describes them; a single-record PDF keeps the readable record suffix.
 */
export function documentFilename(input: FilenameInput): string {
	const extension = input.contentType === 'application/zip' ? 'zip' : 'pdf';
	const override = sanitizeSegment(input.override);

	let suffix: string;

	if (override !== '') suffix = override;
	else if (input.contentType === 'application/zip' || input.count > 1) suffix = `${input.count}-documents`;
	else suffix = readableSuffix(input.record);

	const name = `${sanitizePrefix(input.prefix)}${suffix === '' ? 'document' : suffix}.${extension}`;

	return name === `.${extension}` ? `document.${extension}` : name;
}

/** The archive or merge entry name, `1`-based and zero padded. */
export function internalName(index: number, count: number): string {
	const width = Math.max(INTERNAL_WIDTH, String(Math.max(count, 1)).length);

	return `${String(index).padStart(width, '0')}.pdf`;
}
