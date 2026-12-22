import test from 'node:test';
import assert from 'node:assert/strict';

import { composeDocument } from '../../src/generate/document.ts';
import { loadFonts } from '../../src/generate/fonts.ts';
import { fakeFontTree } from './support.js';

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
