import test from 'node:test';
import assert from 'node:assert/strict';

import { previewRecord, parseSelection, STATUS_BY_CODE, describeFailure } from '../../src/endpoint/handler.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { compileTemplate, renderCompiledTemplate, renderTemplate } from '../../src/render/index.ts';
import { PDF_STUDIO_CODES, PdfStudioError } from '../../src/shared/errors.ts';
import { MAX_CONCURRENT_CONVERSIONS } from '../../src/shared/limits.ts';
import { isPartName } from '../../src/shared/validation.ts';
import { markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { endpointUrl, requestItemDocument } from '../../src/interface/actions.ts';
import { collectionDocumentUrl, requestCollectionDocument } from '../../src/layout/actions.ts';
import { fakeDataPort, fakeHttp, pdfBytes, settings } from './support.js';

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: 'h1{}', theme: 3 };
const THEME = { 3: { id: 3, name: 'Test', css: '' } };
const dataWith = (config = {}) => fakeDataPort({ themesById: THEME, templatesForCollection: [TEMPLATE], records: [], ...config });

async function indexOf(form) {
	for (const [name, value] of form.entries()) {
		if (name !== 'files' || typeof value === 'string' || value.name !== 'index.html') continue;
		const match = /Record (\d+)/.exec(new TextDecoder().decode(new Uint8Array(await value.arrayBuffer())));
		if (match) return Number(match[1]);
	}
	throw new Error('index.html not found');
}

function zipEntries(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const entries = [];
	let offset = 0;
	while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
		const size = view.getUint32(offset + 18, true);
		const nameLength = view.getUint16(offset + 26, true);
		const extraLength = view.getUint16(offset + 28, true);
		const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
		const start = offset + 30 + nameLength + extraLength;
		entries.push({ name, bytes: bytes.slice(start, start + size) });
		offset = start + size;
	}
	return entries;
}

test('S27: dollar patterns stay literal in template and theme CSS, with order and </style> escaping', async () => {
	resetReadiness(); markReady();
	const templateCss = "a[href$='.pdf'] { content: \"$$ $& $` $' </style>\"; }\n/* </STYLE> $$ $& $` $' */";
	const themeCss = ":root { --x: \"$$ $& $` $' </style>\"; }\n/* </STYLE> */";
	const data = fakeDataPort({
		templatesForCollection: [{ ...TEMPLATE, css: templateCss }],
		themesById: { 3: { id: 3, name: 'T', css: themeCss } },
		records: [{ id: 'r1', title: 'Uno' }],
	});
	const { html } = await previewRecord({ collection: 'invoices', id: 'r1' }, data);
	const escape = (text) => text.replace(/<\/style/gi, '<\\/style');
	assert.ok(html.includes(`<style data-asset="theme.css">\n${escape(themeCss)}\n</style>`));
	assert.ok(html.includes(`<style data-asset="template.css">\n${escape(templateCss)}\n</style>`));
	assert.ok(html.indexOf('data-asset="global.css"') < html.indexOf('data-asset="theme.css"'));
	assert.ok(html.indexOf('data-asset="theme.css"') < html.indexOf('data-asset="template.css"'));
	assert.doesNotMatch(html, /<link rel="stylesheet"/);
});

test('S28: out-of-order completions keep order/bytes; failure stops scheduling', async () => {
	const rows = Array.from({ length: MAX_CONCURRENT_CONVERSIONS + 4 }, (u, i) => ({ id: `r${i + 1}`, title: `Record ${i}` }));
	let active = 0, peak = 0;
	const http = async ({ form }) => {
		const index = await indexOf(form);
		active += 1; peak = Math.max(peak, active);
		await new Promise((resolve) => setTimeout(resolve, (rows.length - 1 - index) * 2 + 1));
		active -= 1;
		return { status: 200, ok: true, traceId: null, bytes: pdfBytes(`pdf-${index}`), message: '' };
	};
	const result = await generate({ collection: 'invoices', ids: rows.map((r) => r.id) }, { data: dataWith({ records: rows }), http });
	assert.equal(peak, MAX_CONCURRENT_CONVERSIONS);
	const entries = zipEntries(result.bytes);
	assert.deepEqual(entries.map((e) => e.name), rows.map((u, i) => `${String(i + 1).padStart(4, '0')}.pdf`));
	entries.forEach((entry, i) => assert.deepEqual([...entry.bytes], [...pdfBytes(`pdf-${i}`)]));

	let started = 0;
	const failing = async ({ form }) => {
		const index = await indexOf(form);
		started += 1;
		await new Promise((resolve) => setTimeout(resolve, index === 2 ? 1 : 30));
		if (index === 2) throw new Error('connection reset');
		return { status: 200, ok: true, traceId: null, bytes: pdfBytes('ok'), message: '' };
	};
	await assert.rejects(
		() => generate({ collection: 'invoices', ids: rows.map((r) => r.id) }, { data: dataWith({ records: rows }), http: failing }),
		(error) => error.code === 'PDF_STUDIO_ENGINE_FAILED' && /record r3/.test(error.message),
	);
	assert.equal(started, MAX_CONCURRENT_CONVERSIONS);
});

