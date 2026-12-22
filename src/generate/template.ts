import { templateInvalid, templateOverrideRefused, themeUnavailable } from './diagnostics.ts';
import { loadLogo } from './logo.ts';
import { TemplateError, validateTemplate } from '../render/index.ts';
import { invalidConfiguration } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import type { LoadedLogo } from './logo.ts';
import type { DataPort, TemplateRow, ThemeRow } from './types.ts';

/**
 * Template and theme resolution (S4, S2).
 *
 * The template of a collection is the one an administrator assigned to that collection
 * in its configuration (`directus_collections.pdf_studio_template`). Resolution never
 * looks for a template of its own: a collection without an assignment is refused even
 * when readable templates exist, and a request may only restate the assigned id.
 * Resolution is decided here and reads nothing itself, so every refusal is
 * unit-testable without a host. Every message is neutral and says what to change.
 */

export type LoadedTemplate = {
	id: string | number;
	html: string;
	/** Rendered header markup, or `null` when the template has none (S10). */
	headerHtml: string | null;
	/** Rendered footer markup, or `null` when the template has none (S10). */
	footerHtml: string | null;
	css: string | null;
	theme: string | number | null;
	/** The validated template logo, read once per request (S2); `null` when none is assigned. */
	logo: LoadedLogo | null;
};

export type LoadTemplateInput = {
	collection: string;
	/**
	 * The `template` query value. It may only repeat the assigned id; any other value is
	 * refused before a template is fetched (S2).
	 */
	templateId?: string | null;
	/** The requester's locale for diagnostics (S11); absent means `en-US`. */
	locale?: string | null;
};

export async function loadTemplate(data: DataPort, input: LoadTemplateInput): Promise<LoadedTemplate> {
	const collection = input.collection;
	const assignment = await data.readCollectionTemplate(collection);

	if (assignment.state === 'unreadable') {
		throw invalidConfiguration(t(input.locale, 'template.assignment_unreadable', { collection }));
	}

	if (assignment.state === 'unassigned') {
		throw invalidConfiguration(t(input.locale, 'template.unassigned_for_collection', { collection }));
	}

	const assigned = assignment.templateId;
	const requested = input.templateId === null || input.templateId === undefined ? '' : String(input.templateId).trim();

	// The override is refused before the template is fetched, so a conflicting id can
	// never be read — not even one the requester is allowed to see (S2).
	if (requested !== '' && requested !== String(assigned)) {
		throw templateOverrideRefused(requested, collection, input.locale);
	}

	const template = await data.readTemplateById(assigned);

	// A stale or deleted assignment, or one the requester cannot read, fails closed:
	// there is no implicit fallback to another template. The diagnostic never names the
	// assigned id, so an unprivileged caller learns nothing about the configuration.
	if (template === null) {
		throw invalidConfiguration(t(input.locale, 'template.assigned_unreadable', { collection }));
	}

	const base = validated(template, input.locale);
	// The logo belongs to the template configuration: it is validated on every request
	// even when the markup has no {{logo}} marker, and reused by all paths and records.
	const logo = await loadLogo(data, template.logo ?? null, input.locale);

	return { ...base, logo };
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
		html,
		headerHtml,
		footerHtml,
		css: typeof template.css === 'string' ? template.css : null,
		theme: template.theme ?? null,
		logo: null,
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
