import test from 'node:test';
import assert from 'node:assert/strict';

import {
	contentDisposition,
	describeFailure,
	parseSelection,
	PREVIEW_CONTENT_TYPE,
	previewRecord,
	streamDocument,
} from '../../src/endpoint/handler.ts';
import { PdfStudioError } from '../../src/shared/errors.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { fakeDataPort, fakeHttp, pdfBytes, settings } from '../generate/support.js';

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: 'h1{color:red}', theme: 3 };

function harness({ records = [{ id: 'r1', title: 'Uno' }], templates = [TEMPLATE], themesById = { 3: { id: 3, name: 'Test', css: '' } }, settingsRow, transport } = {}) {
	resetReadiness();
	markReady();

	const data = fakeDataPort({ templatesForCollection: templates, records, themesById, settings: settingsRow });
	const t = transport ?? fakeHttp();

	return { data, http: t.http, httpCalls: t.calls };
}

test('S3: preview and generation fail closed before any read while initialization has not succeeded', async () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	const data = fakeDataPort({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1', title: 'Uno' }] });
	const t = fakeHttp();

	await assert.rejects(
		() => previewRecord({ collection: 'invoices', id: 'r1' }, data),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /not available/);
			return true;
		},
	);

	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids: ['r1'] }, { data, http: t.http }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			return true;
		},
	);

	assert.equal(data.calls.settings, 0, 'no settings are read while the gate is closed');
	assert.deepEqual(data.calls.templatesForCollection, [], 'no template is read while the gate is closed');
	assert.deepEqual(data.calls.records, [], 'no record is read while the gate is closed');
	assert.deepEqual(t.calls, [], 'the engine is not called while the gate is closed');
});

test('S7: the closed gate keeps the conflict detail for an administrator and hides it from everyone else', async () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	const data = fakeDataPort({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1', title: 'Uno' }] });
	const t = fakeHttp();
	const reported = [];
	const report = (detail) => reported.push(detail);
	const conflict = /pdf_templates|input-code|interface|pdf_settings|conflict/i;

	// A normal requester is told the generator is unavailable and who can fix it, and
	// nothing about the schema: a conflict detail names collections and fields.
	await assert.rejects(
		() => previewRecord({ collection: 'invoices', id: 'r1' }, data, { admin: false, report }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /not available/);
			assert.match(error.message, /administrator/);
			assert.doesNotMatch(error.message, conflict);
			return true;
		},
	);

	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids: ['r1'] }, { data, http: t.http }, { admin: false, report }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.doesNotMatch(error.message, conflict);
			return true;
		},
	);

	// An administrator is the one who can correct the schema, so they keep the detail.
	await assert.rejects(
		() => previewRecord({ collection: 'invoices', id: 'r1' }, data, { admin: true, report }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /pdf_templates\.html: expected interface "input-code"/);
			return true;
		},
	);

	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids: ['r1'] }, { data, http: t.http }, { admin: true, report }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /pdf_templates\.html: expected interface "input-code"/);
			return true;
		},
	);

	assert.deepEqual(
		reported,
		Array(4).fill('pdf_templates.html: expected interface "input-code"'),
		'the detailed failure is reported on every closed gate, whoever asked',
	);
	assert.equal(data.calls.settings, 0);
	assert.deepEqual(data.calls.records, []);
	assert.deepEqual(t.calls, []);
});

test('S6: preview renders the record as HTML without reading settings and without calling the engine', async () => {
	const { data, httpCalls } = harness();

	const result = await previewRecord({ collection: 'invoices', id: 'r1' }, data);

	assert.equal(result.contentType, PREVIEW_CONTENT_TYPE);
	assert.match(result.contentType, /^text\/html; charset=utf-8$/);
	assert.match(result.html, /^<!DOCTYPE html>/);
	assert.match(result.html, /<h1>Uno<\/h1>/, 'the field value is rendered');
	assert.match(result.html, /<style data-asset="global\.css">/);
	assert.match(result.html, /@page \{ size: A4 portrait; margin: 12mm; \}/);
	assert.match(result.html, /<style data-asset="template\.css">/);
	assert.match(result.html, /h1\{color:red\}/);
	assert.ok(result.html.indexOf('global.css') < result.html.indexOf('template.css'), 'preview inlines returned assets in order');
	assert.doesNotMatch(result.html, /<link rel="stylesheet"/, 'the preview embeds its styles instead of linking them');

	assert.equal(data.calls.settings, 0, 'preview never reads pdf_settings: it does not need Gotenberg');
	assert.deepEqual(httpCalls, [], 'preview never calls Gotenberg');
	assert.deepEqual(data.calls.records, [{ collection: 'invoices', ids: ['r1'] }]);
});

