import { compileTemplate, renderCompiledTemplate, templateReads } from '../render/index.ts';
import { fieldUnavailable, passwordEmpty, passwordUnreadable, recordUnreadable } from './diagnostics.ts';
import { composeDocument, pageSheetCss, pageSheetFromCss } from './document.ts';
import { loadTemplate, loadTheme } from './template.ts';
import { loadImages } from './images.ts';
import { isLanguageCode } from '../shared/validation.ts';
import { applyTranslations, runLanguage } from './translations.ts';
import type { CompiledTemplate, FieldChoices, ImageRequest, TemplateReads } from '../render/index.ts';
import type { ComposedDocument } from './document.ts';
import type { LoadedTemplate } from './template.ts';
import type { DataPort, Language, RecordRow } from './types.ts';

/**
 * Rendering one record with its template, for both the PDF run and the preview.
 *
 * The preview reads no settings and never calls the engine: it must work for a
 * collection an editor may look at, whether or not Gotenberg is reachable.
 */

type RenderedRecord = { renderedHtml: string; headerHtml: string | null; footerHtml: string | null; watermark?: string };

/** The data URI of an image marker; `part` is the template column it stands in. */
export type ImageSource = (part: string, request: ImageRequest) => string;

/** The renderer of one record, carrying what it will read from that record. */
export type RecordRenderer = ((record: RecordRow, id: string, image?: ImageSource, choices?: Choices) => RenderedRecord) & { reads: TemplateReads };

/** The choices of the labelled fields, by their dotted path (S13). */
export type Choices = ReadonlyMap<string, FieldChoices>;

/**
 * Compiles a template once and returns the renderer of one record: its body, header
 * and footer, with a missing field reported against that record.
 *
 * `shellsFirst` renders header and footer before the body, which decides the failure
 * a record with several broken parts reports: the preview has always answered with
 * the shell's, the PDF run with the body's.
 */
export function createRecordRenderer(
	template: LoadedTemplate,
	options: { shellsFirst?: boolean; watermark?: boolean } = {},
): RecordRenderer {
	const body = compileTemplate(template.html);
	const header = template.headerHtml === null ? null : compileTemplate(template.headerHtml);
	const footer = template.footerHtml === null ? null : compileTemplate(template.footerHtml);
	// Only the PDF run stamps a watermark; the HTML preview never reads its markers.
	const watermark = options.watermark !== true || template.watermark === null ? null : compileTemplate(template.watermark);
	const logo = template.logo?.dataUri ?? null;

	const reads = templateReads([body, header, footer, watermark].filter((nodes) => nodes !== null));
	const renderOne = (record: RecordRow, id: string, image?: ImageSource, choices?: Choices): RenderedRecord => {
		const render = (nodes: CompiledTemplate, part: string, plain = false): string => {
			try {
				return renderCompiledTemplate(nodes, record, {
					logo,
					image: image && ((request) => image(part, request)),
					plain,
					choices: choices && ((field) => choices.get(field) ?? null),
					locale: template.language,
					timeZone: template.timeZone,
				});
			} catch (error) {
				throw fieldUnavailable(id, part, error instanceof Error ? error : new Error(String(error)));
			}
		};
		// A header or footer is optional and never blocks a run when it is empty (S10).
		const shells = () => ({
			headerHtml: header === null ? null : render(header, 'header_html'),
			footerHtml: footer === null ? null : render(footer, 'footer_html'),
		});

		if (options.shellsFirst === true) {
			const first = shells();

			return { renderedHtml: render(body, 'html'), ...first };
		}

		return {
			renderedHtml: render(body, 'html'),
			...shells(),
			...(watermark !== null && { watermark: render(watermark, 'pdf_watermark', true).trim() }),
		};
	};

	return Object.assign(renderOne, { reads });
}

/**
 * The languages of the translations the collection's template prints in one language (S17):
 * a field read through its list, not through the rows of a loop or total over that list.
 */
export async function templateLanguages(
	request: { collection: string; templateId?: string | null },
	data: DataPort,
): Promise<Language[]> {
	const template = await loadTemplate(data, request);
	const reads: { path: string[]; row: number }[] = [];
	const names = (path: readonly string[]) => path.filter((part) => !/^\d+$/.test(part)).length;

	templateReads(
		[template.html, template.headerHtml, template.footerHtml, template.watermark]
			.filter((source) => source !== null)
			.map((source) => compileTemplate(source)),
		(path, row) => reads.push({ path, row: names(path.slice(0, row)) }),
	);

	const sources = new Map<string, string>();

	for (const { path, row } of reads) {
		for (const { path: list, collection, key } of await data.readTranslations(request.collection, [path])) {
			if (list.length > row) sources.set(collection, key);
		}
	}

	const found = new Map<string, Language>();

	for (const [collection, key] of sources) {
		for (const language of await data.readLanguages(collection, key)) {
			if (isLanguageCode(language.code)) found.set(language.code, language);
		}
	}

	return [...found.values()].sort((a, b) => (a.name ?? a.code).localeCompare(b.name ?? b.code, 'en'));
}

