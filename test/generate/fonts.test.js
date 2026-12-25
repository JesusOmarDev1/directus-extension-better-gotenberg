import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FONTS_STYLESHEET, fontsStylesheet, loadFonts } from '../../src/generate/fonts.ts';
import { fakeFontFs, fakeFontTree, inLocale } from './support.js';

/** One tree per extension, so the content type and the `format()` mapping are both covered. */
const EXTENSIONS = {
	'inter': ['inter-variable.ttf'],
	'lato': ['lato-regular.otf'],
	'open-sans': ['open-sans-regular.woff'],
	'roboto': ['roboto-regular.woff2'],
};

function ruleFor(css, file) {
	const start = css.indexOf(`url("${file}")`);

	if (start < 0) return '';

	const open = css.lastIndexOf('@font-face', start);

	return css.slice(open, css.indexOf('}', start) + 1);
}

test('S13: the font tree is scanned into addressable parts, families and files sorted', async () => {
	const fs = fakeFontTree({
		roboto: ['roboto-bold.ttf', 'roboto-black.ttf'],
		inter: ['inter-variable.ttf'],
	});

	const fonts = await loadFonts(fs);

	assert.deepEqual(
		fonts.map((font) => font.name),
		['inter-variable.ttf', 'roboto-black.ttf', 'roboto-bold.ttf'],
		'a font is addressed by its bare file name (L16)',
	);
	assert.deepEqual(fs.calls.list, ['fonts', 'fonts/inter', 'fonts/roboto']);
	assert.equal(fonts[0].family, 'inter');
	assert.equal(fonts[0].familyName, 'Inter');
	assert.equal(new TextDecoder().decode(fonts[0].bytes), 'bytes:inter/inter-variable.ttf', 'the file bytes are carried');
});

test('S13: only the four font extensions are accepted, one content type each', async () => {
	const fonts = await loadFonts(fakeFontTree(EXTENSIONS));

	assert.deepEqual(
		fonts.map((font) => [font.name, font.contentType]),
		[
			['inter-variable.ttf', 'font/ttf'],
			['lato-regular.otf', 'font/otf'],
			['open-sans-regular.woff', 'font/woff'],
			['roboto-regular.woff2', 'font/woff2'],
		],
	);
});

test('S13: the README, dotfiles, other extensions and nested directories ship nothing', async () => {
	const fs = fakeFontTree(
		{
			inter: ['inter-variable.ttf', 'notes.txt', '.hidden.ttf', { name: 'nested', directory: true }],
			'.trash': ['old.ttf'],
			'bad/name': ['x.ttf'],
		},
		{ rootEntries: [{ name: 'README.md', directory: false }, { name: '.gitkeep', directory: false }, { name: 'keep.txt', directory: false }] },
	);

	const fonts = await loadFonts(fs);

	assert.deepEqual(
		fonts.map((font) => font.name),
		['inter-variable.ttf'],
	);
	assert.deepEqual(fs.calls.read, ['fonts/inter/inter-variable.ttf'], 'the disk path is still fonts/<family>/<file>');
});

test('S13: a missing or empty fonts/ directory is zero fonts and no failure', async () => {
	const missing = fakeFontTree({}, { missingRoot: true });
	const empty = fakeFontTree({}, { rootEntries: [{ name: 'README.md', directory: false }] });
	const halfBroken = fakeFontFs(
		{ fonts: [{ name: 'inter', directory: true }] },
		{},
	);

	assert.deepEqual(await loadFonts(missing), []);
	assert.deepEqual(await loadFonts(empty), []);
	assert.deepEqual(await loadFonts(halfBroken), [], 'a family directory that cannot be read is skipped');

	// Reading the tree is the port's job, so an unreadable file is left out instead of
	// failing the whole document.
	const unreadable = fakeFontFs({ fonts: [{ name: 'inter', directory: true }], 'fonts/inter': [{ name: 'inter.ttf', directory: false }] });

	assert.deepEqual(await loadFonts(unreadable), []);
});

test('S13: the part name is the bare file name whatever the directory on disk is', async () => {
	const fs = fakeFontFs(
		{
			'/srv/pdf-studio/fonts': [{ name: 'inter', directory: true }],
			'/srv/pdf-studio/fonts/inter': [{ name: 'inter-variable.ttf', directory: false }],
		},
		{ '/srv/pdf-studio/fonts/inter/inter-variable.ttf': new TextEncoder().encode('bytes') },
	);

	const fonts = await loadFonts(fs, { root: '/srv/pdf-studio/fonts' });

	assert.deepEqual(
		fonts.map((font) => font.name),
		['inter-variable.ttf'],
	);
	assert.deepEqual(fs.calls.list[0], '/srv/pdf-studio/fonts', 'the operator directory is read from disk');
});

