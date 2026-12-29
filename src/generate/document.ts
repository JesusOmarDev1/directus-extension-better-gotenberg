import { assetInvalid, assetMissing, remoteResource, templateInvalid } from './diagnostics.ts';
import { assertStylesheetSafe, sanitizeHtmlFragment, stylesheetDefinesPageRule } from './document-security.ts';
import { maskCssCommentsAndStrings, pageAtRuleEnd } from '../shared/page-rule.ts';
import { FONTS_STYLESHEET, fontsStylesheet } from './fonts.ts';
import type { ReferenceValidator } from './document-security.ts';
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

/**
 * The default badge (S13), added to `global.css` only for a template that prints one. It is
 * linked first and has one class of specificity, so a theme or template rule wins. The
 * adjust property prints the background: the engine leaves backgrounds out by default.
 */
const BADGE_STYLE = `.pdf-badge {
  display: inline-block;
  padding: 0 0.6em;
  border-radius: 1em;
  background: var(--pdf-badge-bg, #e4e4e7);
  color: var(--pdf-badge-fg, #18181b);
  font-size: 0.875em;
  line-height: 1.6;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}`;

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
	const declarations = pageRuleBody(css);

	if (declarations === null) return fallback;

	const sheet: PageSheet = { ...fallback };
	const margin = /margin\s*:\s*([^;]+);?/i.exec(declarations)?.[1]?.trim();

	if (margin) {
		const first = margin.split(/\s+/)[0] ?? '';
		const millimeters = /^([0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*mm$/i.exec(first);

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

	const pair = /^([0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*mm\s+([0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*mm$/i.exec(size);

	if (pair) {
		sheet.width = Number(pair[1]);
		sheet.height = Number(pair[2]);
	}

	return sheet;
}

/** The block of the first `@page` rule in masked CSS, or `null`. Linear on any input (S2). */
function pageRuleBody(css: string): string | null {
	const end = pageAtRuleEnd(css);

	if (end === null) return null;

	const open = css.indexOf('{', end);
	if (open < 0) return null;

	// Only the rule's own declarations: nested margin boxes hold theirs.
	let body = '';
	let depth = 0;

	for (let index = open; index < css.length; index += 1) {
		const current = css[index];

		if (current === '{') depth += 1;
		else if (current === '}') {
			depth -= 1;
			if (depth === 0) return body;
			// Keeps the box's selector apart from the declaration after it.
			if (depth === 1) body += ';';
		} else if (depth === 1) body += current;
	}

	return null;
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

export type SharedDocumentStyles = {
	templateCss?: string | null;
	themeCss?: string | null;
	/**
	 * The delivered font files (S13). Their `fonts.css` is composed here, last, so a theme
	 * or a template stylesheet can address a font by its bare file name — the same name
	 * the converter writes the part under (L16).
	 */
	fonts?: readonly FontFile[] | null;
	/** A validated language tag for `<html lang>`; absent leaves the shell as it was (S29). */
	language?: string | null;
	/** The documents carry badges, so `global.css` styles them (S13). */
	badges?: boolean;
};

export type DocumentBody = {
	/** The rendered template body. */
	renderedHtml: string;
	/** The rendered header markup; `null`, empty or blank means no header. */
	headerHtml?: string | null;
	/** The rendered footer markup; `null`, empty or blank means no footer. */
	footerHtml?: string | null;
};

export type ComposeInput = SharedDocumentStyles & DocumentBody;

export type DocumentComposer = (body: DocumentBody) => ComposedDocument;

type PreparedStyles = {
	assets: DocumentAsset[];
	fonts: readonly FontFile[];
	validateReference: ReferenceValidator;
};

/**
 * Builds one generation's shared stylesheet inventory once and reuses it for every
 * record, while still validating each record's own markup and inline styles against
 * that exact asset inventory.
 *
 * Preparation stays lazy so the first record's markup order matches a single
 * composition: fields are rendered, then the shared assets are built beside the first
 * document, then its markup is sanitized and the shared stylesheets are validated once.
 */
export function createDocumentComposer(styles: SharedDocumentStyles): DocumentComposer {
	let prepared: PreparedStyles | null = null;
	let assetsValidated = false;

	const prepare = (): PreparedStyles => {
		if (prepared !== null) return prepared;

		const fonts = styles.fonts ?? [];
		const assets = buildAssets(styles, fonts);
		// A font is addressed by its bare file name, the one the converter writes the part
		// under, so a stylesheet may `url()` it directly and `fonts.css` resolves against the
		// same set.
		const names = new Set([...assets.map((asset) => asset.name), ...fonts.map((font) => font.name)]);
		const validateReference: ReferenceValidator = (raw, where) =>
			resolveReference(raw, names, where);

		prepared = { assets, fonts, validateReference };

		return prepared;
	};

	return (body: DocumentBody): ComposedDocument => {
		const { assets, fonts, validateReference } = prepare();
		// Scripts are removed first, so a script element neither runs nor produces a
		// confusing "remote resource" diagnostic for the file it wanted to load.
		const header = composeSection(body.headerHtml, 'pdf-studio-header', validateReference);
		const rendered = sanitizeHtmlFragment(body.renderedHtml, validateReference);
		const footer = composeSection(body.footerHtml, 'pdf-studio-footer', validateReference);
		const content = [header, rendered, footer].filter((part): part is string => part !== null).join('\n');

		if (!assetsValidated) {
			for (const asset of assets) assertStylesheetSafe(asset.text, asset.name, validateReference);
			assetsValidated = true;
		}

		const links = assets.map((asset) => `<link rel="stylesheet" href="${asset.name}">`);

		return {
			html: ['<!DOCTYPE html>', styles.language ? `<html lang="${styles.language}">` : '<html>', '<head>', '<meta charset="utf-8">', ...DEFAULT_HEAD_METAS, ...links, '</head>', '<body>']
				.concat([content, '</body>', '</html>', ''])
				.join('\n'),
			assets: assets.map((asset) => ({ ...asset })),
			fonts,
		};
	};
}

export function composeDocument(input: ComposeInput): ComposedDocument {
	return createDocumentComposer(input)(input);
}

/** One optional fixed block, or `null` when the template supplies nothing. */
function composeSection(
	html: string | null | undefined,
	className: string,
	validateReference: ReferenceValidator,
): string | null {
	if (typeof html !== 'string' || html.trim() === '') return null;

	return `<div class="${className}">\n${sanitizeHtmlFragment(html, validateReference)}\n</div>`;
}

function buildAssets(input: SharedDocumentStyles, fonts: readonly FontFile[]): DocumentAsset[] {
	const assets: DocumentAsset[] = [
		{ name: GLOBAL_STYLESHEET, contentType: 'text/css', text: input.badges ? `${PRINT_DEFAULTS}\n${BADGE_STYLE}` : PRINT_DEFAULTS },
	];
	const templateCss = asStylesheet(input.templateCss);
	const themeCss = asStylesheet(input.themeCss);

	if (themeCss !== null) {
		if (stylesheetDefinesPageRule(themeCss)) {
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

function asStylesheet(value: string | null | undefined): string | null {
	return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Classifies one reference: local, embedded, remote or missing. */
function resolveReference(raw: string, names: ReadonlySet<string>, where: string): void {
	const reference = raw.trim();

	if (reference === '' || reference.startsWith('#')) return;

	if (/^data:/i.test(reference)) {
		assertEmbeddedImage(reference);

		return;
	}

	if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith('//')) throw remoteResource(where);

	const name = reference.replace(/^\.\//, '').replace(/^\/+/, '');

	if (!names.has(name)) throw assetMissing(name, where);
}

/** A `data:` image is bytes on the server, so its payload is validated before sending. */
function assertEmbeddedImage(uri: string): void {
	const comma = uri.indexOf(',');

	if (comma < 0) throw assetInvalid('the data: URI has no payload.');

	const meta = uri.slice('data:'.length, comma);
	const payload = uri.slice(comma + 1).replace(/\s+/g, '');
	const [rawType, ...parameters] = meta.split(';');
	const mediaType = (rawType ?? '').trim().toLowerCase();
	const encoded = parameters.some((parameter) => parameter.trim().toLowerCase() === 'base64');

	if (!encoded) throw assetInvalid('a data: image must be base64 encoded.');

	if (!ALLOWED_IMAGE_TYPES.has(mediaType)) {
		throw assetInvalid(`the type "${mediaType === '' ? 'unknown' : mediaType}" is not allowed.`);
	}

	if (payload === '' || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) {
		throw assetInvalid('its base64 payload is empty or malformed.');
	}

	let decoded: string;

	try {
		decoded = atob(payload);
	} catch {
		throw assetInvalid('its base64 payload cannot be decoded.');
	}

	if (decoded === '') throw assetInvalid('its base64 payload is empty.');
}
