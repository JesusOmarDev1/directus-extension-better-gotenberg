import test from 'node:test';
import assert from 'node:assert/strict';

import { createDocumentComposer } from '../../src/generate/document.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { MAX_BATCH_PDF_BYTES, MAX_BATCH_PDF_MIB, MAX_CONCURRENT_CONVERSIONS } from '../../src/shared/limits.ts';
import { fakeDataPort, fakeHttp, pdfBytes } from './support.js';

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: 'h1{}', theme: 3 };
const THEME = { 3: { id: 3, name: 'Test', css: '' } };

function harness(config = {}, respond = () => undefined) {
	const data = fakeDataPort({ themesById: THEME, templatesForCollection: [TEMPLATE], records: [], ...config });
	const transport = fakeHttp(respond);

	return { data, http: transport.http, calls: transport.calls };
}

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

function abortError(name = 'AbortError') {
	return Object.assign(new Error('The operation was aborted'), { name });
}

/** PDF-looking bytes whose reported length is the budget size, not the small payload. */
function sizedPdf(byteLength) {
	const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

	Object.defineProperty(bytes, 'byteLength', { value: byteLength, configurable: true });

	return bytes;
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

function htmlOf(call) {
	const part = call.parts.find((entry) => entry.filename === 'index.html');

	assert.ok(part, 'the conversion carries index.html');

	return new TextDecoder().decode(part.bytes);
}

test('S1: the first failure cancels peers and preserves the timeout error', async () => {
	const records = Array.from({ length: MAX_CONCURRENT_CONVERSIONS + 1 }, (unused, index) => ({
		id: `r${index + 1}`,
		title: `Record ${index + 1}`,
	}));
	const calls = [];
	const http = ({ signal }) => {
		const index = calls.length;

		calls.push({ signal });

		if (index === 0) return Promise.reject(abortError('TimeoutError'));

		return new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(abortError()), { once: true });
		});
	};
	const { data } = harness({ records });

	const error = await rejection(() =>
		generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http }),
	);

	assert.equal(error.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
	assert.match(error.message, /did not answer within 30 seconds/);
	assert.match(error.message, /record r1/);
	assert.doesNotMatch(error.message, /failed before an answer arrived/, 'the peer cancellation never replaces the first error');
	assert.equal(calls.length, MAX_CONCURRENT_CONVERSIONS, 'no conversion starts after the first failure');
	assert.ok(calls.slice(1).every((call) => call.signal.aborted), 'every other in-flight conversion is cancelled');
});

test('S1: external cancellation cancels pending conversions and is not reported as a timeout', async () => {
	const controller = new AbortController();
	const records = Array.from({ length: MAX_CONCURRENT_CONVERSIONS + 1 }, (unused, index) => ({
		id: `r${index + 1}`,
		title: `Record ${index + 1}`,
	}));
	const calls = [];
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});
	const http = ({ signal }) => {
		calls.push({ signal });

		if (calls.length === MAX_CONCURRENT_CONVERSIONS) markStarted();

		return new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(abortError()), { once: true });
		});
	};
	const { data } = harness({ records });
	const pending = rejection(() =>
		generate({ collection: 'invoices', ids: records.map((record) => record.id) }, { data, http, signal: controller.signal }),
	);

	await started;
	controller.abort();

	const error = await pending;

	assert.equal(calls.length, MAX_CONCURRENT_CONVERSIONS, 'no conversion starts after the abort');
	assert.ok(calls.every((call) => call.signal.aborted), 'every pending conversion sees the abort');
	assert.notEqual(error.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
	assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.doesNotMatch(error.message, /did not answer within|\bseconds\b/, 'external cancellation is not reported as a timeout');
});

