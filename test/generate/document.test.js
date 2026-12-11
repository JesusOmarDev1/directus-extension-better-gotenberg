import test from 'node:test';
import assert from 'node:assert/strict';

import { composeDocument } from '../../src/generate/document.ts';

/** A 1x1 PNG, the smallest useful permitted image. */
const PNG_DATA_URI =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function codeOf(error) {
	return error.code;
}

test('S4: the rendered body is wrapped in the document shell the converter receives', () => {
	const document = composeDocument({ renderedHtml: '<h1>Factura</h1>', templateCss: null, themeCss: null });

	assert.match(document.html, /^<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<\/head>\n<body>\n/);
	assert.match(document.html, /<h1>Factura<\/h1>/);
	assert.match(document.html, /\n<\/body>\n<\/html>\n$/);
});

test('S4: the CSS assets the template needs are linked by name and sent', () => {
	const document = composeDocument({
		renderedHtml: '<p>x</p>',
		templateCss: ':root { --pdf-accent: #123; }',
		themeCss: 'body { margin: 0; }',
	});

	assert.deepEqual(
		document.assets.map((asset) => asset.name),
		['template.css', 'theme.css'],
	);
	assert.equal(document.assets[0].contentType, 'text/css');
	assert.equal(document.assets[0].text, ':root { --pdf-accent: #123; }');
	assert.equal(document.assets[1].text, 'body { margin: 0; }');
	assert.match(document.html, /<link rel="stylesheet" href="template.css">/);
	assert.match(document.html, /<link rel="stylesheet" href="theme.css">/);
});

test('S4: a blank template or theme CSS is not sent and not linked', () => {
	const document = composeDocument({ renderedHtml: '<p>x</p>', templateCss: '   ', themeCss: null });

	assert.deepEqual(document.assets, []);
	assert.doesNotMatch(document.html, /<link/);
});

test('S4: template content cannot run scripts', () => {
	const document = composeDocument({
		renderedHtml: '<p onclick="steal()">x</p><script>fetch("http://evil.example")</script><p>y</p>',
		templateCss: null,
		themeCss: null,
	});

	assert.doesNotMatch(document.html, /<script/i);
	assert.doesNotMatch(document.html, /onclick/i);
	assert.match(document.html, /<p>x<\/p>/);
	assert.match(document.html, /<p>y<\/p>/);
});

test('S4: a remote image is refused instead of fetched by the engine', () => {
	assert.throws(
		() => composeDocument({ renderedHtml: '<img src="https://evil.example/x.png">', templateCss: null, themeCss: null }),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_REMOTE_RESOURCE');
			assert.match(error.message, /remote/i);
			assert.doesNotMatch(error.message, /evil\.example/, 'the refused URL is not echoed');
			return true;
		},
	);
});

test('S4: a remote stylesheet, an absolute path and a relative asset are each reported', () => {
	for (const html of [
		'<link rel="stylesheet" href="http://cdn.example/a.css">',
		'<img src="logo.png">',
		'<img src="/logo.png">',
		'<iframe src="//cdn.example/a"></iframe>',
	]) {
		assert.throws(() => composeDocument({ renderedHtml: html, templateCss: null, themeCss: null }), (error) => {
			assert.ok(
				error.code === 'PDF_STUDIO_REMOTE_RESOURCE' || error.code === 'PDF_STUDIO_ASSET_MISSING',
				`${html} reported ${error.code}`,
			);
			return true;
		});
	}
});

test('S4: a remote url() in a stylesheet is refused too', () => {
	assert.throws(
		() =>
			composeDocument({
				renderedHtml: '<p>x</p>',
				templateCss: 'body { background: url("https://evil.example/bg.png"); }',
				themeCss: null,
			}),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_REMOTE_RESOURCE');
			return true;
		},
	);
});

test('S4: an asset addressed by name is accepted only when it is sent', () => {
	assert.throws(
		() => composeDocument({ renderedHtml: '<img src="logo.png">', templateCss: null, themeCss: null }),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_ASSET_MISSING');
			assert.match(error.message, /logo\.png/);
			return true;
		},
	);

	const linked = composeDocument({ renderedHtml: '<p>x</p>', templateCss: 'p{}', themeCss: null });

	assert.match(linked.html, /href="template\.css"/);
});

test('S4: a fragment-only link is not a resource and is accepted', () => {
	assert.doesNotThrow(() =>
		composeDocument({ renderedHtml: '<a href="#detalle">x</a>', templateCss: null, themeCss: null }),
	);
});

test('S4: an assigned image as validated bytes is accepted', () => {
	assert.doesNotThrow(() =>
		composeDocument({
			renderedHtml: `<img src="${PNG_DATA_URI}" srcset="${PNG_DATA_URI} 1x">`,
			templateCss: `body { background: url("${PNG_DATA_URI}"); }`,
			themeCss: null,
		}),
	);
});

test('S4: a missing, unreadable or invalid image fails the whole document', () => {
	const cases = [
		'<img src="data:image/png;base64,not base64 !!!">',
		'<img src="data:image/png;base64,">',
		'<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">',
		'<img src="data:text/html;base64,PGI+eDwvYj4=">',
		'<img src="data:image/png,notbase64encoded">',
	];

	for (const html of cases) {
		assert.throws(() => composeDocument({ renderedHtml: html, templateCss: null, themeCss: null }), (error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_ASSET_INVALID', `${html} reported ${error.code}`);
			return true;
		});
	}
});
