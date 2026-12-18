import { assetInvalid, assetMissing, remoteResource, templateInvalid } from './diagnostics.ts';
import { FONTS_STYLESHEET, fontsStylesheet } from './fonts.ts';
import type { FontFile } from './fonts.ts';

/**
 * Document composition.
 *
 * The template supplies the body; PDF Studio supplies the shell and the stylesheets,
 * because a stylesheet has to be addressed by the name the converter serves it under
 * (`template.css`, `theme.css`). Two rules make the converter input safe:
 *
 * - template content may not choose a network destination, so every reference in an
 *   attribute or in a stylesheet is resolved locally: `data:` images, fragments, and
 *   the assets this request sends. Anything else fails the document;
 * - template content may not run scripts, so `<script>` elements and inline handlers
 *   are removed before the document is sent.
 */

const GLOBAL_STYLESHEET = 'global.css';
const TEMPLATE_STYLESHEET = 'template.css';
const THEME_STYLESHEET = 'theme.css';

/**
 * Default print page rules, plus the fixed header/footer placement PDF Studio owns (S10).
 *
 * The header and footer are composed into the same `index.html` instead of being sent as
 * Gotenberg's separate header/footer parts: one conversion per record, and the `@page`
 * margins stay in charge of the content area. Both sit below the content z-index so a
 * template body is never covered.
 */
/** The default print page rules, plus the fixed header/footer placement (S10). */
const PRINT_DEFAULTS = `@page { size: A4 portrait; margin: 12mm; }
.pdf-studio-header,
.pdf-studio-footer {
  position: fixed;
  left: 0;
  right: 0;
  z-index: -1;
}
.pdf-studio-header { top: 0; }
.pdf-studio-footer { bottom: 0; }`;

/** The page size the print defaults name: A4 portrait (S40). */
export const DEFAULT_PAGE_SHEET = { width: 210, height: 297, margin: 12 } as const;

/** One print page's real dimensions in millimeters, as the preview sizes its sheet (S40). */
export type PageSheet = { width: number; height: number; margin: number };

/**
 * Reads the page size a template's `@page` rule names (S40).
 *
 * The preview must respect the PDF's size, not assume a responsive document: the PDF is
 * whatever this rule names. `size: A4 portrait`, `size: A4 landscape`, an explicit
 * `<width> <height>` pair and a bare keyword are all understood; anything the rule does
 * not decide falls back to the print defaults, and the print margin is the last `margin`
 * the rule sets. Theme CSS may not define `@page` (composition refuses it), so the
 * template stylesheet is the only source.
 */
export function pageSheetFromCss(templateCss: string | null | undefined): PageSheet {
	const fallback: PageSheet = { ...DEFAULT_PAGE_SHEET };

	if (typeof templateCss !== 'string' || templateCss.trim() === '') return fallback;

	const css = maskCssCommentsAndStrings(templateCss);
	const atPage = /@(?:[\\0-9a-f]|\\[^\r\n]|[-_a-z0-9])*page[^{]*\{([^}]*)\}/i.exec(css);

	if (!atPage) return fallback;

	const declarations = atPage[1] ?? '';
	const sheet: PageSheet = { ...fallback };
	const margin = /margin\s*:\s*([^;]+);?/i.exec(declarations)?.[1]?.trim();

	if (margin) {
		const first = margin.split(/\s+/)[0] ?? '';
		const millimeters = /^([0-9]*\.?[0-9]+)\s*mm$/i.exec(first);

		if (millimeters) sheet.margin = Number(millimeters[1]);
	}

	const size = /size\s*:\s*([^;]+);?/i.exec(declarations)?.[1]?.trim();

	if (!size) return sheet;

	const named = /\b(a[45])\b/i.exec(size);

	if (named) {
		const longEdge = named[1]?.toLowerCase() === 'a4' ? { width: 210, height: 297 } : { width: 148, height: 210 };

		if (/\bportrait\b/i.test(size) || !/\blandscape\b/i.test(size)) {
			sheet.width = longEdge.width;
			sheet.height = longEdge.height;
		} else {
			sheet.width = longEdge.height;
			sheet.height = longEdge.width;
		}

		return sheet;
	}

	const pair = /^([0-9]*\.?[0-9]+)\s*mm\s+([0-9]*\.?[0-9]+)\s*mm$/i.exec(size);

	if (pair) {
		sheet.width = Number(pair[1]);
		sheet.height = Number(pair[2]);
	}

	return sheet;
}

