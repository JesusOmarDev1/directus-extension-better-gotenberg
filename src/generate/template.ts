import { templateAssignmentUnavailable, templateInvalid, templateOverrideRefused, themeUnavailable } from './diagnostics.ts';
import { loadLogo } from './logo.ts';
import { TemplateError, validateTemplate } from '../render/index.ts';
import { t, wording } from '../shared/i18n/index.ts';
import { isLanguageTag, isTimeZone } from '../shared/validation.ts';
import type { LoadedLogo } from './logo.ts';
import type { DataPort, TemplateRow, ThemeRow } from './types.ts';

/**
 * Template and theme resolution (S4, S2).
 *
 * The template of a collection is the one an administrator assigned to that collection
 * in its configuration (`directus_collections.pdf_studio_template_ref`). Resolution never
 * looks for a template of its own: a collection without an assignment is refused even
 * when readable templates exist, and a request may only restate the assigned id. The
 * assigned template is read with the caller's permissions before a restatement is
 * compared, and an absent or unreadable assignment shares one uniform public refusal
 * with an unreadable assigned template; the internal cause stays in the server log.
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
	/** Watermark markup, or `null` when the template has none (S3). */
	watermark: string | null;
	/** The record field holding the PDF password, or `null` when the PDF is open (S4). */
	passwordField: string | null;
	/** The template's fixed password; `null` when it has none or a record field wins (S8). */
	password: string | null;
	theme: string | number | null;
	/** The validated template logo, read once per request (S2); `null` when none is assigned. */
	logo: LoadedLogo | null;
	/** Ask the engine for a tagged PDF; true whenever bookmarks are (S29). */
	tagged: boolean;
	bookmarks: boolean;
	/** A validated language tag, or `null`. */
	language: string | null;
	/** A validated IANA zone, or `null` for UTC. */
	timeZone: string | null;
};

export type LoadTemplateInput = {
	collection: string;
	/**
	 * The `template` query value. It may only repeat the assigned id; a valid value is
	 * compared only after the assigned template is read with the caller's permissions (S2).
	 */
	templateId?: string | null;
};

export async function loadTemplate(data: DataPort, input: LoadTemplateInput): Promise<LoadedTemplate> {
	const collection = input.collection;
	const assignment = await data.readCollectionTemplate(collection);

	// Assignment state is not disclosed before the caller-scoped template read: absent
	// and unreadable assignments answer the same uniform configuration error as an
	// assigned template the requester cannot read.
	if (assignment.state === 'unassigned') {
		throw templateAssignmentUnavailable(collection, 'unassigned');
	}

	if (assignment.state === 'unreadable') {
		throw templateAssignmentUnavailable(collection, 'assignment-unreadable');
	}

	const assigned = assignment.templateId;
	const template = await data.readTemplateById(assigned);

	// A stale or deleted assignment, or one the requester cannot read, fails closed with
	// the same uniform diagnostic: there is no implicit fallback to another template and
	// the assigned id never leaves the server.
	if (template === null) {
		throw templateAssignmentUnavailable(collection, 'assigned-template-unreadable');
	}

	// A valid restatement is compared only after the assigned template was read with the
	// caller's permissions, so a caller who cannot read it learns nothing about whether
	// the value matched. The conflicting id itself is never fetched (S2).
	const requested = input.templateId === null || input.templateId === undefined ? '' : String(input.templateId).trim();

	if (requested !== '' && requested !== String(assigned)) {
		throw templateOverrideRefused(requested, collection);
	}

	return withLogo(data, template);
}

/** A template that already was read with the caller's permissions, validated and with its logo. */
async function withLogo(data: DataPort, template: TemplateRow): Promise<LoadedTemplate> {
	const base = validated(template);
	// The logo belongs to the template configuration: it is validated on every request
	// even when the markup has no {{logo}} marker, and reused by all paths and records.
	const logo = await loadLogo(data, template.logo ?? null);

	return { ...base, logo };
}

/** A template that cannot render is refused before any record is read. */
function validated(template: TemplateRow): LoadedTemplate {
	const html = template.html ?? '';

	if (html.trim() === '') {
		throw templateInvalid(wording('template.empty', { id: template.id }));
	}

	// A header and a footer are optional, but when present they carry the body syntax,
	// so they are validated the same way and before any record is read (S10).
	const headerHtml = optionalMarkup(template.header_html);
	const footerHtml = optionalMarkup(template.footer_html);

	assertRenderable(template.id, html, null);
	if (headerHtml !== null) assertRenderable(template.id, headerHtml, 'header_html');
	if (footerHtml !== null) assertRenderable(template.id, footerHtml, 'footer_html');

	const watermark = optionalMarkup(template.pdf_watermark);

	if (watermark !== null) assertRenderable(template.id, watermark, 'pdf_watermark');

	const language = typeof template.pdf_language === 'string' ? template.pdf_language.trim() : '';

	if (language !== '' && !isLanguageTag(language)) {
		throw templateInvalid(wording('template.language_invalid', { id: template.id }));
	}

	const timeZone = typeof template.pdf_timezone === 'string' ? template.pdf_timezone.trim() : '';

	if (timeZone !== '' && !isTimeZone(timeZone)) {
		throw templateInvalid(wording('template.timezone_invalid', { id: template.id }));
	}

	const passwordField = optionalMarkup(template.pdf_password_field)?.trim() ?? null;
	// The record field wins: the fixed password is then neither used nor checked.
	const fixed = passwordField === null ? template.pdf_password : null;

	// Fail closed. A mask saved as the value is not a password either.
	if (passwordField === null && (template.pdf_password_unreadable === true || fixed === '**********')) {
		throw templateInvalid(wording('template.password_unreadable', { id: template.id }));
	}

	const bookmarks = template.pdf_bookmarks === true;

	return {
		tagged: bookmarks || template.pdf_tagged === true,
		bookmarks,
		language: language === '' ? null : language,
		timeZone: timeZone === '' ? null : timeZone,
		id: template.id,
		html,
		headerHtml,
		footerHtml,
		watermark,
		passwordField,
		password: fixed || null,
		css: typeof template.css === 'string' ? template.css : null,
		theme: template.theme ?? null,
		logo: null,
	};
}

function assertRenderable(
	id: string | number,
	source: string,
	field: 'header_html' | 'footer_html' | 'pdf_watermark' | null,
): void {
	try {
		validateTemplate(source);
	} catch (error) {
		if (error instanceof TemplateError) {
			const where = field === null ? '' : `pdf_templates.${field}: `;

			const { line, column, message: detail } = error;

			const invalid = templateInvalid((locale) => {
				const position = line == null ? '' : t(locale, 'template.position', { line, column: column ?? 0 });

				return t(locale, 'template.unrenderable', { id, field: where, detail, position });
			});

			// The MCP tools quote their caller's draft at this position.
			invalid.cause = error;

			throw invalid;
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
): Promise<ThemeRow> {
	if (themeId === null || themeId === undefined || String(themeId).trim() === '') throw themeUnavailable(null);

	const theme = await data.readThemeById(themeId);

	if (theme === null) throw themeUnavailable(themeId);

	return theme;
}