test('S29: compiled nodes stay reusable and renderTemplate is preserved', () => {
	const nodes = compileTemplate('{{ $x }}');
	assert.throws(() => renderCompiledTemplate(nodes, {}), (error) => error.code === 'PDF_STUDIO_TEMPLATE_VALUE');
	assert.equal(renderCompiledTemplate(nodes, { x: 5 }), '5');
	assert.equal(renderCompiledTemplate(nodes, { x: 6 }), '6');
	assert.equal(renderTemplate('{{ $x }}', { x: 7 }), '7');
});

test('S30: shared selection and part-name rules, and generation clients never fetch a template list', async () => {
	assert.deepEqual(parseSelection([[[['deep']]]]), []);
	assert.deepEqual(parseSelection([' r1, r2 ', 7, null, 'r1', '7']), ['r1', 'r2', '7']);
	assert.equal(isPartName('.hidden.ttf'), true);
	for (const bad of ['.', '..', '', 'a/b', 'a b']) assert.equal(isPartName(bad), false, bad);

	// S2: the template comes from the collection configuration, read on the server. No
	// client builds a template query or lists pdf_templates, so there is no list to pick
	// from and no override to send.
	const requests = [];
	const api = {
		async get(url, config) {
			requests.push({ url, config });
			return { data: new Blob([pdfBytes('out')]), headers: { 'content-disposition': 'attachment; filename="doc.pdf"' } };
		},
	};

	const previewUrl = endpointUrl('', 'preview', 'orders', '1');
	const documentUrl = endpointUrl('', 'document', 'orders', '1');
	const collectionUrl = collectionDocumentUrl('orders', ['1', '2'], 'merged');

	for (const url of [previewUrl, documentUrl, collectionUrl]) {
		assert.doesNotMatch(url, /[?&]template=/, `${url} carries no template override`);
		assert.doesNotMatch(url, /pdf_templates/, `${url} never addresses a template list`);
	}

	await requestItemDocument(api, { collection: 'orders', id: '1', action: 'document' });
	await requestCollectionDocument(api, { collection: 'orders', ids: ['1', '2'], output: 'merged' });

	assert.deepEqual(requests.map((entry) => entry.url), [documentUrl, collectionUrl]);
	assert.ok(
		requests.every((entry) => !/pdf_templates/.test(entry.url) && !/[?&]template=/.test(entry.url)),
		'no generation client ever requests a template list or a template override',
	);
});

test('S31: status map keys exactly match the exported code list', () => {
	assert.equal(new Set(PDF_STUDIO_CODES).size, PDF_STUDIO_CODES.length);
	assert.deepEqual(Object.keys(STATUS_BY_CODE).sort(), [...PDF_STUDIO_CODES].sort());
	for (const code of PDF_STUDIO_CODES) {
		const failure = describeFailure(new PdfStudioError(code, 'neutral'));
		assert.equal(failure.status, STATUS_BY_CODE[code], code);
	}
});

test('S32: batch ceiling trusts validated batch_size and falls back only when absent', async () => {
	const rows = Array.from({ length: 101 }, (u, i) => ({ id: `r${i + 1}`, title: `Record ${i}` }));
	const run = async (batchSize, count, omit = false) => {
		const row = settings();
		if (omit) delete row.batch_size; else row.batch_size = batchSize;
		const data = fakeDataPort({ settings: row, themesById: THEME, templatesForCollection: [TEMPLATE], records: rows.slice(0, count) });
		const transport = fakeHttp();
		try {
			const result = await generate({ collection: 'invoices', ids: rows.slice(0, count).map((r) => r.id) }, { data, http: transport.http });
			return { ok: true, count: result.count, http: transport.calls.length, settingsReads: data.calls.settings };
		} catch (error) {
			return { ok: false, code: error.code, templates: data.calls.templatesForCollection.length, records: data.calls.records.length, http: transport.calls.length };
		}
	};
	assert.deepEqual(await run(null, 100), { ok: true, count: 100, http: 100, settingsReads: 1 });
	assert.deepEqual(await run(undefined, 101, true), { ok: false, code: 'PDF_STUDIO_BATCH_TOO_LARGE', templates: 0, records: 0, http: 0 });
	assert.deepEqual(await run(5, 5), { ok: true, count: 5, http: 5, settingsReads: 1 });
	assert.equal((await run(5, 6)).code, 'PDF_STUDIO_BATCH_TOO_LARGE');
	for (const invalid of [0, 1.5, 101]) assert.equal((await run(invalid, 1)).code, 'PDF_STUDIO_SETTINGS_INVALID');
});
