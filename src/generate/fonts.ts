import { fontConflict } from './diagnostics.ts';
import { isPartName } from '../shared/validation.ts';

/**
 * Font delivery (S13).
 *
 * The operator drops font files under `fonts/<family>/`. One document request scans that
 * directory once, turns every file into a multipart part the converter can address and
 * into one `@font-face` rule, so a template or a theme can name the family without the
 * document ever carrying a URL the engine would fetch.
 *
 * Nothing here touches the filesystem at module load: the scan goes through `FsPort`,
 * which the pipeline supplies per request, so this module stays pure and a test can
 * inject a tree.
 */

/** The directory name the operator fills; only the pipeline knows where it lives on disk. */
export const FONTS_DIRECTORY = 'fonts';

/** The stylesheet composed from the delivered files, linked after every other one. */
export const FONTS_STYLESHEET = 'fonts.css';

/** The content type per accepted extension; anything else in `fonts/` is not a font file. */
const CONTENT_TYPES: Record<string, FontContentType> = {
	ttf: 'font/ttf',
	otf: 'font/otf',
	woff: 'font/woff',
	woff2: 'font/woff2',
};

/** The `format()` hint Chromium reads for each content type. */
const FORMATS: Record<FontContentType, string> = {
	'font/ttf': 'truetype',
	'font/otf': 'opentype',
	'font/woff': 'woff',
	'font/woff2': 'woff2',
};

/** The weight each keyword names; the Fontsource naming the operator's files follow. */
const WEIGHTS: Record<string, string> = {
	thin: '100',
	extralight: '200',
	light: '300',
	regular: '400',
	medium: '500',
	semibold: '600',
	bold: '700',
	extrabold: '800',
	black: '900',
};

/** A variable file covers the whole range of a family in one file. */
const VARIABLE_WEIGHT = '100 900';

/** The weight a file that names none is declared with: the regular one. */
const DEFAULT_WEIGHT = '400';

/** The four font formats the converter can embed. */
export type FontContentType = 'font/ttf' | 'font/otf' | 'font/woff' | 'font/woff2';

/** One directory entry, as a directory listing reports it. */
export type FsEntry = {
	name: string;
	directory: boolean;
};

/**
 * The only filesystem access font delivery needs.
 *
 * A path the tree does not hold rejects, which is how "there is no `fonts/` directory
 * on this host" reaches the loader. Production answers it with `node:fs` (see
 * `./fonts-node.ts`); a test answers it with an in-memory tree.
 */
export type FsPort = {
	list(path: string): Promise<readonly FsEntry[]>;
	read(path: string): Promise<Uint8Array>;
	/** Lets an unchanged file keep its cached bytes; without it every scan reads again. */
	stat?(path: string): Promise<{ mtimeMs: number; size: number }>;
};

/** The bytes already read, per filesystem port, so one process reads a font once (S19). */
const cache = new WeakMap<FsPort, Map<string, { stamp: string; bytes: Uint8Array }>>();

/**
 * One delivered file: a multipart part and one `@font-face` rule.
 *
 * `name` is the file name alone, and it is both the multipart part name and the `url()`
 * the stylesheet uses. The converter writes a received part under its basename, so a
 * nested name (`fonts/inter/inter-variable.ttf`) would put the file somewhere the
 * stylesheet cannot reach: the request would answer 200 and silently embed a fallback
 * font. Two families shipping the same file name are therefore refused, never shadowed.
 */
export type FontFile = {
	/** The part name and the `url()` the stylesheet uses: the file name alone. */
	name: string;
	/** The family directory it came from: `open-sans`. */
	family: string;
	/** The family name the stylesheet declares: `Open Sans`. */
	familyName: string;
	contentType: FontContentType;
	/** `100`…`900`, or `100 900` for a variable file. */
	weight: string;
	style: 'normal' | 'italic';
	bytes: Uint8Array;
};