/** The viewer CSS that lays one page sheet out on a neutral canvas (S40, S44). */
export function pageSheetCss(sheet: PageSheet): string {
	return [
		'html, body { margin: 0; padding: 0; background: #525659; }',
		`body { display: flex; justify-content: center; align-items: flex-start; padding: 16px; box-sizing: border-box; }`,
		`.pdf-studio-page {`,
		`  width: ${sheet.width}mm;`,
		`  min-height: ${sheet.height}mm;`,
		`  padding: ${sheet.margin}mm;`,
		'  box-sizing: border-box;',
		'  background: #fff;',
		'  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);',
		'  display: flex;',
		'  flex-direction: column;',
		'}',
		// The print stylesheet pins these shells with position: fixed and a negative
		// z-index so Chromium repeats them on every printed page; inside the preview's
		// page sheet they flow as the top and bottom blocks instead (S44).
		'.pdf-studio-page .pdf-studio-header,',
		'.pdf-studio-page .pdf-studio-footer {',
		'  position: static;',
		'  left: auto;',
		'  right: auto;',
		'  top: auto;',
		'  bottom: auto;',
		'  z-index: auto;',
		'}',
		'.pdf-studio-page .pdf-studio-footer { margin-top: auto; }',
	].join('\n');
}

/**
 * Document metas emitted in every composed head, before the stylesheet links.
 * `responsive-embedded-sizing` allows an embedded viewer to size the preview;
 * `format-detection` stops iOS auto-linking phones, addresses and emails in record data.
 */
const DEFAULT_HEAD_METAS = [
	'<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=yes, viewport-fit=cover, interactive-widget=resizes-content">',
	'<meta name="HandheldFriendly" content="true">',
	'<meta name="MobileOptimized" content="width">',
	'<meta name="responsive-embedded-sizing" content="allow-origins=*">',
	'<meta name="format-detection" content="telephone=no, address=no, email=no">',
];

/** Image types Chromium can rasterize and that cannot carry script. */
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

/** Attributes that make the engine fetch or open something. */
const REFERENCE_ATTRIBUTE =
	/\b(src|href|poster|data|action|formaction|background|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** `url(...)` inside a stylesheet. */
const STYLESHEET_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\n]*?))\s*\)/gi;

/** `@import "…"`, including the `url()` form. */
const STYLESHEET_IMPORT = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)')/gi;

/**
 * One `srcset` candidate URL. A `data:` candidate is matched first because its media
 * type separator is a comma, which the candidate separator would otherwise split.
 */
const SRCSET_CANDIDATE = /(?:^|,)\s*(data:[^\s]+|[^\s,]+)/g;

export type DocumentAsset = {
	name: string;
	contentType: 'text/css';
	text: string;
};

export type ComposedDocument = {
	/** The `index.html` part. */
	html: string;
	/** The files sent beside it, addressed by the names used in `html`. */
	assets: DocumentAsset[];
	/** The font binaries `fonts.css` addresses (S13); empty when no family is delivered. */
	fonts: readonly FontFile[];
};

export type ComposeInput = {
	/** The rendered template body. */
	renderedHtml: string;
	/** The rendered header markup; `null`, empty or blank means no header. */
	headerHtml?: string | null;
	/** The rendered footer markup; `null`, empty or blank means no footer. */
	footerHtml?: string | null;
	templateCss?: string | null;
	themeCss?: string | null;
	/**
	 * The delivered font files (S13). Their `fonts.css` is composed here, last, so a theme
	 * or a template stylesheet can address a font by its bare file name — the same name
	 * the converter writes the part under (L16).
	 */
	fonts?: readonly FontFile[] | null;
	/** The requester's locale for diagnostics (S11); absent means `en-US`. */
	locale?: string | null;
};

