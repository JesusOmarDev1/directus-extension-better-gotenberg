import { PdfStudioError } from '../shared/errors.ts';

/** A template is structurally wrong, so it was rejected before any record was read. */
export const TEMPLATE_SYNTAX = 'PDF_STUDIO_TEMPLATE_SYNTAX';

/** The record could not supply what the template asks for, or supplied an unusable shape. */
export const TEMPLATE_VALUE = 'PDF_STUDIO_TEMPLATE_VALUE';

export type TemplateErrorCode = typeof TEMPLATE_SYNTAX | typeof TEMPLATE_VALUE;

/** 1-based position of the marker that produced the diagnostic. */
export type TemplatePosition = { line: number; column: number };

/**
 * A renderer diagnostic.
 *
 * The message is deliberately neutral: it never echoes stored HTML or a value. It gives
 * the marker position and, where it applies, the source block number, both as numbers.
 * The one author text repeated is an unknown marker itself, quoted and cut.
 */
export class TemplateError extends PdfStudioError {
	readonly line: number | null = null;
	readonly column: number | null = null;

	constructor(code: TemplateErrorCode, message: string, position?: TemplatePosition) {
		super(code, message);
		this.name = 'TemplateError';

		if (position) {
			this.line = position.line;
			this.column = position.column;
		}
	}
}
