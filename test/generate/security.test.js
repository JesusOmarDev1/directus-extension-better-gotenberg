import test from 'node:test';
import assert from 'node:assert/strict';

import { composeDocument, pageSheetFromCss } from '../../src/generate/document.ts';
import { sanitizeHtmlFragment } from '../../src/generate/document-security.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { PNG_BYTES, emptyFonts, fakeDataPort, fakeHttp } from './support.js';

const accept = () => {};
const INVALID = 'PDF_STUDIO_TEMPLATE_INVALID';

/** Fails when `work` takes longer than `limit` milliseconds. */
function within(limit, work) {
	const start = performance.now();
	const result = work();
	const elapsed = performance.now() - start;

	assert.ok(elapsed < limit, `took ${Math.round(elapsed)} ms`);

	return result;
}

test('S7: unclosed formatting tags cannot multiply into an unbounded tree', () => {
	const attributes = Array.from({ length: 400 }, (_, index) => `<b a${index}>`).join('');
	const html = `<p>${attributes}${'<p>x'.repeat(40000)}`;

	within(5000, () => assert.throws(() => sanitizeHtmlFragment(html, accept), { code: INVALID, message: /more than 500000 nodes/ }));

	// Thousands of unclosed formatting tags pass the open-element limit first.
	const deep = `<p>${Array.from({ length: 12000 }, (_, index) => `<b a${index}>`).join('')}${'<p>x'.repeat(25000)}`;

	within(5000, () => assert.throws(() => sanitizeHtmlFragment(deep, accept), { code: INVALID }));
});

test('S7: more than 512 open elements are refused, and 500 are not', () => {
	assert.throws(() => sanitizeHtmlFragment('<div>'.repeat(600), accept), { code: INVALID, message: /more than 512 elements/ });
	within(2000, () => assert.throws(() => sanitizeHtmlFragment('<div>'.repeat(40000), accept), { code: INVALID }));
	assert.equal(sanitizeHtmlFragment('<div>'.repeat(500), accept), `${'<div>'.repeat(500)}${'</div>'.repeat(500)}`);
	assert.equal(sanitizeHtmlFragment('<div></div>'.repeat(2000), accept), '<div></div>'.repeat(2000));
});

test('S7: a report of 10,000 rows by 10 cells still passes', () => {
	const html = `<table><tbody>${`<tr>${'<td>1</td>'.repeat(10)}</tr>`.repeat(10000)}</tbody></table>`;

	assert.equal(sanitizeHtmlFragment(html, accept), html);
});

test('S8: a long comma run inside a srcset candidate is trimmed in linear time', () => {
	const seen = [];

	within(2000, () => sanitizeHtmlFragment(`<img srcset="a${','.repeat(200000)}b,">`, (reference) => seen.push(reference)));
	assert.deepEqual(seen, [`a${','.repeat(200000)}b`]);
});

test('S9: parentheses in a srcset descriptor do not nest, so every candidate is validated', () => {
	for (const attribute of ['srcset', 'imagesrcset']) {
		assert.throws(
			() => composeDocument({ renderedHtml: `<img ${attribute}="# ((), https://host/x.png 1x">` }),
			{ code: 'PDF_STUDIO_REMOTE_RESOURCE' },
		);
	}
});

test('S10: @page numbers are read in linear time with the same accepted values', () => {
	const digits = '1'.repeat(100000);

	for (const css of [`@page { margin: ${digits}; }`, `@page { size: ${digits}; }`, `@page { size: 10mm ${digits}; }`]) {
		within(2000, () => assert.deepEqual(pageSheetFromCss(css), { width: 210, height: 297, margin: 12 }));
	}

	assert.deepEqual(pageSheetFromCss('@page { size: .5mm 10.5mm; margin: 10.5mm; }'), { width: 0.5, height: 10.5, margin: 10.5 });
	assert.deepEqual(pageSheetFromCss('@page { size: 100 mm 200mm; margin: .5mm; }'), { width: 100, height: 200, margin: 0.5 });
	assert.deepEqual(pageSheetFromCss('@page { margin: 1.mm; }'), { width: 210, height: 297, margin: 12 });
});