export type LoadFontsOptions = {
	/** The directory on disk to scan; `fonts` by default. It never appears in the document. */
	root?: string;
	/** The requester's locale for the conflict diagnostic; absent means `en-US` (S11). */
	locale?: string | null;
};

/**
 * Reads the whole font tree, one level of family directories deep.
 *
 * A missing or unreadable directory is not an error: an operator who ships no fonts gets
 * a document without a font part, never a failed generation. Files that are not one of
 * the four font extensions (this directory's README, a dotfile, an archive) are skipped
 * for the same reason, and so is a name the document could not address.
 */
export async function loadFonts(fs: FsPort, options: LoadFontsOptions = {}): Promise<FontFile[]> {
	const root = options.root ?? FONTS_DIRECTORY;
	const fonts: FontFile[] = [];
	const taken = new Map<string, string>();

	for (const family of sortedFamilies(await listOrEmpty(fs, root))) {
		const directory = `${root}/${family}`;

		for (const entry of await listOrEmpty(fs, directory)) {
			if (entry.directory || !isDeliverable(entry.name)) continue;

			const extension = extensionOf(entry.name);
			const contentType = CONTENT_TYPES[extension];

			if (contentType === undefined) continue;

			let bytes: Uint8Array;

			try {
				bytes = await readCached(fs, `${directory}/${entry.name}`);
			} catch {
				// A file that cannot be read is left out: a font never fails a document.
				continue;
			}

			// The document addresses a font by its file name alone, so the name has to be
			// unique across every family: a shadowed file would silently render as another
			// family's glyphs, which is worse than a refused run.
			const previous = taken.get(entry.name);

			if (previous !== undefined) {
				throw fontConflict(entry.name, previous, `${FONTS_DIRECTORY}/${family}/${entry.name}`, options.locale);
			}

			taken.set(entry.name, `${FONTS_DIRECTORY}/${family}/${entry.name}`);
			fonts.push(describe(entry.name, family, contentType, bytes));
		}
	}

	return fonts.sort((left, right) => compare(`${left.family}/${left.name}`, `${right.family}/${right.name}`));
}

async function readCached(fs: FsPort, path: string): Promise<Uint8Array> {
	if (fs.stat === undefined) return fs.read(path);

	const { mtimeMs, size } = await fs.stat(path);
	const stamp = `${mtimeMs}:${size}`;
	const files = cache.get(fs) ?? new Map<string, { stamp: string; bytes: Uint8Array }>();

	cache.set(fs, files);

	const known = files.get(path);

	if (known?.stamp === stamp) return known.bytes;

	const bytes = await fs.read(path);

	files.set(path, { stamp, bytes });

	return bytes;
}

/**
 * The fonts of the families these stylesheets and documents name: by family name, by
 * `--font-<directory>` or by file name. A match anywhere counts, so it only ever errs
 * towards sending a family; CSS escapes, comments, case and spacing are flattened first.
 */
export function referencedFonts(fonts: readonly FontFile[], texts: readonly (string | null | undefined)[]): FontFile[] {
	if (fonts.length === 0) return [];

	const text = flatten(
		stripComments(texts.join('\n'))
			.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_, hex: string | undefined, char: string) =>
				hex === undefined ? char : String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff))),
	);
	const named = new Set(
		fonts
			.filter((font) => [font.familyName, `--font-${font.family}`, font.name].some((name) => text.includes(flatten(name))))
			.map((font) => font.family),
	);

	return fonts.filter((font) => named.has(font.family));
}

/** Each closed CSS comment becomes a space. One forward scan: record values reach this text. */
function stripComments(text: string): string {
	let out = '';
	let from = 0;

	for (;;) {
		const open = text.indexOf('/*', from);
		const close = open === -1 ? -1 : text.indexOf('*/', open + 2);

		if (close === -1) return out + text.slice(from);

		out += `${text.slice(from, open)} `;
		from = close + 2;
	}
}

