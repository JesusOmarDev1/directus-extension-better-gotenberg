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

/**
 * The characters a directory or file name may use.
 *
 * The same rule the converter applies to a part name: a font becomes
 * `fonts/<family>/<file>` inside the document, so a name that could not be addressed
 * there is not a name this bundle can deliver.
 */
const ADDRESSABLE_NAME = /^[A-Za-z0-9._-]+$/;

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
};

/** One delivered file: a multipart part and one `@font-face` rule. */
export type FontFile = {
	/** The part name and the `url()` the stylesheet uses, for example `fonts/inter/inter-variable.ttf`. */
	name: string;
	/** The family directory it came from: `open-sans`. */
	family: string;
	/** The family name the stylesheet declares: `Open Sans`. */
	familyName: string;
	/** The file name inside the family directory. */
	file: string;
	contentType: FontContentType;
	/** `100`…`900`, or `100 900` for a variable file. */
	weight: string;
	style: 'normal' | 'italic';
	bytes: Uint8Array;
};

export type LoadFontsOptions = {
	/** The directory on disk to scan; `fonts` by default. It never appears in the document. */
	root?: string;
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

	for (const family of sortedFamilies(await listOrEmpty(fs, root))) {
		const directory = `${root}/${family}`;

		for (const entry of await listOrEmpty(fs, directory)) {
			if (entry.directory || !isDeliverable(entry.name)) continue;

			const extension = extensionOf(entry.name);
			const contentType = CONTENT_TYPES[extension];

			if (contentType === undefined) continue;

			let bytes: Uint8Array;

			try {
				bytes = await fs.read(`${directory}/${entry.name}`);
			} catch {
				// A file that cannot be read is left out: a font never fails a document.
				continue;
			}

			fonts.push(describe(entry.name, family, contentType, bytes));
		}
	}

	return fonts.sort((left, right) => compare(`${left.family}/${left.file}`, `${right.family}/${right.file}`));
}

/**
 * The stylesheet sent beside the document: one `:root` block naming every delivered
 * family, then one `@font-face` per file.
 *
 * The variables are the contract an operator sets in theme CSS: `--font-<directory>` maps
 * to the family name, so `--font-open-sans` is `"Open Sans"`. They are emitted only for a
 * family that is actually delivered, because a stylesheet that declares a family it does
 * not carry would be a lie the browser cannot recover from.
 *
 * Rules are ordered by family and then by file, so the same tree always composes the same
 * bytes.
 */
export function fontsStylesheet(fonts: readonly FontFile[]): string {
	if (fonts.length === 0) return '';

	const ordered = [...fonts].sort((left, right) => compare(`${left.family}/${left.file}`, `${right.family}/${right.file}`));
	const families = new Map<string, string>();

	for (const font of ordered) families.set(font.family, font.familyName);

	const root = [...families.entries()]
		.sort(([left], [right]) => compare(left, right))
		.map(([family, familyName]) => `  --font-${family}: "${cssString(familyName)}";`);

	const rules = ordered.map((font) => {
		const declarations = [
			`  font-family: "${cssString(font.familyName)}";`,
			`  src: url("${font.name}") format("${FORMATS[font.contentType]}");`,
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
		name: `fonts/${family}/${file}`,
		family,
		familyName: familyNameOf(family),
		file,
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
	return !name.startsWith('.') && ADDRESSABLE_NAME.test(name);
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
