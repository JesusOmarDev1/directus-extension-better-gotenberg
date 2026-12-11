/**
 * Filenames.
 *
 * Two names exist for every run and they are deliberately different (S4/S5):
 * - the internal entry name, `0001.pdf`, which is sortable and is what the merge
 *   stage orders by;
 * - the operator facing filename, `{prefix}{suffix}.pdf`, built from the configured
 *   prefix, a readable field and the operator's optional override.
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
 * A zip is named after the selection because no single record describes it; a single
 * or merged PDF is named after the first record.
 */
export function documentFilename(input: FilenameInput): string {
	const extension = input.contentType === 'application/zip' ? 'zip' : 'pdf';
	const override = sanitizeSegment(input.override);

	let suffix: string;

	if (override !== '') suffix = override;
	else if (input.contentType === 'application/zip') suffix = `${input.count}-documents`;
	else suffix = readableSuffix(input.record);

	const name = `${sanitizePrefix(input.prefix)}${suffix === '' ? 'document' : suffix}.${extension}`;

	return name === `.${extension}` ? `document.${extension}` : name;
}

/** The archive or merge entry name, `1`-based and zero padded. */
export function internalName(index: number, count: number): string {
	const width = Math.max(INTERNAL_WIDTH, String(Math.max(count, 1)).length);

	return `${String(index).padStart(width, '0')}.pdf`;
}