export function composeDocument(input: ComposeInput): ComposedDocument {
	const fonts = input.fonts ?? [];
	const assets = buildAssets(input, fonts);
	// A font is addressed by its bare file name, the one the converter writes the part
	// under, so a stylesheet may `url()` it directly and `fonts.css` resolves against the
	// same set.
	const names = new Set([...assets.map((asset) => asset.name), ...fonts.map((font) => font.name)]);
	// Scripts are removed first, so a script element neither runs nor produces a
	// confusing "remote resource" diagnostic for the file it wanted to load.
	const header = composeSection(input.headerHtml, 'pdf-studio-header');
	const body = stripExecutable(input.renderedHtml);
	const footer = composeSection(input.footerHtml, 'pdf-studio-footer');
	const content = [header, body, footer].filter((part): part is string => part !== null).join('\n');

	assertReferences(content, names, 'an attribute of the template', input.locale);

	for (const asset of assets) assertStylesheetReferences(asset.text, names, asset.name, input.locale);

	const links = assets.map((asset) => `<link rel="stylesheet" href="${asset.name}">`);

	return {
		html: ['<!DOCTYPE html>', '<html>', '<head>', '<meta charset="utf-8">', ...DEFAULT_HEAD_METAS, ...links, '</head>', '<body>']
			.concat([content, '</body>', '</html>', ''])
			.join('\n'),
		assets,
		fonts,
	};
}

/** One optional fixed block, or `null` when the template supplies nothing. */
function composeSection(html: string | null | undefined, className: string): string | null {
	if (typeof html !== 'string' || html.trim() === '') return null;

	return `<div class="${className}">\n${stripExecutable(html)}\n</div>`;
}

function buildAssets(input: ComposeInput, fonts: readonly FontFile[]): DocumentAsset[] {
	const assets: DocumentAsset[] = [
		{ name: GLOBAL_STYLESHEET, contentType: 'text/css', text: PRINT_DEFAULTS },
	];
	const templateCss = asStylesheet(input.templateCss);
	const themeCss = asStylesheet(input.themeCss);

	if (themeCss !== null) {
		if (containsPageAtRule(themeCss)) {
			throw templateInvalid('Theme CSS cannot define @page; set print page rules in template CSS.');
		}

		assets.push({ name: THEME_STYLESHEET, contentType: 'text/css', text: themeCss });
	}

	if (templateCss !== null) assets.push({ name: TEMPLATE_STYLESHEET, contentType: 'text/css', text: templateCss });

	// Fonts come last: `@font-face` rules do not depend on order, but the family variables
	// the stylesheet publishes are what a theme and a template stack read.
	if (fonts.length > 0) {
		assets.push({ name: FONTS_STYLESHEET, contentType: 'text/css', text: fontsStylesheet(fonts) });
	}

	return assets;
}

function containsPageAtRule(css: string): boolean {
	const identifiers = maskCssCommentsAndStrings(css).matchAll(/@((?:\\[0-9a-f]{1,6}\s?|\\[^\r\n]|[-_a-z0-9])+)/gi);

	for (const [, identifier] of identifiers) {
		const decoded = (identifier ?? '').replace(/\\([0-9a-f]{1,6})\s?|\\([^\r\n])/gi, (_match, hexadecimal: string | undefined, escaped: string | undefined) =>
			hexadecimal === undefined ? escaped ?? '' : String.fromCodePoint(Number.parseInt(hexadecimal, 16)),
		);

		if (decoded.toLowerCase() === 'page') return true;
	}

	return false;
}