test('S6/S7: preview embeds the theme stylesheet and refuses a theme the requester cannot read', async () => {
	const withTheme = harness({
		templates: [{ ...TEMPLATE, theme: 3 }],
		themesById: { 3: { id: 3, name: 'Professional', css: 'body{font-family:serif}' } },
	});

	const result = await previewRecord({ collection: 'invoices', id: 'r1' }, withTheme.data);

	assert.match(result.html, /<style data-asset="theme\.css">/);
	assert.match(result.html, /body\{font-family:serif\}/);
	assert.deepEqual(withTheme.data.calls.themesById, ['3']);

	const unreadable = harness({ templates: [{ ...TEMPLATE, theme: 3 }], themesById: {} });

	await assert.rejects(
		() => previewRecord({ collection: 'invoices', id: 'r1' }, unreadable.data),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_THEME_UNAVAILABLE');
			assert.match(error.message, /pdf_themes|theme 3/);
			return true;
		},
	);
});

test('S6/S7: a record the requester cannot read is refused instead of previewing an empty document', async () => {
	const { data } = harness({ records: [] });

	await assert.rejects(
		() => previewRecord({ collection: 'invoices', id: 'r9' }, data),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_RECORD_UNREADABLE');
			assert.match(error.message, /r9/);
			return true;
		},
	);
});

test('S6: the template query option selects the template, and a blank collection or id is refused before any read', async () => {
	const data = fakeDataPort({
		templatesById: { 9: TEMPLATE },
		themesById: { 3: { id: 3, name: 'Test', css: '' } },
		records: [{ id: 'r1', title: 'Uno' }],
	});

	const result = await previewRecord({ collection: 'invoices', id: 'r1', templateId: '9' }, data);

	assert.match(result.html, /<h1>Uno<\/h1>/);
	assert.deepEqual(data.calls.templatesById, ['9'], 'the query template id is the one that is read');
	assert.deepEqual(data.calls.templatesForCollection, [], 'no collection lookup happens when a template is given');

	await assert.rejects(
		() => previewRecord({ collection: '  ', id: 'r1' }, data),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_REQUEST_INVALID');
			assert.match(error.message, /collection/);
			return true;
		},
	);

	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids: '  ' }, { data, http: fakeHttp().http }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_REQUEST_INVALID');
			assert.match(error.message, /record id/);
			return true;
		},
	);
});

test('S6: one record becomes one PDF with the filename the naming module builds', async () => {
	const { data, http, httpCalls } = harness();

	const result = await streamDocument({ collection: 'invoices', ids: ['r1'] }, { data, http });

	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.filename, 'acme-Uno.pdf');
	assert.equal(result.count, 1);
	assert.deepEqual([...result.bytes], [...pdfBytes('out')]);
	assert.equal(httpCalls.length, 1);
	assert.equal(httpCalls[0].url, 'http://gotenberg:3000/forms/chromium/convert/html');
});

test('S6: the endpoint can request a merged PDF for a selection', async () => {
	const records = [
		{ id: 'r1', title: 'Uno' },
		{ id: 'r2', title: 'Dos' },
	];
	const batch = harness({ records });

	const result = await streamDocument(
		{ collection: 'invoices', ids: 'r1,r2', output: 'merged' },
		{ data: batch.data, http: batch.http },
	);

	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.count, 2);
	assert.equal(result.filename, 'acme-2-documents.pdf');
	assert.equal(batch.httpCalls.at(-1).url, 'http://gotenberg:3000/forms/pdf/pipe');
});

test('S6: an invalid output query is refused before reading anything', async () => {
	const { data, http, httpCalls } = harness();

	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids: 'r1', output: 'pdf' }, { data, http }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_REQUEST_INVALID');
			assert.match(error.message, /output/);
			return true;
		},
	);

	assert.deepEqual(httpCalls, []);
});

test('S6: several records become one ZIP, and pdf_settings.batch_size caps the selection', async () => {
	const records = [
		{ id: 'r1', title: 'Uno' },
		{ id: 'r2', title: 'Dos' },
	];
	const batch = harness({ records });

	const result = await streamDocument({ collection: 'invoices', ids: 'r1,r2' }, { data: batch.data, http: batch.http });

	assert.equal(result.contentType, 'application/zip');
	assert.equal(result.filename, 'acme-2-documents.zip');
	assert.equal(result.count, 2);
	assert.equal(batch.httpCalls.length, 2, 'one conversion per record');

	const capped = harness({ records, settingsRow: settings({ batch_size: 1 }) });

	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids: ['r1', 'r2'] }, { data: capped.data, http: capped.http }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
			assert.match(error.message, /limit is 1/);
			return true;
		},
	);

	assert.deepEqual(capped.httpCalls, [], 'a selection over the cap never reaches the engine');
});

test('S23: the endpoint accepts 100 records and refuses 101 with 413 before template or record reads', async () => {
	const ids = Array.from({ length: 101 }, (unused, index) => `r${index + 1}`);
	const records = ids.map((id) => ({ id, title: `Record ${id}` }));

	const accepted = harness({ records: records.slice(0, 100) });
	const acceptedResult = await streamDocument(
		{ collection: 'invoices', ids: ids.slice(0, 100) },
		{ data: accepted.data, http: accepted.http },
	);

	assert.equal(acceptedResult.count, 100);
	assert.equal(acceptedResult.contentType, 'application/zip');
	assert.equal(acceptedResult.filename, 'acme-100-documents.zip');
	assert.equal(accepted.httpCalls.length, 100);

	const refused = harness({ records });
	await assert.rejects(
		() => streamDocument({ collection: 'invoices', ids }, { data: refused.data, http: refused.http }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
			assert.equal(describeFailure(error).status, 413);
			assert.match(error.message, /selected 101 records/);
			assert.match(error.message, /limit is 100/);
			return true;
		},
	);

	assert.deepEqual(refused.data.calls.templatesForCollection, [], 'no template is read above the hard ceiling');
	assert.deepEqual(refused.data.calls.records, [], 'no record is read above the hard ceiling');
	assert.deepEqual(refused.httpCalls, [], 'nothing reaches the engine');
});