/** Field metadata is read once per run, and only for a template that labels a value (S14). */
export async function loadChoices(
	render: RecordRenderer,
	data: DataPort,
	collection: string,
	languages: readonly string[],
): Promise<Choices | undefined> {
	const { labels } = render.reads;

	return labels === undefined ? undefined : data.readChoices(collection, labels, languages);
}

/**
 * The record's own password. A field the requester may not read is absent from the row,
 * and a concealed one arrives masked: encrypting with the mask would protect nothing.
 */
export function readPassword(record: RecordRow, field: string, id: string): string {
	const value = Object.hasOwn(record, field) ? record[field] : undefined;

	if (value === undefined || value === '**********') throw passwordUnreadable(id, field);
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	if (typeof value === 'string' && value.trim() !== '') return value;

	throw passwordEmpty(id, field);
}

/** Renders one existing record as a complete, self-contained HTML document. */
export async function previewHtml(
	request: { collection: string; id: string; templateId?: string | null; language?: string | null },
	data: DataPort,
): Promise<string> {
	const { collection, id } = request;
	const loaded = await loadTemplate(data, { collection, templateId: request.templateId ?? null });
	const language = runLanguage(request.language, loaded.language);
	const template = { ...loaded, language: language.document };
	const theme = await loadTheme(data, template.theme);
	const renderRecord = createRecordRenderer(template, { shellsFirst: true });
	const rows = await data.readRecords(collection, [id], renderRecord.reads);
	const record = rows[0];

	if (record === null || record === undefined) throw recordUnreadable(1, [id]);
	// Not encrypted, but it must not open for someone who cannot read the password.
	if (template.passwordField !== null) readPassword(record, template.passwordField, id);

	applyTranslations([record], await data.readTranslations(collection, renderRecord.reads.paths), language.wanted);

	const images = await loadImages(renderRecord, [{ record, id }], data);
	const choices = await loadChoices(renderRecord, data, collection, language.labels);
	const composed = composeDocument({
		...renderRecord(record, id, images, choices),
		badges: renderRecord.reads.badges,
		templateCss: template.css,
		themeCss: theme?.css ?? null,
		language: template.language,
	});

	return previewPageSheet(composed, template.css);
}

/**
 * Sizes the preview to the real print page (S40).
 *
 * A browser document is responsive by default, but the PDF is not: it is whatever the
 * `@page` rule names (A4 portrait and 12mm by default). The preview therefore wraps the
 * flowed content in one `.pdf-studio-page` sheet with the page's own width, minimum
 * height and padding, centered on a neutral viewer canvas like a paper viewer would.
 * The fixed header/footer shells stay outside the sheet: their print geometry lives in
 * `global.css`, which the browser cannot reproduce in a flowed preview anyway.
 */
function previewPageSheet(document: ComposedDocument, templateCss: string | null): string {
	const sheet = pageSheetFromCss(templateCss);
	const style = `<style data-asset="preview-sheet.css">\n${pageSheetCss(sheet).replace(/<\/style/gi, '<\\/style')}\n</style>`;
	const { html } = document;
	// Positions in the composed document, taken before any stylesheet is inlined: its head
	// holds no author text, so the first `<body>` is the shell's, and so is the last `</body>`.
	const opened = html.indexOf('<body>') + '<body>'.length;
	const closed = html.lastIndexOf('</body>');

	// The composed document opens `<body>` and flows header/footer/content; the sheet wraps
	// the flow, and the viewer rules style the html/body around it.
	return `${inlineStylesheets(html.slice(0, opened), document)}\n${style}\n<div class="pdf-studio-page">${html.slice(opened, closed)}</div>\n${html.slice(closed)}`;
}

/**
 * Turns the stylesheet links of the composed head into inline `style` elements.
 *
 * Composition addresses its stylesheets by the names the converter serves them under,
 * which a browser cannot resolve: the preview would lose every style. The stylesheets
 * are the ones composition already validated, and `</style` is escaped so a stylesheet
 * cannot end the element early. One pass over the head: inlined CSS is never searched.
 */
function inlineStylesheets(head: string, document: ComposedDocument): string {
	const styles = new Map(document.assets.map((asset) => [
		`<link rel="stylesheet" href="${asset.name}">`,
		`<style data-asset="${asset.name}">\n${asset.text.replace(/<\/style/gi, '<\\/style')}\n</style>`,
	]));

	return head.replace(/<link rel="stylesheet" href="[^"]*">/g, (link) => styles.get(link) ?? link);
}