function maskCssCommentsAndStrings(css: string): string {
	let masked = '';
	let quote: '"' | "'" | null = null;

	for (let index = 0; index < css.length; index += 1) {
		const current = css[index] ?? '';
		const next = css[index + 1] ?? '';

		if (quote !== null) {
			masked += ' ';

			if (current === '\\') {
				masked += next === '' ? '' : ' ';
				index += 1;
			} else if (current === quote) {
				quote = null;
			}

			continue;
		}

		if (current === '/' && next === '*') {
			masked += '  ';
			index += 1;

			while (index + 1 < css.length && !(css[index] === '*' && css[index + 1] === '/')) {
				masked += ' ';
				index += 1;
			}

			if (index + 1 < css.length) {
				masked += '  ';
				index += 1;
			}

			continue;
		}

		if (current === '"' || current === "'") {
			quote = current;
			masked += ' ';
			continue;
		}

		masked += current;
	}

	return masked;
}

function asStylesheet(value: string | null | undefined): string | null {
	return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function assertReferences(
	html: string,
	names: ReadonlySet<string>,
	origin: string,
	locale?: string | null,
): void {
	for (const match of html.matchAll(REFERENCE_ATTRIBUTE)) {
		const attribute = match[1].toLowerCase();
		const value = match[2] ?? match[3] ?? match[4] ?? '';

		if (attribute === 'srcset') {
			for (const candidate of value.matchAll(SRCSET_CANDIDATE)) {
				resolveReference(candidate[1] ?? '', names, `<${attribute}> ${origin}`, locale);
			}

			continue;
		}

		resolveReference(value, names, `<${attribute}> ${origin}`, locale);
	}
}

function assertStylesheetReferences(
	css: string,
	names: ReadonlySet<string>,
	origin: string,
	locale?: string | null,
): void {
	for (const match of css.matchAll(STYLESHEET_URL)) {
		resolveReference(match[1] ?? match[2] ?? match[3] ?? '', names, `url() in ${origin}`, locale);
	}

	for (const match of css.matchAll(STYLESHEET_IMPORT)) {
		resolveReference(match[1] ?? match[2] ?? '', names, `@import in ${origin}`, locale);
	}
}

/** Classifies one reference: local, embedded, remote or missing. */
function resolveReference(raw: string, names: ReadonlySet<string>, where: string, locale?: string | null): void {
	const reference = raw.trim();

	if (reference === '' || reference.startsWith('#')) return;

	if (/^data:/i.test(reference)) {
		assertEmbeddedImage(reference, locale);

		return;
	}

	if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith('//')) throw remoteResource(where, locale);

	const name = reference.replace(/^\.\//, '').replace(/^\/+/, '');

	if (!names.has(name)) throw assetMissing(name, where, locale);
}

/** A `data:` image is bytes on the server, so its payload is validated before sending. */
function assertEmbeddedImage(uri: string, locale?: string | null): void {
	const comma = uri.indexOf(',');

	if (comma < 0) throw assetInvalid('the data: URI has no payload.', locale);

	const meta = uri.slice('data:'.length, comma);
	const payload = uri.slice(comma + 1).replace(/\s+/g, '');
	const [rawType, ...parameters] = meta.split(';');
	const mediaType = (rawType ?? '').trim().toLowerCase();
	const encoded = parameters.some((parameter) => parameter.trim().toLowerCase() === 'base64');

	if (!encoded) throw assetInvalid('a data: image must be base64 encoded.', locale);

	if (!ALLOWED_IMAGE_TYPES.has(mediaType)) {
		throw assetInvalid(`the type "${mediaType === '' ? 'unknown' : mediaType}" is not allowed.`, locale);
	}

	if (payload === '' || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) {
		throw assetInvalid('its base64 payload is empty or malformed.', locale);
	}

	let decoded: string;

	try {
		decoded = atob(payload);
	} catch {
		throw assetInvalid('its base64 payload cannot be decoded.', locale);
	}

	if (decoded === '') throw assetInvalid('its base64 payload is empty.', locale);
}

/** Removes script elements and inline handlers; the body is otherwise untouched. */
function stripExecutable(html: string): string {
	return html
		.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
		.replace(/<script\b[^>]*>/gi, '')
		.replace(/<[^>]*>/g, (tag) => tag.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi, ''));
}
