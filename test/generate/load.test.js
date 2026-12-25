import test from 'node:test';
import assert from 'node:assert/strict';

import { generate } from '../../src/generate/pipeline.ts';
import { referencedFonts } from '../../src/generate/fonts.ts';
import { renderThumbnail } from '../../src/generate/thumbnail.ts';
import { loadFonts } from '../../src/generate/fonts.ts';
import { convertHtml } from '../../src/generate/gotenberg.ts';
import { emptyFonts, fakeDataPort, fakeFontTree, fakeHttp, pdfBytes } from './support.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 20; i += 1) await tick(); };

/** An engine that answers only when the test says so. */
function gatedHttp(answer) {
	const held = [];
	const state = { active: 0, peak: 0, calls: 0, open: false };
	const http = (request) => new Promise((resolve, reject) => {
		state.calls += 1;
		state.active += 1;
		state.peak = Math.max(state.peak, state.active);
		const done = () => { state.active -= 1; resolve(answer()); };
		if (state.open) return done();
		held.push(done);
		request.signal.addEventListener('abort', () => {
			state.active -= 1;
			reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
		}, { once: true });
	});

	return { http, state, release() { state.open = true; for (const done of held.splice(0)) done(); } };
}

const pdf = () => ({ status: 200, ok: true, traceId: null, bytes: pdfBytes(), message: '' });
const ids = (count) => Array.from({ length: count }, (_, i) => `r${i}`);

function deps(http, overrides = {}) {
	const records = Object.fromEntries(ids(100).map((id) => [id, { id, title: id }]));
	const data = fakeDataPort({
		templatesForCollection: [{ id: 7, html: '<h1>{{ $title }}</h1>', css: '', theme: 3 }],
		themesById: { 3: { id: 3, css: 'h1{color:red}' } },
		records,
		...overrides,
	});
	data.readRecords = async (collection, wanted) => wanted.map((id) => records[id]);

	return { data, http, fonts: emptyFonts() };
}

test('S17: conversions are limited per process, the queue is bounded and refuses with ENGINE_BUSY', async () => {
	const engine = gatedHttp(pdf);
	const outcomes = Array.from({ length: 14 }, () =>
		generate({ collection: 'invoices', ids: ids(4) }, deps(engine.http)).then(() => 'ok', (error) => error.code));

	await settle();
	assert.equal(engine.state.active, 6, 'six conversions in flight across every run');
	engine.release();
	const results = await Promise.all(outcomes);

	assert.equal(engine.state.peak, 6);
	assert.ok(results.includes('PDF_STUDIO_ENGINE_BUSY'), 'an overflowing run is refused');
	assert.ok(results.includes('ok'), 'admitted runs finish');
});

test('S17: one batch of 100 records never refuses itself', async () => {
	const http = async () => { await tick(); return pdf(); };
	const result = await generate({ collection: 'invoices', ids: ids(100) }, deps(http));

	assert.equal(result.count, 100);
});

test('S17/S18: aborted conversion waiters leave the queue', async () => {
	const engine = gatedHttp(pdf);
	const running = generate({ collection: 'invoices', ids: ids(4) }, deps(engine.http));
	const second = generate({ collection: 'invoices', ids: ids(4) }, deps(engine.http));
	await settle();

	for (let round = 0; round < 20; round += 1) {
		const controller = new AbortController();
		const queued = generate({ collection: 'invoices', ids: ids(4) }, { ...deps(engine.http), signal: controller.signal });
		await settle();
		controller.abort();
		await assert.rejects(queued, { name: 'AbortError' });
	}

	engine.release();
	await Promise.all([running, second]);
});

test('S19: an unchanged font file is read once; a changed one is read again', async () => {
	const fs = fakeFontTree({ inter: ['inter-variable.ttf'] });
	let mtimeMs = 1;
	fs.stat = async () => ({ mtimeMs, size: 3 });

	await loadFonts(fs);
	const again = await loadFonts(fs);
	assert.equal(fs.calls.read.length, 1);
	assert.equal(again[0].name, 'inter-variable.ttf');
	mtimeMs = 2;
	await loadFonts(fs);
	assert.equal(fs.calls.read.length, 2);
});