function flatten(value: string): string {
	return value.replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The stylesheet sent beside the document: one `:root` block naming every delivered
 * family, then one `@font-face` per file, each addressed by its bare file name.
 *
 * The variables are the contract an operator sets in theme CSS: `--font-<directory>` maps
 * to the family name, so `--font-open-sans` is `"Open Sans"`. They are emitted only for a
 * family that is actually delivered, because a stylesheet that declares a family it does
 * not carry would be a lie the browser cannot recover from.
 *
 * Rules are ordered by family and then by file name, so the same tree always composes the
 * same bytes.
 */
export function fontsStylesheet(fonts: readonly FontFile[]): string {
	if (fonts.length === 0) return '';

	const ordered = [...fonts].sort((left, right) => compare(`${left.family}/${left.name}`, `${right.family}/${right.name}`));
	const families = new Map<string, string>();

	for (const font of ordered) families.set(font.family, font.familyName);

	const root = [...families.entries()]
		.sort(([left], [right]) => compare(left, right))
		.map(([family, familyName]) => `  --font-${family}: "${cssString(familyName)}";`);

	const rules = ordered.map((font) => {
		const declarations = [
			`  font-family: "${cssString(font.familyName)}";`,
			`  src: url("${cssString(font.name)}") format("${FORMATS[font.contentType]}");`,
			`  font-weight: ${font.weight};`,
		];

		if (font.weight === VARIABLE_WEIGHT) declarations.push('  font-stretch: normal;');

		declarations.push(`  font-style: ${font.style};`);

		return ['@font-face {', ...declarations, '}'].join('\n');
	});

	return [[':root {', ...root, '}'].join('\n'), ...rules].join('\n\n');
}

/**
 * The family name of one directory, following the Fontsource convention: dashes become
 * spaces and every word starts with a capital, so `open-sans` is `Open Sans`.
 */
export function familyNameOf(family: string): string {
	return family
		.split('-')
		.filter((word) => word !== '')
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(' ');
}

/** One file described for the stylesheet and for the multipart part. */
function describe(file: string, family: string, contentType: FontContentType, bytes: Uint8Array): FontFile {
	const stem = file.slice(0, file.length - extensionOf(file).length - 1).toLowerCase();
	const tokens = stem.split('-');
	const variable = tokens.includes('variable');

	return {
		name: file,
		family,
		familyName: familyNameOf(family),
		contentType,
		weight: variable ? VARIABLE_WEIGHT : weightOf(tokens),
		style: tokens.includes('italic') ? 'italic' : 'normal',
		bytes,
	};
}

/** The weight the last weight keyword in the name stands for, or the regular one. */
function weightOf(tokens: readonly string[]): string {
	for (let index = tokens.length - 1; index >= 0; index -= 1) {
		const weight = WEIGHTS[tokens[index] ?? ''];

		if (weight !== undefined) return weight;
	}

	return DEFAULT_WEIGHT;
}

function sortedFamilies(entries: readonly FsEntry[]): string[] {
	return entries
		.filter((entry) => entry.directory && isDeliverable(entry.name))
		.map((entry) => entry.name)
		.sort(compare);
}

/** A name this bundle can address inside the document: no dotfile, no path characters. */
function isDeliverable(name: string): boolean {
	return !name.startsWith('.') && isPartName(name);
}

/** The lowercase extension without its dot; `''` when the name carries none. */
function extensionOf(file: string): string {
	const dot = file.lastIndexOf('.');

	return dot <= 0 || dot === file.length - 1 ? '' : file.slice(dot + 1).toLowerCase();
}

/** One directory listing, or nothing when the directory is absent or unreadable. */
async function listOrEmpty(fs: FsPort, path: string): Promise<readonly FsEntry[]> {
	try {
		return await fs.list(path);
	} catch {
		return [];
	}
}

/** A CSS string body: the names come from directory names, so only the quotes need care. */
function cssString(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Plain code-unit ordering: locale independent, so the output never depends on the host. */
function compare(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}