test('L16: no url() in fonts.css carries a path, because the converter writes parts by basename', async () => {
	const fonts = await loadFonts(fakeFontTree(EXTENSIONS));
	const css = fontsStylesheet(fonts);
	const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]);

	assert.deepEqual(
		urls,
		['inter-variable.ttf', 'lato-regular.otf', 'open-sans-regular.woff', 'roboto-regular.woff2'],
	);
	assert.ok(
		urls.every((url) => !url.includes('/')),
		'a delivered font is addressed by its bare file name only',
	);
});

test('L16: two families shipping the same file name are refused instead of shadowing each other', async () => {
	const fs = fakeFontTree({ lato: ['regular.ttf'], poppins: ['regular.ttf'] });

	await assert.rejects(() => loadFonts(fs), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_FONT_CONFLICT');
		assert.match(error.message, /"regular\.ttf"/);
		assert.match(error.message, /fonts\/lato\/regular\.ttf/);
		assert.match(error.message, /fonts\/poppins\/regular\.ttf/);
		assert.match(error.message, /rename one of them/);
		return true;
	});

	// Different families with different names stay fine, and so does the same name in one
	// family (impossible on disk, but the check is per name, not per directory).
	assert.equal((await loadFonts(fakeFontTree({ lato: ['lato-regular.ttf'], poppins: ['poppins-regular.ttf'] }))).length, 2);
});

test('S13: fonts.css opens with one :root variable per delivered family, families sorted', async () => {
	const fonts = await loadFonts(
		fakeFontTree({
			inter: ['inter-variable.ttf'],
			'open-sans': ['open-sans-variable.ttf'],
			'geist-mono': ['geist-mono-variable.ttf'],
		}),
	);

	const css = fontsStylesheet(fonts);

	assert.ok(css.startsWith(':root {\n'), 'the variable block comes first');
	assert.deepEqual(css.slice(0, css.indexOf('\n}') + 2).split('\n'), [
		':root {',
		'  --font-geist-mono: "Geist Mono";',
		'  --font-inter: "Inter";',
		'  --font-open-sans: "Open Sans";',
		'}',
	]);
	assert.ok(
		css.indexOf(':root {') < css.indexOf('@font-face'),
		'the variables precede every @font-face rule',
	);
	assert.equal(css.split(':root {').length, 2, 'the variable block is emitted once');
	assert.equal(css.split('--font-inter:').length, 2, 'one declaration per family');
	assert.equal(FONTS_STYLESHEET, 'fonts.css');
});

test('S13: one @font-face per file, with the family name and the resolved url and format', async () => {
	const fonts = await loadFonts(fakeFontTree(EXTENSIONS));
	const css = fontsStylesheet(fonts);

	assert.equal(css.split('@font-face').length - 1, 4, 'one rule per file');
	assert.equal(
		ruleFor(css, 'inter-variable.ttf'),
		[
			'@font-face {',
			'  font-family: "Inter";',
			'  src: url("inter-variable.ttf") format("truetype");',
			'  font-weight: 100 900;',
			'  font-stretch: normal;',
			'  font-style: normal;',
			'}',
		].join('\n'),
	);

	assert.match(ruleFor(css, 'lato-regular.otf'), /format\("opentype"\)/);
	assert.match(ruleFor(css, 'open-sans-regular.woff'), /format\("woff"\)/);
	assert.match(ruleFor(css, 'roboto-regular.woff2'), /format\("woff2"\)/);
});

test('S13: the weight and the style are inferred from the filename', async () => {
	const fonts = await loadFonts(
		fakeFontTree({
			lato: [
				'lato-thin.ttf',
				'lato-extralight.ttf',
				'lato-light.ttf',
				'lato-regular.ttf',
				'lato-medium.ttf',
				'lato-semibold.ttf',
				'lato-bold.ttf',
				'lato-extrabold.ttf',
				'lato-black.ttf',
				'lato-condensed.ttf',
			],
			inter: ['inter-bold-italic.ttf', 'inter-italic.ttf'],
			poppins: ['Poppins-Regular.ttf'],
		}),
	);

	const css = fontsStylesheet(fonts);

	const expected = {
		'lato-thin.ttf': ['100', 'normal'],
		'lato-extralight.ttf': ['200', 'normal'],
		'lato-light.ttf': ['300', 'normal'],
		'lato-regular.ttf': ['400', 'normal'],
		'lato-medium.ttf': ['500', 'normal'],
		'lato-semibold.ttf': ['600', 'normal'],
		'lato-bold.ttf': ['700', 'normal'],
		'lato-extrabold.ttf': ['800', 'normal'],
		'lato-black.ttf': ['900', 'normal'],
		'inter-bold-italic.ttf': ['700', 'italic'],
		'inter-italic.ttf': ['400', 'italic'],
		'Poppins-Regular.ttf': ['400', 'normal'],
		// A filename the weight pattern does not name keeps the regular weight instead of guessing.
		'lato-condensed.ttf': ['400', 'normal'],
	};

	for (const [file, [weight, style]] of Object.entries(expected)) {
		const rule = ruleFor(css, file);

		assert.match(rule, new RegExp(`font-weight: ${weight};`), `${file} weight`);
		assert.match(rule, new RegExp(`font-style: ${style};`), `${file} style`);
	}
});

