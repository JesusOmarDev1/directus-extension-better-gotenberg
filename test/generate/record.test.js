import test from 'node:test';
import assert from 'node:assert/strict';

import { previewRecord, streamDocument } from '../../src/endpoint/handler.ts';
import { markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { fakeDataPort, fakeHttp } from './support.js';

const TEMPLATE = {
	id: 7,
	collection: 'invoices',
	html: '<h1>{{ $title }}</h1>',
	header_html: '<header>{{ $title }}</header>',
	footer_html: '<footer>End</footer>',
	css: 'h1{color:red}',
	theme: 3,
};

function port(template = TEMPLATE) {
	resetReadiness();
	markReady();

	return fakeDataPort({
		collectionTemplate: { state: 'assigned', templateId: 7 },
		templatesById: { 7: template },
		themesById: { 3: { id: 3, name: 'T', css: 'body{color:blue}' } },
		records: [{ id: 'r1', title: 'Uno', unprintable: {} }],
	});
}

/** Stylesheet bodies are covered elsewhere; the pin is about the document around them. */
const skeleton = (html) => html.replace(/(<style[^>]*>)[\s\S]*?(<\/style>)/g, '$1…$2');

test('S0: the preview HTML and the conversion inputs of one record stay exactly the same', async () => {
	const preview = await previewRecord({ collection: 'invoices', id: 'r1' }, port());
	const engine = fakeHttp();

	await streamDocument({ collection: 'invoices', ids: ['r1'] }, { data: port(), http: engine.http });

	const decode = (bytes) => new TextDecoder().decode(bytes);
	const parts = engine.calls[0].parts.map(({ name, filename, bytes }) =>
		[name, filename, filename === '' ? decode(bytes) : filename.endsWith('.html') ? skeleton(decode(bytes)) : null]);

	assert.equal(skeleton(preview.html), "<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, user-scalable=yes, viewport-fit=cover, interactive-widget=resizes-content\">\n<meta name=\"HandheldFriendly\" content=\"true\">\n<meta name=\"MobileOptimized\" content=\"width\">\n<meta name=\"responsive-embedded-sizing\" content=\"allow-origins=*\">\n<meta name=\"format-detection\" content=\"telephone=no, address=no, email=no\">\n<style data-asset=\"global.css\">…</style>\n<style data-asset=\"theme.css\">…</style>\n<style data-asset=\"template.css\">…</style>\n</head>\n<body>\n<style data-asset=\"preview-sheet.css\">…</style>\n<div class=\"pdf-studio-page\">\n<div class=\"pdf-studio-header\">\n<header>Uno</header>\n</div>\n<h1>Uno</h1>\n<div class=\"pdf-studio-footer\">\n<footer>End</footer>\n</div>\n</div>\n</body>\n</html>\n");
	assert.deepEqual(parts, [["files","index.html","<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, user-scalable=yes, viewport-fit=cover, interactive-widget=resizes-content\">\n<meta name=\"HandheldFriendly\" content=\"true\">\n<meta name=\"MobileOptimized\" content=\"width\">\n<meta name=\"responsive-embedded-sizing\" content=\"allow-origins=*\">\n<meta name=\"format-detection\" content=\"telephone=no, address=no, email=no\">\n<link rel=\"stylesheet\" href=\"global.css\">\n<link rel=\"stylesheet\" href=\"theme.css\">\n<link rel=\"stylesheet\" href=\"template.css\">\n</head>\n<body>\n<div class=\"pdf-studio-header\">\n<header>Uno</header>\n</div>\n<h1>Uno</h1>\n<div class=\"pdf-studio-footer\">\n<footer>End</footer>\n</div>\n</body>\n</html>\n"],["preferCssPageSize","","true"],["stages","","[{\"op\":\"set-metadata\",\"title\":\"acme-Uno\"}]"],["files","global.css",null],["files","theme.css",null],["files","template.css",null]]);
});

test('S0: with a broken body and header, preview reports the header failure and the document the body failure', async () => {
	const broken = { ...TEMPLATE, html: '{{ $unprintable }}', header_html: '{{ $missing }}', footer_html: null };

	await assert.rejects(previewRecord({ collection: 'invoices', id: 'r1' }, port(broken)), { code: 'PDF_STUDIO_FIELD_UNAVAILABLE', message: /field not available/ });
	await assert.rejects(
		streamDocument({ collection: 'invoices', ids: ['r1'] }, { data: port(broken), http: fakeHttp().http }),
		{ code: 'PDF_STUDIO_FIELD_UNAVAILABLE', message: new RegExp("a marker cannot print a list or an object") },
	);
});
