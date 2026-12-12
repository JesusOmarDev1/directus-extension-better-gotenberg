import { templateInvalid, themeUnavailable } from './diagnostics.ts';
import { TemplateError, validateTemplate } from '../render/index.ts';
import { invalidConfiguration } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import type { DataPort, TemplateRow, ThemeRow } from './types.ts';

/**
 * Template and theme resolution (S4).
 *
 * Resolution is decided here and reads nothing itself, so "zero candidates", "more
 * than one candidate" and "the option names a template that is not readable" are
 * unit-testable without a host. Every message is neutral and says what to change.
 */

export type LoadedTemplate = {
	id: string | number;
	collection: string;
	html: string;
	/** Rendered header markup, or `null` when the template has none (S10). */
	headerHtml: string | null;
	/** Rendered footer markup, or `null` when the template has none (S10). */
	footerHtml: string | null;
	css: string | null;
	theme: string | number | null;
};

export type LoadTemplateInput = {
	collection: string;
	/** The operation's `template` option; empty means "resolve from the collection". */
	templateId?: string | null;
	/** The requester's locale for diagnostics (S11); absent means `en-US`. */
	locale?: string | null;
};

export async function loadTemplate(data: DataPort, input: LoadTemplateInput): Promise<LoadedTemplate> {
	const requested = input.templateId === null || input.templateId === undefined ? '' : String(input.templateId).trim();
	const template = requested === '' ? await fromCollection(data, input.collection) : await byId(data, requested);

	if (template.collection !== input.collection) {
		throw invalidConfiguration(
			`The selected PDF Studio template is bound to collection "${template.collection}" but the records come from "${input.collection}".`,
		);
	}

	return validated(template, input.locale);
}

async function byId(data: DataPort, id: string): Promise<TemplateRow> {
	const template = await data.readTemplateById(id);

	if (template === null) {
		throw invalidConfiguration(
			`PDF Studio template "${id}" was not found or is not readable with this request's permissions. Check the template option or the pdf_templates permissions.`,
		);
	}

	return template;
}

async function fromCollection(data: DataPort, collection: string): Promise<TemplateRow> {
	const candidates = await data.readTemplatesForCollection(collection);

	if (candidates.length === 0) {
		throw invalidConfiguration(
			`No PDF Studio template is configured for collection "${collection}". Create one in pdf_templates with collection = "${collection}", or set the template option on the operation.`,
		);
	}

	if (candidates.length > 1) {
		throw invalidConfiguration(
			`More than one PDF Studio template is configured for collection "${collection}": ${candidates.length} candidates were read and generation needs exactly one. Set the template option on the operation to choose one.`,
		);
	}

	return candidates[0] as TemplateRow;
}

/** A template that cannot render is refused before any record is read. */
function validated(template: TemplateRow, locale?: string | null): LoadedTemplate {
	const html = template.html ?? '';

	if (html.trim() === '') {
		throw templateInvalid(t(locale, 'template.empty', { id: template.id }));
	}

	// A header and a footer are optional, but when present they carry the body syntax,
	// so they are validated the same way and before any record is read (S10).
	const headerHtml = optionalMarkup(template.header_html);
	const footerHtml = optionalMarkup(template.footer_html);

	assertRenderable(template.id, html, null, locale);
	if (headerHtml !== null) assertRenderable(template.id, headerHtml, 'header_html', locale);
	if (footerHtml !== null) assertRenderable(template.id, footerHtml, 'footer_html', locale);

	return {
		id: template.id,
		collection: template.collection,
		html,
		headerHtml,
		footerHtml,
		css: typeof template.css === 'string' ? template.css : null,
		theme: template.theme ?? null,
	};
}

function assertRenderable(
	id: string | number,
	source: string,
	field: 'header_html' | 'footer_html' | null,
	locale?: string | null,
): void {
	try {
		validateTemplate(source);
	} catch (error) {
		if (error instanceof TemplateError) {
			const where = field === null ? '' : `pdf_templates.${field}: `;

			throw templateInvalid(t(locale, 'template.unrenderable', { id, field: where, detail: error.message }));
		}

		throw error;
	}
}

/** A blank optional block is the same as no block at all. */
function optionalMarkup(value: string | null | undefined): string | null {
	return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * The theme stylesheet, read with the same accountability as the record (S7).
 * A template that points at a theme the requester cannot read is a diagnostic: the
 * document is never silently rendered without the styles it asks for.
 */
export async function loadTheme(
	data: DataPort,
	themeId: string | number | null | undefined,
	locale?: string | null,
): Promise<ThemeRow> {
	if (themeId === null || themeId === undefined || String(themeId).trim() === '') throw themeUnavailable(null, locale);

	const theme = await data.readThemeById(themeId);

	if (theme === null) throw themeUnavailable(themeId, locale);

	return theme;
}