test('S13: a variable file is declared as the whole weight range and keeps a normal stretch', async () => {
	const fonts = await loadFonts(fakeFontTree({ inter: ['inter-variable.ttf', 'inter-bold.ttf'] }));
	const css = fontsStylesheet(fonts);

	assert.match(ruleFor(css, 'inter-variable.ttf'), /font-weight: 100 900;/);
	assert.match(ruleFor(css, 'inter-variable.ttf'), /font-stretch: normal;/);
	assert.doesNotMatch(ruleFor(css, 'inter-bold.ttf'), /font-stretch/, 'a static file carries no stretch');
});

test('S13: the rule order is families sorted, files sorted, whatever order the tree answers in', async () => {
	const tree = fakeFontTree({
		roboto: ['roboto-bold.ttf', 'roboto-regular.ttf'],
		lato: ['lato-regular.ttf'],
		inter: ['inter-bold.ttf', 'inter-regular.ttf'],
	});
	const fonts = await loadFonts(tree);

	const sorted = [...fonts].reverse();

	assert.equal(fontsStylesheet(sorted), fontsStylesheet(fonts));

	const order = [...fontsStylesheet(fonts).matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]);

	assert.deepEqual(order, ['inter-bold.ttf', 'inter-regular.ttf', 'lato-regular.ttf', 'roboto-bold.ttf', 'roboto-regular.ttf']);
});

test('S13: the family name follows the Fontsource convention: dashes become spaces, each word capitalized', async () => {
	const fonts = await loadFonts(
		fakeFontTree({
			'open-sans': ['open-sans-regular.ttf'],
			'geist-mono': ['geist-mono-regular.ttf'],
			'jetbrains-mono': ['jetbrains-mono-regular.ttf'],
			roboto: ['roboto-regular.ttf'],
		}),
	);

	assert.deepEqual(
		fonts.map((font) => font.familyName),
		['Geist Mono', 'Jetbrains Mono', 'Open Sans', 'Roboto'],
	);
});

test('S13: an empty font set produces no stylesheet at all', () => {
	assert.equal(fontsStylesheet([]), '');
});

test('S13: the tree is read on every call, so a change on disk needs no restart', async () => {
	const fs = fakeFontTree({ inter: ['inter-variable.ttf'] });

	await loadFonts(fs);
	await loadFonts(fs);

	assert.equal(fs.calls.list.filter((path) => path === 'fonts').length, 2, 'the root is listed once per call');
	assert.equal(fs.calls.read.length, 2, 'nothing is cached between requests');
});

test('S14: a font conflict is reported in the requester locale, en-US by default', async () => {
	const tree = () => fakeFontTree({ lato: ['regular.ttf'], poppins: ['regular.ttf'] });
	const conflict = async (options) => {
		try {
			await loadFonts(tree(), options);
		} catch (error) {
			return error;
		}

		assert.fail('the scan was expected to fail');
	};

	const english = await conflict();
	const explicitEnglish = inLocale(await conflict(), 'en-US');
	const spanish = inLocale(await conflict(), 'es-MX');
	const unknown = inLocale(await conflict(), 'ja-JP');

	assert.equal(english.code, 'PDF_STUDIO_FONT_CONFLICT');
	assert.equal(
		english.message,
		'Two font files are named "regular.ttf": fonts/lato/regular.ttf and fonts/poppins/regular.ttf. The document addresses a font by its file name alone, so rename one of them and run the generation again. Nothing was converted.',
	);
	assert.equal(explicitEnglish.message, english.message, 'the English wording is the literal that was replaced');
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.equal(
		spanish.message,
		'Dos archivos de fuente se llaman "regular.ttf": fonts/lato/regular.ttf y fonts/poppins/regular.ttf. El documento referencia una fuente por su nombre de archivo únicamente, así que renombra uno de ellos y vuelve a ejecutar la generación. No se convirtió nada.',
	);
	assert.doesNotMatch(spanish.message, /Two font files/, 'the Spanish message is not the English one');
	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
});

test('S13: importing the module performs no filesystem work', () => {
	const moduleUrl = new URL('../../src/generate/fonts.ts', import.meta.url).href;
	const empty = mkdtempSync(join(tmpdir(), 'pdf-studio-fonts-'));

	try {
		// A working directory with no fonts/ folder: a module-level scan would fail here.
		const result = spawnSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`const module = await import(${JSON.stringify(moduleUrl)});\nconsole.log(typeof module.loadFonts === 'function' && typeof module.fontsStylesheet === 'function' ? 'ok' : 'missing');`,
			],
			{ cwd: empty, encoding: 'utf8' },
		);

		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /ok/);
	} finally {
		rmSync(empty, { recursive: true, force: true });
	}
});