test('S11: a charset other than UTF-8 is refused in stylesheets and attributes', () => {
	const refused = [
		{ renderedHtml: '', templateCss: '@charset "shift_jis"; a{}' },
		{ renderedHtml: '', themeCss: '@charset "iso-8859-1"; a{}' },
		{ renderedHtml: '<style>@CHARSET "shift_jis";</style>' },
		{ renderedHtml: '<link rel="stylesheet" href="template.css" charset="shift_jis">', templateCss: 'a{}' },
		{ renderedHtml: '<meta charset="utf-16">' },
		{ renderedHtml: '<meta http-equiv="Content-Type" content="text/html; charset=shift_jis">' },
	];

	for (const input of refused) {
		assert.throws(() => composeDocument(input), { code: INVALID, message: /other than UTF-8/ }, JSON.stringify(input));
	}

	for (const input of [
		{ renderedHtml: '<meta charset="UTF-8">', templateCss: '@charset "utf-8"; a{}', themeCss: "@CHARSET 'UTF-8'; a{}" },
		{ renderedHtml: '<style>@charset utf-8;</style>' },
		{ renderedHtml: '<meta http-equiv="content-type" content="text/html; charset=UTF-8"><meta name="author" content="charset=x">' },
	]) {
		assert.doesNotThrow(() => composeDocument(input));
	}
});

test('S12: an escaped url name cannot hide a remote url() from the check', () => {
	for (const templateCss of [
		String.raw`a{background:u\72l(/*);}b{background:url(https://host/x)}i{x:y*/)}`,
		String.raw`a{background:u\72l(/*)}b{background:url(https://host/x)}i{x:*/"#a")}`,
	]) {
		assert.throws(() => composeDocument({ renderedHtml: '', templateCss }), { code: INVALID }, templateCss);
	}
});

function studio({ html = '<p>x</p>', css = '', themeCss = '', record = { id: 'r1' } } = {}) {
	const data = fakeDataPort({
		collectionTemplate: { state: 'assigned', templateId: 7 },
		templatesById: { 7: { id: 7, html, theme: 3, css } },
		themesById: { 3: { id: 3, name: 'T', css: themeCss } },
		records: [record],
	});
	const reads = [];

	data.readImageById = async (id, size) => {
		reads.push([id, size.width]);

		return { state: 'ok', bytes: PNG_BYTES, type: 'image/png' };
	};

	return {
		reads,
		preview: () => previewHtml({ collection: 'c', id: record.id }, data),
		run: () => generate({ collection: 'c', ids: [record.id] }, { data, http: fakeHttp().http, fonts: emptyFonts() }),
	};
}

test('S13: author text in CSS or markup never moves what the preview inserts', async () => {
	const themeCss = '/* <body> </body> <link rel="stylesheet" href="template.css"> */';
	const css = '/* <body> */ a::after{content:"</body>"}';
	const html = '<p>x</p><!-- </body> <body> -->';
	const result = await studio({ html, css, themeCss }).preview();

	assert.ok(result.includes(`<style data-asset="theme.css">\n${themeCss}\n</style>\n<style data-asset="template.css">\n${css}\n</style>\n</head>\n<body>\n<style data-asset="preview-sheet.css">`));
	assert.ok(result.includes('<div class="pdf-studio-page">\n<p>x</p><!-- </body> <body> -->\n</div>\n</body>\n</html>\n'));
	assert.equal(result.split('<div class="pdf-studio-page">').length, 2);
});

const ID = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';
const boxes = (count) => Array.from({ length: count }, (_, index) => `{{image "${ID}" width=${index + 1}}}`).join('');

test('S14: ten sizes of one image are read and repeats do not count', async () => {
	const ten = studio({ html: boxes(10) + boxes(10) });

	await ten.run();
	assert.equal(ten.reads.length, 10);
});

test('S14: an eleventh size of one image is refused before the first read', async () => {
	const eleven = studio({ html: boxes(11) });

	for (const work of [eleven.run, eleven.preview]) {
		await assert.rejects(work(), (error) => {
			assert.equal(error.code, 'PDF_STUDIO_ASSET_INVALID');
			assert.match(error.message, /record r1 .*more than 10 different sizes/);
			assert.match(error.messageFor('es-MX'), /más de 10 tamaños distintos/);

			return true;
		});
	}

	assert.deepEqual(eleven.reads, []);
});