test('S6: the query selection accepts a repeated value and a comma separated list', () => {
	assert.deepEqual(parseSelection('r1'), ['r1']);
	assert.deepEqual(parseSelection(['r1', 'r2']), ['r1', 'r2']);
	assert.deepEqual(parseSelection('r1, r2 ,,r1'), ['r1', 'r2']);
	assert.deepEqual(parseSelection(['r1,r2', ' r3 ']), ['r1', 'r2', 'r3']);
	assert.deepEqual(parseSelection(7), ['7']);
	assert.deepEqual(parseSelection(''), []);
	assert.deepEqual(parseSelection(undefined), []);
	assert.deepEqual(parseSelection(null), []);
	assert.deepEqual(parseSelection({ id: 'r1' }), []);
	assert.deepEqual(parseSelection([]), []);
});

test('S6: every diagnostic maps to one neutral status, and an unexpected error leaks nothing', () => {
	const cases = [
		['PDF_STUDIO_NOT_READY', 503],
		['PDF_STUDIO_REQUEST_INVALID', 400],
		['PDF_STUDIO_UNIDENTIFIED_REQUEST', 401],
		['PDF_STUDIO_NO_RECORDS', 400],
		['PDF_STUDIO_BATCH_TOO_LARGE', 413],
		['PDF_STUDIO_RECORD_UNREADABLE', 403],
		['PDF_STUDIO_THEME_UNAVAILABLE', 403],
		['PDF_STUDIO_TEMPLATE_INVALID', 500],
		['PDF_STUDIO_FIELD_UNAVAILABLE', 500],
		['PDF_STUDIO_INVALID_CONFIGURATION', 500],
		['PDF_STUDIO_ENGINE_FAILED', 502],
		['PDF_STUDIO_ENGINE_TIMEOUT', 504],
		['PDF_STUDIO_FONT_CONFLICT', 500],
		['PDF_STUDIO_THEME_IN_USE', 409],
	];

	for (const [code, status] of cases) {
		const failure = describeFailure(new PdfStudioError(code, 'a neutral message'));

		assert.equal(failure.status, status, code);
		assert.deepEqual(failure.body, {
			errors: [{ message: 'a neutral message', extensions: { code } }],
		});
	}

	const unexpected = describeFailure(new Error('connect ECONNREFUSED 127.0.0.1:5432 on table secret_stuff'));

	assert.equal(unexpected.status, 500);
	assert.equal(unexpected.body.errors[0].extensions.code, 'PDF_STUDIO_INTERNAL_ERROR');
	assert.doesNotMatch(unexpected.body.errors[0].message, /ECONNREFUSED|secret_stuff|5432/);
	assert.doesNotMatch(unexpected.body.errors[0].message, /\bat\s+\w+.*\(\/|\.ts:\d/, 'no stack trace reaches the requester');
});

test('S6: the download filename is a safe header value for any prefix or record title', () => {
	assert.equal(
		contentDisposition('acme-Uno.pdf'),
		'attachment; filename="acme-Uno.pdf"; filename*=UTF-8\'\'acme-Uno.pdf',
	);

	const unicode = contentDisposition('acme-Ñandú.pdf');

	assert.match(unicode, /^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
	assert.match(unicode, /acme-%C3%91and%C3%BA\.pdf$/, 'the exact name travels in the encoded form');

	const injected = contentDisposition('acme-a".pdf\r\nSet-Cookie: x=1');
	const quoted = injected.slice(injected.indexOf('"') + 1, injected.lastIndexOf('"'));

	assert.doesNotMatch(quoted, /[\r\n"]/, 'a quoted name cannot break out or start a header');
	assert.doesNotMatch(injected, /[\r\n]/);
});

test('S10: the preview shows the header and footer around the body', async () => {
	const { data } = harness({
		templates: [{ ...TEMPLATE, header_html: '<header>{{ $title }}</header>', footer_html: '<footer>Fin</footer>' }],
	});

	const result = await previewRecord({ collection: 'invoices', id: 'r1' }, data);

	const header = result.html.indexOf('<div class="pdf-studio-header">');
	const body = result.html.indexOf('<h1>Uno</h1>');
	const footer = result.html.indexOf('<div class="pdf-studio-footer">');

	assert.ok(header >= 0 && header < body && body < footer, 'header, then body, then footer');
	assert.match(result.html, /<header>Uno<\/header>/);
	assert.match(result.html, /<footer>Fin<\/footer>/);
	assert.match(result.html, /\.pdf-studio-header/, 'the preview carries the fixed-positioning rules inline');
});
