import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FONTS_STYLESHEET, fontsStylesheet, loadFonts } from '../../src/generate/fonts.ts';
import { fakeFontFs, fakeFontTree } from './support.js';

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
		['fonts/inter/inter-variable.ttf', 'fonts/roboto/roboto-black.ttf', 'fonts/roboto/roboto-bold.ttf'],
	);
	assert.deepEqual(fs.calls.list, ['fonts', 'fonts/inter', 'fonts/roboto']);
	assert.equal(fonts[0].family, 'inter');
	assert.equal(fonts[0].familyName, 'Inter');
	assert.equal(fonts[0].file, 'inter-variable.ttf');
	assert.equal(new TextDecoder().decode(fonts[0].bytes), 'bytes:inter/inter-variable.ttf', 'the file bytes are carried');
});

test('S13: only the four font extensions are accepted, one content type each', async () => {
	const fonts = await loadFonts(fakeFontTree(EXTENSIONS));

	assert.deepEqual(
		fonts.map((font) => [font.name, font.contentType]),
		[
			['fonts/inter/inter-variable.ttf', 'font/ttf'],
			['fonts/lato/lato-regular.otf', 'font/otf'],
			['fonts/open-sans/open-sans-regular.woff', 'font/woff'],
			['fonts/roboto/roboto-regular.woff2', 'font/woff2'],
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
		['fonts/inter/inter-variable.ttf'],
	);
	assert.deepEqual(fs.calls.read, ['fonts/inter/inter-variable.ttf'], 'nothing else is read');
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

test('S13: the part name is fonts/<family>/<file> whatever the directory on disk is', async () => {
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
		['fonts/inter/inter-variable.ttf'],
	);
	assert.deepEqual(fs.calls.list[0], '/srv/pdf-studio/fonts', 'the operator directory is read from disk');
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
		ruleFor(css, 'fonts/inter/inter-variable.ttf'),
		[
			'@font-face {',
			'  font-family: "Inter";',
			'  src: url("fonts/inter/inter-variable.ttf") format("truetype");',
			'  font-weight: 100 900;',
			'  font-stretch: normal;',
			'  font-style: normal;',
			'}',
		].join('\n'),
	);

	assert.match(ruleFor(css, 'fonts/lato/lato-regular.otf'), /format\("opentype"\)/);
	assert.match(ruleFor(css, 'fonts/open-sans/open-sans-regular.woff'), /format\("woff"\)/);
	assert.match(ruleFor(css, 'fonts/roboto/roboto-regular.woff2'), /format\("woff2"\)/);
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
		'fonts/lato/lato-thin.ttf': ['100', 'normal'],
		'fonts/lato/lato-extralight.ttf': ['200', 'normal'],
		'fonts/lato/lato-light.ttf': ['300', 'normal'],
		'fonts/lato/lato-regular.ttf': ['400', 'normal'],
		'fonts/lato/lato-medium.ttf': ['500', 'normal'],
		'fonts/lato/lato-semibold.ttf': ['600', 'normal'],
		'fonts/lato/lato-bold.ttf': ['700', 'normal'],
		'fonts/lato/lato-extrabold.ttf': ['800', 'normal'],
		'fonts/lato/lato-black.ttf': ['900', 'normal'],
		'fonts/inter/inter-bold-italic.ttf': ['700', 'italic'],
		'fonts/inter/inter-italic.ttf': ['400', 'italic'],
		'fonts/poppins/Poppins-Regular.ttf': ['400', 'normal'],
		// A filename the weight pattern does not name keeps the regular weight instead of guessing.
		'fonts/lato/lato-condensed.ttf': ['400', 'normal'],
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

	assert.match(ruleFor(css, 'fonts/inter/inter-variable.ttf'), /font-weight: 100 900;/);
	assert.match(ruleFor(css, 'fonts/inter/inter-variable.ttf'), /font-stretch: normal;/);
	assert.doesNotMatch(ruleFor(css, 'fonts/inter/inter-bold.ttf'), /font-stretch/, 'a static file carries no stretch');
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

	const order = [...fontsStylesheet(fonts).matchAll(/url\("fonts\/([^"]+)"\)/g)].map((match) => match[1]);

	assert.deepEqual(order, ['inter/inter-bold.ttf', 'inter/inter-regular.ttf', 'lato/lato-regular.ttf', 'roboto/roboto-bold.ttf', 'roboto/roboto-regular.ttf']);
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
