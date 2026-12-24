import { compileTemplate, renderCompiledTemplate } from '../render/index.ts';
import { PdfStudioError, invalidConfiguration } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import { MAX_CONCURRENT_THUMBNAILS, MAX_QUEUED_THUMBNAILS, THUMBNAIL_TIMEOUT_SECONDS } from '../shared/limits.ts';
import { parsePdfSettings } from '../shared/validation.ts';
import { engineBusy, templateInvalid } from './diagnostics.ts';
import { composeDocument, pageSheetFromCss } from './document.ts';
import { loadFonts } from './fonts.ts';
import { requestTimeoutMs, resolveBaseUrl, screenshotHtml } from './gotenberg.ts';
import { loadTheme, withLogo } from './template.ts';
import type { CompiledTemplate } from '../render/index.ts';
import type { GenerateDependencies } from './pipeline.ts';

/**
 * The approximate thumbnail of one template (S31).
 *
 * It shows the body of the first page with the template's own styles and theme, never a
 * record: every marker is filled with its own field name. Template and theme are read
 * with the caller's permissions, the document passes the same safety rules as a PDF, the
 * image is returned in memory, and nothing the engine or the settings said is repeated.
 */

export type ThumbnailRequest = { templateId: string; locale?: string | null };

export type Thumbnail = { bytes: Uint8Array; contentType: 'image/jpeg' };

/** CSS pixels per millimeter. */
const PX_PER_MM = 96 / 25.4;

/** How many rows a loop shows, so a table reads as a table. */
const SAMPLE_ROWS = 3;

export async function renderThumbnail(request: ThumbnailRequest, dependencies: GenerateDependencies): Promise<Thumbnail> {
	const { data } = dependencies;
	const locale = request.locale;
	const row = await data.readTemplateById(request.templateId);

	// Missing and unreadable are one answer, so the route discloses neither.
	if (row === null) throw invalidConfiguration(t(locale, 'template.thumbnail_unavailable'));

	const template = await withLogo(data, row, locale);
	const theme = await loadTheme(data, template.theme, locale);
	const sheet = pageSheetFromCss(template.css);
	const nodes = compileTemplate(template.html);
	let renderedHtml: string;

	try {
		renderedHtml = renderCompiledTemplate(nodes, sampleRecord(nodes), { logo: template.logo?.dataUri ?? null });
	} catch {
		throw templateInvalid(t(locale, 'template.thumbnail_unavailable'));
	}

	const fonts = dependencies.fonts ? await loadFonts(dependencies.fonts.fs, { root: dependencies.fonts.root, locale }) : [];
	const composed = composeDocument({
		renderedHtml,
		templateCss: template.css,
		themeCss: theme.css ?? null,
		fonts,
		language: template.language,
		locale,
	});
	// A screenshot ignores `@page`, so the print margin becomes the body padding.
	const style = `<style>html,body{margin:0;background:#fff}body{padding:${sheet.margin}mm;box-sizing:border-box}</style>`;

	return withSlot(locale, dependencies.signal, async () => {
		try {
			const settings = parsePdfSettings((await data.readSettings()) ?? {});
			const bytes = await screenshotHtml({
				http: dependencies.http,
				baseUrl: resolveBaseUrl(settings.gotenberg_url, locale),
				timeoutMs: Math.min(requestTimeoutMs(settings.timeout_seconds), THUMBNAIL_TIMEOUT_SECONDS * 1000),
				html: composed.html.replace('</head>', () => `${style}\n</head>`),
				assets: composed.assets,
				fonts: composed.fonts,
				width: Math.round(sheet.width * PX_PER_MM),
				height: Math.round(sheet.height * PX_PER_MM),
				locale,
				signal: dependencies.signal,
			});

			return { bytes, contentType: 'image/jpeg' as const };
		} catch (error) {
			throw neutral(error, locale);
		}
	});
}

/**
 * The same code with a message that quotes nothing: an engine answer, a URL or a
 * setting stays in the error name, which only the server log reads.
 */
function neutral(error: unknown, locale?: string | null): unknown {
	if (!(error instanceof PdfStudioError) || error.code === 'PDF_STUDIO_ENGINE_BUSY') return error;

	const safe = new PdfStudioError(error.code, t(locale, 'template.thumbnail_unavailable'));

	safe.name = `PdfStudioError [${error.message}]`;

	return safe;
}

let active = 0;
const waiting: (() => void)[] = [];

/** Runs one screenshot when a slot is free; a full queue answers busy at once. */
async function withSlot<T>(locale: string | null | undefined, signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
	if (active >= MAX_CONCURRENT_THUMBNAILS) {
		if (waiting.length >= MAX_QUEUED_THUMBNAILS) throw engineBusy('thumbnail queue full', locale);

		// The finishing run hands its slot over, so `active` does not change.
		await new Promise<void>((resolve) => waiting.push(resolve));
	} else {
		active += 1;
	}

	try {
		if (signal?.aborted === true) throw Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });

		return await run();
	} finally {
		const next = waiting.shift();

		if (next) next();
		else active -= 1;
	}
}

type Shape = { [key: string]: Shape | string | Shape[] | string[] };

/**
 * A record made of the template's own markers: every path resolves, a value prints its
 * field name, a condition is true and a loop has a few rows. No stored data is involved.
 */
export function sampleRecord(nodes: CompiledTemplate): Record<string, unknown> {
	const record: Shape = Object.create(null) as Shape;

	const set = (target: Shape, segments: readonly string[], leaf: Shape | Shape[] | string[] | string): void => {
		let at = target;

		for (const [index, segment] of segments.entries()) {
			const current = at[segment];

			if (index === segments.length - 1) {
				// The richer shape wins: a list over an object over a printable word.
				if (current === undefined || typeof current === 'string' || Array.isArray(leaf)) at[segment] = leaf;
			} else {
				if (current === undefined || typeof current === 'string') at[segment] = Object.create(null) as Shape;
				at = at[segment] as Shape;
			}
		}
	};

	const visit = (list: CompiledTemplate, item: Shape | null): void => {
		for (const node of list) {
			if (node.kind === 'value' || node.kind === 'if') {
				const { scope, segments } = node.path;
				const target = scope === 'item' ? item : record;

				if (target !== null && segments.length > 0) set(target, segments, segments.at(-1) as string);

				if (node.kind === 'if') {
					visit(node.consequent, item);
					visit(node.alternate ?? [], item);
				}
			} else if (node.kind === 'each') {
				const row: Shape = Object.create(null) as Shape;

				visit(node.body, row);
				visit(node.blank ?? [], null);
				visit(node.alternate ?? [], null);

				const value = Object.keys(row).length === 0 ? (node.path.segments.at(-1) ?? '') : row;

				set(record, node.path.segments, Array.from({ length: SAMPLE_ROWS }, () => value) as Shape[]);
			}
		}
	};

	visit(nodes, null);

	return record;
}
