import { compileTemplate, renderCompiledTemplate } from '../render/index.ts';
import { PdfStudioError, invalidConfiguration } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import { MAX_CACHED_THUMBNAILS, MAX_CONCURRENT_THUMBNAILS, MAX_QUEUED_THUMBNAILS, THUMBNAIL_TIMEOUT_SECONDS } from '../shared/limits.ts';
import { parsePdfSettings } from '../shared/validation.ts';
import { templateInvalid } from './diagnostics.ts';
import { composeDocument, pageSheetFromCss } from './document.ts';
import { loadFonts, referencedFonts } from './fonts.ts';
import { requestTimeoutMs, resolveBaseUrl, screenshotHtml } from './gotenberg.ts';
import { createSlots } from './slots.ts';
import { loadTheme, withLogo } from './template.ts';
import type { CompiledTemplate } from '../render/index.ts';
import type { HttpPort } from './gotenberg.ts';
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

export type Thumbnail = { bytes: Uint8Array; contentType: 'image/jpeg'; etag: string };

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
		fonts: referencedFonts(fonts, [template.css, theme.css, renderedHtml]),
		language: template.language,
		locale,
	});
	// A screenshot ignores `@page`, so the print margin becomes the body padding.
	const style = `<style>html,body{margin:0;background:#fff}body{padding:${sheet.margin}mm;box-sizing:border-box}</style>`;

	try {
		const settings = parsePdfSettings((await data.readSettings()) ?? {});
		const input = {
			baseUrl: resolveBaseUrl(settings.gotenberg_url, locale),
			html: composed.html.replace('</head>', () => `${style}\n</head>`),
			assets: composed.assets,
			fonts: composed.fonts,
			width: Math.round(sheet.width * PX_PER_MM),
			height: Math.round(sheet.height * PX_PER_MM),
		};
		// Keyed by everything the engine is given, so a changed template, theme, logo or
		// font is a new picture, and only a caller who can read them all computes the key.
		const etag = await digest({ ...input, fonts: input.fonts.map((font) => [font.name, bytesId(font.bytes)]) });
		const cache = cacheFor(dependencies.http);
		const cached = cache.get(etag);

		if (cached !== undefined) return { bytes: cached, contentType: 'image/jpeg', etag };

		const bytes = await withSlot(locale, dependencies.signal, async () => {
			try {
				return await screenshotHtml({
					...input,
					http: dependencies.http,
					timeoutMs: Math.min(requestTimeoutMs(settings.timeout_seconds), THUMBNAIL_TIMEOUT_SECONDS * 1000),
					locale,
					signal: dependencies.signal,
				});
			} catch (error) {
				throw neutral(error, locale);
			}
		});

		cache.set(etag, bytes);
		if (cache.size > MAX_CACHED_THUMBNAILS) cache.delete(cache.keys().next().value as string);

		return { bytes, contentType: 'image/jpeg', etag };
	} catch (error) {
		throw neutral(error, locale);
	}
}

const withSlot = createSlots(MAX_CONCURRENT_THUMBNAILS, MAX_QUEUED_THUMBNAILS, 'thumbnail queue full');

/** One cache per engine transport, which production creates once per process. */
const caches = new WeakMap<HttpPort, Map<string, Uint8Array>>();

function cacheFor(http: HttpPort): Map<string, Uint8Array> {
	const cache = caches.get(http) ?? new Map<string, Uint8Array>();

	caches.set(http, cache);

	return cache;
}

/** A font file keeps its bytes object until it changes on disk, so the object names it. */
const fontIds = new WeakMap<Uint8Array, number>();
let nextFontId = 0;

function bytesId(bytes: Uint8Array): number {
	const id = fontIds.get(bytes) ?? (nextFontId += 1);

	fontIds.set(bytes, id);

	return id;
}

async function digest(value: unknown): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));

	return `"${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')}"`;
}

/**
 * The same code with a message that quotes nothing: an engine answer, a URL or a
 * setting stays in the error name, which only the server log reads. A full queue quotes
 * nothing, so its busy message passes unchanged.
 */
function neutral(error: unknown, locale?: string | null): unknown {
	if (!(error instanceof PdfStudioError) || error.code === 'PDF_STUDIO_ENGINE_BUSY') return error;

	const safe = new PdfStudioError(error.code, t(locale, 'template.thumbnail_unavailable'));

	safe.name = `${error.name} [${error.message}]`;

	return safe;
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