test('S1: the 128 MiB multi-record PDF budget is inclusive, localized, enforced before merge or ZIP, and exempt for one record', async () => {
	assert.equal(MAX_BATCH_PDF_MIB, 128);
	const records = [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }];
	const half = MAX_BATCH_PDF_BYTES / 2;

	const within = harness({ records }, () => ({ bytes: sizedPdf(half) }));
	const accepted = await generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data: within.data, http: within.http });

	assert.equal(accepted.count, 2, 'exactly 128 MiB is inside the inclusive budget');
	assert.equal(accepted.contentType, 'application/zip');
	assert.equal(within.calls.length, 2);

	const english = 'This multi-record run converted more than 128 MiB of PDFs in total. Reduce the selection or split it into smaller batches and try again; nothing was delivered.';
	const spanish = 'Esta ejecución con varios registros convirtió más de 128 MiB de PDF en total. Reduce la selección o divídela en lotes más pequeños y vuelve a intentarlo; no se entregó nada.';

	for (const [locale, output, expected] of [
		[undefined, 'merged', english],
		['es-MX', 'merged', spanish],
		[undefined, 'zip', english],
	]) {
		const over = harness({ records }, () => ({ bytes: sizedPdf(half + 1) }));
		const error = await rejection(() =>
			generate(
				{ collection: 'invoices', ids: ['r1', 'r2'], output, ...(locale === undefined ? {} : { locale }) },
				{ data: over.data, http: over.http },
			),
		);

		assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE', String(output));
		assert.equal(error.message, expected, 'the localized batch-size diagnostic is exact');
		assert.equal(over.calls.length, 2, 'no request is sent after the two conversions');
		assert.ok(
			over.calls.every((call) => call.url.endsWith('/forms/chromium/convert/html')),
			'the merge step never starts for an over-budget selection',
		);
	}

	const oversized = sizedPdf(MAX_BATCH_PDF_BYTES + 1);
	const single = harness({ records: [records[0]] }, () => ({ bytes: oversized }));
	const result = await generate({ collection: 'invoices', ids: ['r1'] }, { data: single.data, http: single.http });

	assert.equal(result.count, 1);
	assert.equal(result.contentType, 'application/pdf');
	assert.equal(result.bytes, oversized, 'a single-record download is bounded only by the per-response ceiling');
});

test('S1: ordered ZIP and merge keep per-record payloads after composed HTML references are cleared', async () => {
	const titles = ['Uno', 'Dos', 'Tres'];
	const records = titles.map((title, index) => ({ id: `r${index + 1}`, title }));
	const respond = (call) => {
		if (call.url.endsWith('/forms/pdf/pipe')) return { bytes: pdfBytes('merged') };

		const html = htmlOf(call);
		const marker = titles.find((title) => html.includes(`<h1>${title}</h1>`));

		assert.ok(marker, 'each conversion carries its own record body');

		return { bytes: pdfBytes(marker) };
	};
	const ids = records.map((record) => record.id);

	const zipped = harness({ records }, respond);
	const zip = await generate({ collection: 'invoices', ids }, { data: zipped.data, http: zipped.http });

	assert.equal(zip.contentType, 'application/zip');

	const entries = zipEntries(zip.bytes);

	assert.deepEqual(entries.map((entry) => entry.name), ['0001.pdf', '0002.pdf', '0003.pdf']);
	entries.forEach((entry, index) => {
		assert.deepEqual([...entry.bytes], [...pdfBytes(titles[index] ?? '')], `ZIP entry ${index + 1} keeps its payload`);
	});

	const merged = harness({ records }, respond);
	const result = await generate({ collection: 'invoices', ids, output: 'merged' }, { data: merged.data, http: merged.http });

	assert.equal(result.contentType, 'application/pdf');
	assert.deepEqual([...result.bytes], [...pdfBytes('merged')]);

	const mergeCall = merged.calls.at(-1);

	assert.ok(mergeCall?.url.endsWith('/forms/pdf/pipe'), 'the last request is the merge');

	const files = mergeCall.parts.filter((part) => /^\d{4}\.pdf$/.test(part.filename));

	assert.deepEqual(files.map((part) => part.filename), ['0001.pdf', '0002.pdf', '0003.pdf']);
	files.forEach((part, index) => {
		assert.deepEqual([...part.bytes], [...pdfBytes(titles[index] ?? '')], `merge part ${index + 1} keeps its payload`);
	});

	const stages = mergeCall.parts.find((part) => part.name === 'stages');

	assert.equal(new TextDecoder().decode(stages?.bytes), JSON.stringify([{ op: 'merge' }]));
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
