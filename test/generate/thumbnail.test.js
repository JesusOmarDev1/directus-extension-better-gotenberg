import test from 'node:test';
import assert from 'node:assert/strict';

import { engineBusy } from '../../src/generate/diagnostics.ts';
import { renderThumbnail } from '../../src/generate/thumbnail.ts';
import { compileTemplate, renderCompiledTemplate } from '../../src/render/index.ts';
import { sampleRecord } from '../../src/generate/thumbnail.ts';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const TEMPLATE = {
	id: 7,
	html: '<h1>{{ $title }}</h1>{{#each $items}}<p>{{ @item.name }}</p>{{/each}}{{#if $client}}{{ $client.city }}{{/if}}',
	header_html: '<p>HEADER {{ $secret }}</p>',
	css: '@page { size: A4; margin: 10mm; }',
	theme: 3,
};

function data(overrides = {}) {
	const reads = [];

	return {
		reads,
		async readSettings() { return { gotenberg_url: 'http://engine.internal:3000' }; },
		async readTemplateById(id) { reads.push(['template', id]); return TEMPLATE; },
		async readThemeById(id) { reads.push(['theme', id]); return { id, css: 'h1{color:red}' }; },
		async readLogoById() { return { state: 'unreadable' }; },
		async readRecords() { throw new Error('record data must never be read'); },
		async readCollectionTemplate() { throw new Error('no assignment read'); },
		...overrides,
	};
}

function engine(answer = { status: 200, ok: true, traceId: null, bytes: JPEG, message: '' }) {
	const calls = [];
	const http = async (request) => { calls.push(request); return typeof answer === 'function' ? answer(request) : answer; };

	return { calls, http };
}

test('S31: the sample record satisfies every marker without real data', () => {
	const nodes = compileTemplate(TEMPLATE.html);
	const html = renderCompiledTemplate(nodes, sampleRecord(nodes));

	assert.match(html, /<h1>title<\/h1>(<p>name<\/p>){3}city/);
});

test('S31: a readable template becomes one JPEG from the screenshot route, body only, no record read', async () => {
	const port = engine();
	const result = await renderThumbnail({ templateId: '7' }, { data: data(), http: port.http });

	assert.deepEqual(result, { bytes: JPEG, contentType: 'image/jpeg', etag: result.etag });
	assert.equal(port.calls[0].url, 'http://engine.internal:3000/forms/chromium/screenshot/html');
	const form = port.calls[0].form;
	assert.equal(form.get('format'), 'jpeg');
	assert.equal(form.get('width'), '794');
	assert.equal(form.get('height'), '1123');
	assert.equal(form.get('clip'), 'true');
	const index = await form.getAll('files')[0].text();
	assert.match(index, /<h1>title<\/h1>/);
	assert.match(index, /padding:\s*10mm/);
	assert.doesNotMatch(index, /HEADER/);
});

test('S31: a missing or unreadable template is one uniform refusal and the engine is not called', async () => {
	const port = engine();
	const failure = renderThumbnail({ templateId: '99' }, { data: data({ async readTemplateById() { return null; } }), http: port.http });

	await assert.rejects(failure, (error) => error.code === 'PDF_STUDIO_INVALID_CONFIGURATION' && !/99/.test(error.message));
	assert.equal(port.calls.length, 0);
});

test('S31: an unreadable theme and remote references are refused before the engine', async () => {
	const port = engine();

	await assert.rejects(
		renderThumbnail({ templateId: '7' }, { data: data({ async readThemeById() { return null; } }), http: port.http }),
		{ code: 'PDF_STUDIO_THEME_UNAVAILABLE' },
	);
	await assert.rejects(
		renderThumbnail({ templateId: '7' }, {
			data: data({ async readTemplateById() { return { ...TEMPLATE, html: '<img src="http://evil.test/a.png">' }; } }),
			http: port.http,
		}),
		{ code: 'PDF_STUDIO_REMOTE_RESOURCE' },
	);
	assert.equal(port.calls.length, 0);
});

test('S31: engine and settings failures carry no engine text and no configuration', async () => {
	const cases = [
		[data(), engine({ status: 400, ok: false, traceId: 'T1', bytes: new Uint8Array(), message: 'chromium stack secret' }), 'PDF_STUDIO_ENGINE_FAILED'],
		[data(), engine(() => { throw new Error('connect ECONNREFUSED engine.internal'); }), 'PDF_STUDIO_ENGINE_FAILED'],
		[data(), engine({ status: 429, ok: false, traceId: null, bytes: new Uint8Array(), message: 'x' }), 'PDF_STUDIO_ENGINE_BUSY'],
		[data({ async readSettings() { return { gotenberg_url: 'ftp://secret.host' }; } }), engine(), 'PDF_STUDIO_SETTINGS_INVALID'],
	];

	for (const [port, gotenberg, code] of cases) {
		await assert.rejects(renderThumbnail({ templateId: '7' }, { data: port, http: gotenberg.http }), (error) => {
			assert.equal(error.code, code);
			assert.doesNotMatch(error.message, /secret|internal|chromium stack|ftp|ECONN|T1/);
			return true;
		});
	}
});

test('S31: at most two screenshots run at once and the queue is capped', async () => {
	let running = 0;
	let peak = 0;
	const release = [];
	const http = async () => {
		running += 1;
		peak = Math.max(peak, running);
		await new Promise((resolve) => release.push(resolve));
		running -= 1;
		return { status: 200, ok: true, traceId: null, bytes: JPEG, message: '' };
	};
	const runs = Array.from({ length: 40 }, () => renderThumbnail({ templateId: '7' }, { data: data(), http }).then(() => 'ok', (error) => {
		// A full queue keeps its own message; it is not rewritten as an unavailable thumbnail.
		assert.equal(error.message, engineBusy('any').message);
		return error.code;
	}));
	let done = false;
	const all = Promise.all(runs).then((results) => { done = true; return results; });

	while (!done) {
		await new Promise((resolve) => setImmediate(resolve));
		release.shift()?.();
	}

	const results = await all;
	assert.equal(peak, 2);
	assert.equal(results.filter((value) => value === 'ok').length, 34);
	assert.equal(results.filter((value) => value === 'PDF_STUDIO_ENGINE_BUSY').length, 6);
});
