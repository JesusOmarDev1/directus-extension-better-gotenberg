import test from 'node:test';
import assert from 'node:assert/strict';

import * as documentApi from '../../src/generate/document.ts';

const { composeDocument } = documentApi;
import { loadFonts } from '../../src/generate/fonts.ts';
import { fakeFontTree } from './support.js';
import { createDocumentComposer } from '../../src/generate/document.ts';

/** A 1x1 PNG, the smallest useful permitted image. */
const PNG_DATA_URI =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

function codeOf(error) {
	return error.code;
}

test('S4: the rendered body is wrapped in the document shell the converter receives', () => {
	const document = composeDocument({ renderedHtml: '<h1>Factura</h1>', templateCss: null, themeCss: null });

	assert.match(document.html, /^<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" /);
	assert.match(document.html, /<link rel="stylesheet" href="global.css">\n<\/head>\n<body>\n/);
	assert.match(document.html, /<h1>Factura<\/h1>/);
	assert.match(document.html, /\n<\/body>\n<\/html>\n$/);
});

test('S3: print defaults precede theme and template styles, which retain override order', () => {
	const document = composeDocument({
		renderedHtml: '<p>x</p>',
		templateCss: ':root { --pdf-accent: #123; }',
		themeCss: 'body { margin: 0; }',
	});

	assert.deepEqual(
		document.assets.map((asset) => asset.name),
		['global.css', 'theme.css', 'template.css'],
	);
	assert.ok(
		document.assets[0].text.startsWith('@page { size: A4 portrait; margin: 12mm; }'),
		'the print defaults open the stylesheet',
	);
	assert.equal(document.assets[1].text, 'body { margin: 0; }');
	assert.equal(document.assets[2].text, ':root { --pdf-accent: #123; }');
	assert.ok(document.html.indexOf('global.css') < document.html.indexOf('theme.css'));
	assert.ok(document.html.indexOf('theme.css') < document.html.indexOf('template.css'));
});

test('S3: blank theme and template CSS leave the baseline print stylesheet', () => {
	const document = composeDocument({ renderedHtml: '<p>x</p>', templateCss: '   ', themeCss: null });

	assert.deepEqual(document.assets.map((asset) => asset.name), ['global.css']);
	assert.match(document.html, /href="global.css"/);
});

test('S3: the composed head carries the default metas before the stylesheets', () => {
	const document = composeDocument({ renderedHtml: '<p>body</p>' });

	for (const meta of ['viewport', 'HandheldFriendly', 'MobileOptimized', 'responsive-embedded-sizing', 'format-detection']) {
		assert.match(document.html, new RegExp('<meta name="' + meta + '" '), meta + ' meta present');
	}

	assert.ok(
		document.html.indexOf('<meta name="format-detection"') < document.html.indexOf('<link rel="stylesheet"'),
		'metas precede the stylesheet links',
	);
});

test('S3: theme @page rules are rejected while template @page rules remain available', () => {
	for (const themeCss of ['@page { size: A4; margin: 0; }', '@\\70 age { size: A4; }']) {
		assert.throws(
			() => composeDocument({ renderedHtml: '<p>x</p>', themeCss }),
			(error) => {
				assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
				assert.equal(error.message, 'Theme CSS cannot define @page; set print page rules in template CSS.');
				return true;
			},
		);
	}

	const document = composeDocument({
		renderedHtml: '<p>x</p>',
		themeCss: '/* @page { ignored } */ .label::after { content: "@page { ignored }"; }',
		templateCss: '@page { size: A4 landscape; margin: 5mm; }',
	});

	assert.match(document.assets.find((asset) => asset.name === 'theme.css').text, /@page/);
	assert.match(document.assets.find((asset) => asset.name === 'template.css').text, /@page/);
});

test('S3: omitted CSS values retain the default print contract', () => {
	const document = composeDocument({ renderedHtml: '<p>x</p>' });

	assert.deepEqual(document.assets.map((asset) => asset.name), ['global.css']);
	assert.match(document.assets[0].text, /size: A4 portrait; margin: 12mm/);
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

test('S2: the template logo stays a validated data image under the existing sanitizer and validator', () => {
	const document = composeDocument({
		renderedHtml: `<p><img class="pdf-logo" src="${PNG_DATA_URI}" alt=""></p>`,
	});

	assert.ok(document.html.includes(`<img class="pdf-logo" src="${PNG_DATA_URI}" alt="">`), 'the fixed logo markup is preserved');

	for (const html of [
		'<img class="pdf-logo" src="https://cdn.example/logo.png" alt="">',
		'<img class="pdf-logo" src="logo.png" alt="">',
		'<img class="pdf-logo" src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="">',
	]) {
		assert.throws(() => composeDocument({ renderedHtml: html }), (error) => {
			assert.ok(
				error.code === 'PDF_STUDIO_REMOTE_RESOURCE' || error.code === 'PDF_STUDIO_ASSET_MISSING' || error.code === 'PDF_STUDIO_ASSET_INVALID',
				`${html} reported ${error.code}`,
			);
			return true;
		});
	}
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

test('S10: header and footer compose around the body in that order', () => {
	const document = composeDocument({
		renderedHtml: '<h1>Factura</h1>',
		headerHtml: '<p>ACME</p>',
		footerHtml: '<p>Fin</p>',
	});

	const header = document.html.indexOf('<div class="pdf-studio-header">');
	const body = document.html.indexOf('<h1>Factura</h1>');
	const footer = document.html.indexOf('<div class="pdf-studio-footer">');

	assert.ok(header >= 0, 'the header block is composed');
	assert.ok(body >= 0, 'the body is composed');
	assert.ok(footer >= 0, 'the footer block is composed');
	assert.ok(header < body, 'the header precedes the body');
	assert.ok(body < footer, 'the footer follows the body');
	assert.match(document.html, /<div class="pdf-studio-header">\n<p>ACME<\/p>\n<\/div>/);
	assert.match(document.html, /<div class="pdf-studio-footer">\n<p>Fin<\/p>\n<\/div>/);
});

test('S10: an empty or null header and footer compose no block', () => {
	for (const input of [
		{},
		{ headerHtml: null, footerHtml: null },
		{ headerHtml: '', footerHtml: '' },
		{ headerHtml: '   ', footerHtml: '\n\t' },
	]) {
		const document = composeDocument({ renderedHtml: '<p>x</p>', ...input });

		assert.doesNotMatch(document.html, /pdf-studio-header/, `${JSON.stringify(input)} adds no header`);
		assert.doesNotMatch(document.html, /pdf-studio-footer/, `${JSON.stringify(input)} adds no footer`);
	}
});

test('S10: the composed stylesheet pins the header and footer to the page edges below the content', () => {
	const document = composeDocument({ renderedHtml: '<p>x</p>', headerHtml: '<p>h</p>', footerHtml: '<p>f</p>' });

	const css = document.assets.find((asset) => asset.name === 'global.css').text;

	assert.match(css, /\.pdf-studio-header[^{]*\.pdf-studio-footer[^{]*\{[^}]*position:\s*fixed/);
	assert.match(css, /\.pdf-studio-header[^{]*\{[^}]*top:\s*0/);
	assert.match(css, /\.pdf-studio-footer[^{]*\{[^}]*bottom:\s*0/);
	assert.match(css, /left:\s*0/);
	assert.match(css, /right:\s*0/);
	assert.match(css, /z-index:\s*-1/);

	// The same stylesheet is composed when a template has no header or footer, so the
	// rules are stable and a template can rely on them.
	const plain = composeDocument({ renderedHtml: '<p>x</p>' });

	assert.match(plain.assets[0].text, /\.pdf-studio-header/);
});

test('S10: header and footer content is made safe exactly like the body', () => {
	assert.throws(
		() =>
			composeDocument({
				renderedHtml: '<p>x</p>',
				headerHtml: '<img src="https://evil.example/logo.png">',
			}),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_REMOTE_RESOURCE');
			return true;
		},
	);

	const document = composeDocument({
		renderedHtml: '<p>x</p>',
		headerHtml: '<p onclick="steal()">h</p><script>fetch("http://evil.example")</script>',
		footerHtml: '<p onclick="steal()">f</p>',
	});

	assert.doesNotMatch(document.html, /<script/i);
	assert.doesNotMatch(document.html, /onclick/i);
});

test('S13: fonts.css is linked after every other stylesheet and carries the delivered faces', async () => {
	const fonts = await loadFonts(fakeFontTree({ inter: ['inter-variable.ttf'], lato: ['lato-bold.ttf'] }));

	const document = composeDocument({
		renderedHtml: '<p>x</p>',
		themeCss: 'body { margin: 0; }',
		templateCss: 'h1 { font-family: var(--font-inter, "Inter"); }',
		fonts,
	});

	assert.deepEqual(
		document.assets.map((asset) => asset.name),
		['global.css', 'theme.css', 'template.css', 'fonts.css'],
	);
	assert.equal(document.fonts, fonts, 'the binaries travel with the composed document');

	const css = document.assets.at(-1).text;

	assert.match(css, /--font-inter: "Inter";/);
	assert.match(css, /url\("inter-variable\.ttf"\) format\("truetype"\)/);
	assert.doesNotMatch(css, /url\("fonts\//, 'the stylesheet addresses a bare file name (L16)');
	assert.equal(css.split('@font-face').length - 1, 2, 'one rule per delivered file');
	assert.ok(
		document.html.indexOf('href="template.css"') < document.html.indexOf('href="fonts.css"'),
		'fonts.css is the last stylesheet link',
	);
	assert.equal(document.html.match(/href="fonts\.css"/g).length, 1);
});

test('S13: a theme or template stylesheet may name a delivered font file', async () => {
	const fonts = await loadFonts(fakeFontTree({ inter: ['inter-variable.ttf'] }));
	const themeCss = '@font-face { font-family: "Inter"; src: url("inter-variable.ttf") format("truetype"); }';

	assert.doesNotThrow(() => composeDocument({ renderedHtml: '<p>x</p>', themeCss, fonts }));

	assert.throws(
		() => composeDocument({ renderedHtml: '<p>x</p>', themeCss }),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_ASSET_MISSING');
			assert.match(error.message, /inter-variable\.ttf/);
			return true;
		},
		'without the font binary the reference stays missing',
	);
});

test('S13: a remote font URL is still refused even when fonts are delivered', async () => {
	const fonts = await loadFonts(fakeFontTree({ inter: ['inter-variable.ttf'] }));

	for (const css of [
		'@font-face { font-family: "Remote"; src: url("https://fonts.gstatic.com/x.woff2") format("woff2"); }',
		'@font-face { font-family: "Remote"; src: url("//cdn.example/x.woff2"); }',
	]) {
		assert.throws(() => composeDocument({ renderedHtml: '<p>x</p>', templateCss: css, fonts }), (error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_REMOTE_RESOURCE');
			return true;
		});
	}
});

test('S13: no delivered fonts compose no fonts.css part and no link', () => {
	for (const input of [{}, { fonts: [] }, { fonts: null }]) {
		const document = composeDocument({ renderedHtml: '<p>x</p>', ...input });

		assert.deepEqual(
			document.assets.map((asset) => asset.name),
			['global.css'],
		);
		assert.doesNotMatch(document.html, /fonts\.css/);
		assert.deepEqual(document.fonts, []);
	}
});

test('S4: embedded stylesheets and style attributes are validated like stylesheet assets', () => {
	for (const html of [
		'<style>p { background-image: url("https://cdn.example/bg.png"); }</style>',
		'<style>@import "https://cdn.example/a.css";</style>',
		'<p style="background-image: url(\'https://cdn.example/bg.png\')">x</p>',
	]) {
		assert.throws(
			() => composeDocument({ renderedHtml: html, templateCss: null, themeCss: null }),
			(error) => {
				assert.equal(codeOf(error), 'PDF_STUDIO_REMOTE_RESOURCE', `${html} reported ${error.code}`);
				assert.doesNotMatch(error.message, /cdn\.example|background-image|a\.css/);
				return true;
			},
		);
	}

	assert.throws(
		() => composeDocument({
			renderedHtml: '<style>p { background-image: url("missing.png"); }</style>',
			templateCss: null,
			themeCss: null,
		}),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_ASSET_MISSING');
			assert.match(error.message, /missing\.png/);
			return true;
		},
	);
});

test('S4: safe embedded styles and style attributes are preserved', () => {
	const html = `<style>p { color: red; background-image: url("${PNG_DATA_URI}"); }</style><p style="color: blue">x</p>`;
	const document = composeDocument({ renderedHtml: html, templateCss: null, themeCss: null });

	assert.match(document.html, /<style>p \{ color: red; background-image: url\("data:image\/png;base64,/);
	assert.match(document.html, /<p style="color: blue">x<\/p>/);
});

test('S4: foreign and opaque embedded markup is rejected without echoing it', () => {
	for (const html of [
		'<svg><circle r="1"></circle></svg>',
		'<math><mi>x</mi></math>',
		'<iframe srcdoc="<p>inline</p>"></iframe>',
		'<noscript><p>fallback</p></noscript>',
		'<meta http-equiv="refresh" content="0">',
	]) {
		assert.throws(
			() => composeDocument({ renderedHtml: html, templateCss: null, themeCss: null }),
			(error) => {
				assert.equal(codeOf(error), 'PDF_STUDIO_TEMPLATE_INVALID', `${html} reported ${error.code}`);
				assert.doesNotMatch(error.message, /circle|inline|refresh|noscript/);
				return true;
			},
		);
	}
});

test('S4: malformed CSS fails closed instead of reaching the engine', () => {
	for (const input of [
		{ renderedHtml: '<p>x</p>', templateCss: 'p { color red; }', themeCss: null },
		{ renderedHtml: '<p style="color: red; broken">x</p>', templateCss: null, themeCss: null },
	]) {
		assert.throws(() => composeDocument(input), (error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_TEMPLATE_INVALID');
			assert.doesNotMatch(error.message, /color red|broken/);
			return true;
		});
	}
});

test('S4: template markup is normalized to well-formed HTML after sanitizing', () => {
	const document = composeDocument({ renderedHtml: '<p>hola', templateCss: null, themeCss: null });

	assert.match(document.html, /<p>hola<\/p>/);
});

test('S4: reference-bearing markup inside a template element is still validated', () => {
	assert.throws(
		() => composeDocument({
			renderedHtml: '<template><img src="https://cdn.example/x.png"></template>',
			templateCss: null,
			themeCss: null,
		}),
		(error) => {
			assert.equal(codeOf(error), 'PDF_STUDIO_REMOTE_RESOURCE');
			assert.doesNotMatch(error.message, /cdn\.example/);
			return true;
		},
	);
});

test('S1: a template preserves language metadata on ordinary HTML', () => {

  const document = composeDocument({

    renderedHtml: '<p xml:lang="es">Hola</p>',

    templateCss: null,

    themeCss: null,

  });



  assert.ok(document.html.includes('<p xml:lang="es">Hola</p>'));

});

test('S1: shared stylesheets are built and validated once while inline styles stay checked per record', () => {
	assert.equal(typeof documentApi.createDocumentComposer, 'function');

	let reads = 0;
	const font = {
		name: 'inter-variable.ttf',
		family: 'inter',
		get familyName() {
			reads += 1;

			return 'Inter';
		},
		contentType: 'font/ttf',
		weight: '100 900',
		style: 'normal',
		bytes: new Uint8Array(0),
	};
	const compose = documentApi.createDocumentComposer({
		templateCss: '@font-face { font-family: "Inter"; src: url("inter-variable.ttf") format("truetype"); }',
		themeCss: 'body { margin: 0; }',
		fonts: [font],
	});

	const first = compose({ renderedHtml: '<p style="color: blue">1</p>' });
	const readsAfterFirst = reads;
	const second = compose({ renderedHtml: '<p style="color: red">2</p>' });

	assert.ok(readsAfterFirst > 0);
	assert.equal(reads, readsAfterFirst, 'the second record reuses the shared stylesheet build');
	assert.deepEqual(second.assets.map((asset) => asset.name), ['global.css', 'theme.css', 'template.css', 'fonts.css']);
	assert.match(first.html, /style="color: blue"/);
	assert.match(second.html, /style="color: red"/);
	assert.throws(
		() => compose({ renderedHtml: '<p style="background-image: url(https://cdn.example/x.png)">x</p>' }),
		(error) => error.code === 'PDF_STUDIO_REMOTE_RESOURCE',
	);
});

test('S1: shared stylesheet validation uses the delivered font inventory, not a previous generation', () => {
	assert.equal(typeof documentApi.createDocumentComposer, 'function');

	const css = '@font-face { font-family: "Inter"; src: url("inter-variable.ttf") format("truetype"); }';
	const font = {
		name: 'inter-variable.ttf',
		family: 'inter',
		familyName: 'Inter',
		contentType: 'font/ttf',
		weight: '100 900',
		style: 'normal',
		bytes: new Uint8Array(0),
	};
	const withFonts = documentApi.createDocumentComposer({ templateCss: css, fonts: [font] });

	assert.doesNotThrow(() => withFonts({ renderedHtml: '<p>1</p>' }));
	assert.doesNotThrow(() => withFonts({ renderedHtml: '<p>2</p>' }));

	const withoutFonts = documentApi.createDocumentComposer({ templateCss: css });

	assert.throws(
		() => withoutFonts({ renderedHtml: '<p>1</p>' }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_ASSET_MISSING');
			assert.match(error.message, /inter-variable\.ttf/);
			return true;
		},
	);
});

test('S1: a URL cannot reach a string-URL CSS function through substitution', () => {
	const remote = '"http://canary.example/x"';
	const inputs = [];

	for (const name of ['image-set', '-webkit-image-set', 'IMAGE-SET', 'image\\2d set', 'image', 'cross-fade', '-webkit-cross-fade']) {
		inputs.push({ templateCss: `:root{--u:${remote}} body{background-image:${name}(var(--u) 1x)}` });
	}

	const css = 'body{background-image:image-set(var(--u) 1x)}';
	inputs.push(
		{ themeCss: `:root{--u:${remote}}`, templateCss: css },
		{ templateCss: `@property --u { syntax: "<string>"; inherits: false; initial-value: ${remote}; } ${css}` },
		{ templateCss: `body{--i: image-set(var(--u) 1x)}` },
		{ templateCss: `body{background-image:image-set(env(x, ${remote}) 1x)}` },
		{ renderedHtml: `<style>${css}</style>` },
		{ renderedHtml: `<p style='--u:${remote};background-image:image-set(var(--u) 1x)'>x</p>` },
		{ headerHtml: '<p style="background-image:-webkit-image-set(var(--u) 1x)">h</p>' },
		{ footerHtml: `<style>${css}</style>` },
	);

	for (const input of inputs) {
		assert.throws(
			() => composeDocument({ renderedHtml: '<p>x</p>', ...input }),
			(error) => {
				assert.equal(error.code, 'PDF_STUDIO_REMOTE_RESOURCE', `${JSON.stringify(input)} reported ${error.code}`);
				assert.doesNotMatch(error.message, /canary/);
				return true;
			},
			JSON.stringify(input),
		);
	}
});

test('S1: data: images and gradients keep working in image functions', () => {
	const templateCss = `:root{--a:#fff;--i:url("${PNG_DATA_URI}")}
body{background-image:image-set(url("${PNG_DATA_URI}") 1x, "${PNG_DATA_URI}" 2x type("image/png"))}
div{background-image:-webkit-image-set(linear-gradient(var(--a), red) 1x)}
p{background-image:-webkit-cross-fade(url("${PNG_DATA_URI}"), linear-gradient(var(--a), red), 50%)}
span{background-image:var(--i)}`;

	assert.doesNotThrow(() => composeDocument({ renderedHtml: '<p>x</p>', templateCss }));
});

test('S2: page-rule detection stays linear on a long at-rule name', () => {
	const started = performance.now();

	for (const css of [`@${'a'.repeat(34)};`, `@${'\\a'.repeat(16)};`, '@page '.repeat(20000)]) {
		assert.deepEqual(documentApi.pageSheetFromCss(css), documentApi.DEFAULT_PAGE_SHEET);
	}

	assert.ok(performance.now() - started < 2000, 'backtracking takes many seconds');
	assert.equal(documentApi.pageSheetFromCss('@\\page { margin: 5mm; }').margin, 5);
	assert.equal(documentApi.pageSheetFromCss('@media print {} @page :first { margin: 7mm; }').margin, 7);
});

test('S6: pre and textarea keep the template whitespace, including a leading blank line', () => {
	for (const markup of [
		'<pre>\n\n  a\n</pre>',
		'<textarea>\n\nb </textarea>',
		'<listing>\n\nc</listing>',
		'<template><pre>\n\nd</pre></template>',
	]) {
		assert.ok(composeDocument({ renderedHtml: markup }).html.includes(markup), JSON.stringify(markup));
	}

	assert.ok(composeDocument({ renderedHtml: '<pre>e\n\n</pre>' }).html.includes('<pre>e\n\n</pre>'));
});

test('S1: shared theme and template CSS are built once with independent per-call asset arrays while inline styles are validated per record', () => {
	let themeReads = 0;
	let templateReads = 0;
	const compose = createDocumentComposer({
		get themeCss() {
			themeReads += 1;

			return 'body { color: black; }';
		},
		get templateCss() {
			templateReads += 1;

			return 'h1 { color: navy; }';
		},
	});

	const first = compose({ renderedHtml: '<p style="color: blue">1</p>' });
	const second = compose({ renderedHtml: '<p style="color: red">2</p>' });

	assert.equal(themeReads, 1, 'the shared theme stylesheet is built once');
	assert.equal(templateReads, 1, 'the shared template stylesheet is built once');
	assert.match(first.html, /style="color: blue"/);
	assert.match(second.html, /style="color: red"/);

	assert.notEqual(first.assets, second.assets, 'every call receives its own asset array');
	assert.notEqual(first.assets[0], second.assets[0], 'every call receives its own asset objects');

	first.assets.pop();
	first.assets[0].text = 'tampered';

	assert.deepEqual(second.assets.map((asset) => asset.name), ['global.css', 'theme.css', 'template.css']);
	assert.match(second.assets[0].text, /@page \{ size: A4 portrait; margin: 12mm; \}/, 'the next call keeps the untouched shared assets');
	assert.equal(second.assets[1].text, 'body { color: black; }');
	assert.equal(second.assets[2].text, 'h1 { color: navy; }');

	assert.throws(
		() => compose({ renderedHtml: '<p style="background-image: url(https://cdn.example/late.png)">x</p>' }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_REMOTE_RESOURCE');
			return true;
		},
	);

	const third = compose({ renderedHtml: '<p style="color: green">3</p>' });

	assert.match(third.html, /style="color: green"/);
});

test('S4: active, embedded and local-file vectors are each refused', () => {
	for (const [input, code] of [
		[{ renderedHtml: '<a href="javascript:alert(1)">x</a>' }, 'PDF_STUDIO_REMOTE_RESOURCE'],
		[{ renderedHtml: '<svg><use href="#a"></use></svg>' }, 'PDF_STUDIO_TEMPLATE_INVALID'],
		[{ renderedHtml: '<iframe></iframe>' }, 'PDF_STUDIO_TEMPLATE_INVALID'],
		[{ renderedHtml: '<object></object>' }, 'PDF_STUDIO_TEMPLATE_INVALID'],
		[{ renderedHtml: '<embed>' }, 'PDF_STUDIO_TEMPLATE_INVALID'],
		[{ renderedHtml: `<img src="${PNG_DATA_URI}" srcset="https://cdn.example/a.png 2x">` }, 'PDF_STUDIO_REMOTE_RESOURCE'],
		[{ renderedHtml: '<p>x</p>', templateCss: '@import url(https://cdn.example/a.css);' }, 'PDF_STUDIO_REMOTE_RESOURCE'],
		[{ renderedHtml: '<img src="file:///etc/passwd">' }, 'PDF_STUDIO_REMOTE_RESOURCE'],
		[{ renderedHtml: '<p>x</p>', templateCss: 'body { background: url(file:///etc/passwd); }' }, 'PDF_STUDIO_REMOTE_RESOURCE'],
	]) {
		assert.throws(() => composeDocument(input), { code }, JSON.stringify(input));
	}
});

test('S40: a margin box inside @page neither ends the rule nor sets the page geometry', () => {
	const inside = '@bottom-center { content: "x"; margin: 99mm; size: A5; }';
	const expected = { width: 297, height: 210, margin: 10 };

	for (const css of [
		`@page { ${inside} size: A4 landscape; margin: 10mm; }`,
		`@page { size: A4 landscape; ${inside} margin: 10mm; }`,
		'@page { @bottom-center { content: "x" } size: A4 landscape; margin: 10mm; }',
	]) {
		assert.deepEqual(documentApi.pageSheetFromCss(css), expected, css);
	}

	for (const css of ['@page { size: A4 landscape; margin: 10mm;', '@page { @top-center { content: "x" } size: A4 landscape;']) {
		assert.deepEqual(documentApi.pageSheetFromCss(css), documentApi.DEFAULT_PAGE_SHEET, css);
	}
});