test('S19: only the families the documents name are sent', async () => {
	const tree = { inter: ['inter-variable.ttf'], lato: ['lato-bold.ttf'], 'open-sans': ['open-sans-regular.ttf'], roboto: ['roboto-regular.ttf'] };
	const sent = async (css, html = '<h1>{{ $title }}</h1>') => {
		const transport = fakeHttp();
		await generate({ collection: 'invoices', ids: ['r1'] }, {
			...deps(transport.http, {
				templatesForCollection: [{ id: 7, html, css, theme: 3 }],
				themesById: { 3: { id: 3, css: 'h1{color:red}' } },
			}),
			fonts: { fs: fakeFontTree(tree) },
		});

		return transport.calls[0].parts.map((part) => part.filename).filter((name) => name.endsWith('.ttf'));
	};

	assert.deepEqual(await sent('h1{font-family:var(--font-lato)}'), ['lato-bold.ttf']);
	assert.deepEqual(await sent('h1{font-family: Open\n  Sans}'), ['open-sans-regular.ttf']);
	assert.deepEqual(await sent('h1{font-family:"\\49nter"}'), ['inter-variable.ttf']);
	assert.deepEqual(await sent('', '<p style="font-family:ROBOTO">x</p>'), ['roboto-regular.ttf']);
	assert.deepEqual(await sent('@font-face{font-family:x;src:url("lato-bold.ttf")}'), ['lato-bold.ttf']);
	assert.deepEqual(await sent(''), []);
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

test('S22: a thumbnail is cached until the template, theme or logo changes', async () => {
	let calls = 0;
	const http = async () => { calls += 1; return { status: 200, ok: true, traceId: null, bytes: JPEG, message: '' }; };
	let css = 'h1{color:red}';
	const data = {
		async readSettings() { return { gotenberg_url: 'http://engine:3000' }; },
		async readTemplateById() { return { id: 7, html: '<h1>{{ $title }}</h1>', css: '', theme: 3 }; },
		async readThemeById() { return { id: 3, css }; },
		async readLogoById() { return { state: 'unreadable' }; },
	};

	const first = await renderThumbnail({ templateId: '7' }, { data, http });
	const second = await renderThumbnail({ templateId: '7' }, { data, http });
	assert.equal(calls, 1);
	assert.match(first.etag, /^"[0-9a-f]{64}"$/);
	assert.equal(second.etag, first.etag);
	css = 'h1{color:blue}';
	const third = await renderThumbnail({ templateId: '7' }, { data, http });
	assert.equal(calls, 2);
	assert.notEqual(third.etag, first.etag);
});

test('S26 follow-up: the transport cause reaches the logged name, not the message', async () => {
	const http = async () => { throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 10.0.0.5:3000') }); };

	await assert.rejects(
		convertHtml({ http, baseUrl: 'http://e:3000', timeoutMs: 1000, html: '<p/>', assets: [] }),
		(error) => /ECONNREFUSED/.test(error.name) && !/ECONNREFUSED|fetch failed/.test(error.message),
	);
	await assert.rejects(
		renderThumbnail({ templateId: '7' }, { http, data: {
			async readSettings() { return { gotenberg_url: 'http://engine:3000' }; },
			async readTemplateById() { return { id: 7, html: '<p>x</p>', css: '', theme: 3 }; },
			async readThemeById() { return { id: 3, css: '' }; },
			async readLogoById() { return { state: 'unreadable' }; },
		} }),
		(error) => /ECONNREFUSED/.test(error.name) && !/ECONNREFUSED/.test(error.message),
	);
});

test('S19: many unclosed comment openers in a value are scanned in one pass', { timeout: 10_000 }, () => {
	const fonts = [{ name: 'lato-bold.ttf', family: 'lato', familyName: 'Lato', bytes: new Uint8Array() }];

	assert.equal(referencedFonts(fonts, ['/*'.repeat(400_000), 'h1{font-family:Lato}']).length, 1);
	assert.equal(referencedFonts(fonts, ['/* Lato */']).length, 0);
});
