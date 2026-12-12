import { templateInvalid, themeUnavailable } from './diagnostics.ts';
import { TemplateError, validateTemplate } from '../render/index.ts';
import { invalidConfiguration } from '../shared/errors.ts';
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
	css: string | null;
	theme: string | number | null;
};

export type LoadTemplateInput = {
	collection: string;
	/** The operation's `template` option; empty means "resolve from the collection". */
	templateId?: string | null;
};

export async function loadTemplate(data: DataPort, input: LoadTemplateInput): Promise<LoadedTemplate> {
	const requested = input.templateId === null || input.templateId === undefined ? '' : String(input.templateId).trim();
	const template = requested === '' ? await fromCollection(data, input.collection) : await byId(data, requested);

	if (template.collection !== input.collection) {
		throw invalidConfiguration(
			`The selected PDF Studio template is bound to collection "${template.collection}" but the records come from "${input.collection}".`,
		);
	}

	return validated(template);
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
function validated(template: TemplateRow): LoadedTemplate {
	const html = template.html ?? '';

	if (html.trim() === '') {
		throw templateInvalid(
			`pdf_templates.${template.id}.html is empty. A template needs an HTML body with the PDF Studio syntax.`,
		);
	}

	try {
		validateTemplate(html);
	} catch (error) {
		if (error instanceof TemplateError) {
			throw templateInvalid(`The PDF Studio template "${template.id}" cannot be rendered: ${error.message}`);
		}

		throw error;
	}

	return {
		id: template.id,
		collection: template.collection,
		html,
		css: typeof template.css === 'string' ? template.css : null,
		theme: template.theme ?? null,
	};
}

/**
 * The theme stylesheet, read with the same accountability as the record (S7).
 * A template that points at a theme the requester cannot read is a diagnostic: the
 * document is never silently rendered without the styles it asks for.
 */
export async function loadTheme(data: DataPort, themeId: string | number | null | undefined): Promise<ThemeRow> {
	if (themeId === null || themeId === undefined || String(themeId).trim() === '') throw themeUnavailable(null);

	const theme = await data.readThemeById(themeId);

	if (theme === null) throw themeUnavailable(themeId);

	return theme;
}
