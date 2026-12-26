import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * `dist/THIRD-PARTY-NOTICES.md`: the licence of every package whose code the build put in
 * `dist/`, read from the bundled modules themselves. A package with no licence text fails
 * the build.
 */

/**
 * Code that another package ships already inlined, so it is not installed here: its licence
 * file is checked in beside this module, as published, under `<name>@<version>.txt`.
 * A new version fails the build until its text is added.
 */
const INLINED: Record<string, string> = {
	'ajv@8.18.0': 'MIT',
	'ajv-formats@3.0.1': 'MIT',
	'content-type@1.0.5': 'MIT',
	'core-js@3.50.0': 'MIT',
	'fast-deep-equal@3.1.3': 'MIT',
	'fast-uri@3.1.9': 'BSD-3-Clause',
	'json-schema-traverse@1.0.0': 'MIT',
};

const LICENSE_FILE = /^(licen[sc]e|notice|copying)([.-]|$)/i;

/** The bundler's comment above code that a package inlined from its own dependencies. */
const INLINED_REGION = /\/\/#region [^\n]*\/node_modules\/\.pnpm\/[^\n]*\/node_modules\/((?:@[^/\n]+\/)?[^/\n]+)\//g;

const require = createRequire(import.meta.url);

type Bundle = Record<string, { type: string; moduleIds?: string[] }>;

export function noticesPlugin() {
	// The app and API builds share this plugin: each write holds what both have bundled so far.
	const entries = new Map<string, string>();

	const add = (name: string, version: string, license: string, texts: string[]) => {
		entries.set(`${name}@${version}`, `## ${name}@${version}\n\nLicence: ${license}\n\n${texts.map((text) => text.trim()).join('\n\n')}`);
	};

	const addInlined = (name: string, version: string) => {
		const key = `${name}@${version}`;
		const license = INLINED[key];

		if (license === undefined) {
			throw new Error(`No licence text for ${key}, which a bundled package inlines: add it to src/licenses/.`);
		}

		add(name, version, license, [readFileSync(new URL(`${key}.txt`, import.meta.url), 'utf8')]);
	};

	const addPackage = (directory: string) => {
		const { name, version, license } = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
		const texts = readdirSync(directory)
			.filter((file) => LICENSE_FILE.test(file))
			.sort()
			.map((file) => readFileSync(path.join(directory, file), 'utf8'));

		if (texts.length === 0) throw new Error(`No licence text for ${name}@${version} in ${directory}: handle it in src/licenses/.`);

		// PDFium's wasm is third party code of its own; its notices link to the text above them.
		const more = path.join(directory, 'THIRD_PARTY_NOTICES.md');

		if (name === '@hyzyla/pdfium') texts.push(readFileSync(more, 'utf8').replace('[LICENSE.md](LICENSE.md)', 'the text above'));

		add(name, version, license, texts);
	};

	const visit = (id: string) => {
		const file = id.replace(/^\0/, '').replace(/\?.*$/, '').replaceAll('\\', '/');

		// PDF.js's worker travels as a string in a generated module, core-js inside it.
		if (file.endsWith('/src/interface/pdf-worker-source.js')) {
			const directory = path.dirname(require.resolve('pdfjs-dist/package.json'));
			const worker = readFileSync(path.join(directory, 'legacy/build/pdf.worker.mjs'), 'utf8');

			addPackage(directory);
			for (const [, version] of worker.matchAll(/core-js\/blob\/v([\d.]+)\/LICENSE/g)) addInlined('core-js', version!);

			return;
		}

		const found = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file);

		if (!found) return;

		const directory = found[1]!;

		addPackage(directory);

		// css-tree's prebuilt file, which the API build uses, holds these two of its dependencies.
		if (file.includes('/node_modules/css-tree/dist/')) {
			for (const name of ['mdn-data', 'source-map-js']) addPackage(path.join(directory, '..', name));
		}

		if (!existsSync(file)) return;

		for (const match of readFileSync(file, 'utf8').matchAll(INLINED_REGION)) {
			const name = match[1]!;
			const version = new RegExp(`/\\.pnpm/${name.replace('/', '\\+')}@([^_(/]+)`).exec(match[0])?.[1] ?? 'unknown';

			addInlined(name, version);
		}
	};

	return {
		name: 'pdf-studio-notices',
		writeBundle(options: { dir?: string; file?: string }, bundle: Bundle) {
			for (const chunk of Object.values(bundle)) for (const id of chunk.moduleIds ?? []) visit(id);

			const directory = options.dir ?? path.dirname(options.file!);
			const sections = [...entries].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, section]) => section);

			writeFileSync(
				path.join(directory, 'THIRD-PARTY-NOTICES.md'),
				`# Third-party notices\n\nCode of these packages is included in this extension's build.\n\n${sections.join('\n\n')}\n`,
			);
		},
	};
}
