import test from 'node:test';
import assert from 'node:assert/strict';

import { mountEndpoint } from '../../src/endpoint/index.ts';
import { PREVIEW_CONTENT_POLICY } from '../../src/endpoint/handler.ts';
import { markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { PNG_BASE64, PNG_BYTES, decoder, emptyFonts, fakeHttp, settings } from '../generate/support.js';

const LOGO_ID = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';
const ACCOUNTABILITY = { user: 'u1', role: 'editor', admin: false };
const LOGO_URI = `data:image/png;base64,${PNG_BASE64}`;
const TEMPLATE = {
	pdf_password_field: null,
	id: 7,
	html: '<p class="brand">{{logo}}</p><h1>{{ $title }}</h1>',
	header_html: null,
	footer_html: null,
	css: 'h1{}',
	theme: 3,
	logo: LOGO_ID,
};

function fakeRouter() {
	const routes = new Map();

	return {
		routes,
		all() {},
		get(path, handler) {
			routes.set(path, handler);
		},
	};
}

function fakeResponse() {
	const res = {
		statusCode: 200,
		headers: {},
		body: undefined,
		headersSent: false,
		destroyed: false,
		status(code) {
			res.statusCode = code;

			return res;
		},
		setHeader(name, value) {
			res.headers[name.toLowerCase()] = value;

			return res;
		},
		end(body) {
			res.headersSent = true;
			res.body = body;

			return res;
		},
		destroy() {
			res.destroyed = true;
		},
	};

	return res;
}

function fakeStream(bytes, { fail = false } = {}) {
	const state = { destroyed: 0, yielded: 0 };

	const stream = {
		async *[Symbol.asyncIterator]() {
			state.yielded += 1;
			if (fail) throw new Error('storage read failed');
			yield bytes;
		},
		destroy() {
			state.destroyed += 1;
		},
	};

	return { stream, state };
}

function fakeHost({ template = TEMPLATE, assets = {}, records = { r1: { title: 'Uno' }, r2: { title: 'Dos' } } } = {}) {
	const created = [];
	const assetReads = [];
	const recordReads = [];
	const streams = [];

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
			created.push({ service: 'ItemsService', collection, options });
		}

		async readByQuery() {
			if (this.collection === 'pdf_settings') return [settings()];

			return [];
		}

		async readOne(key) {
			if (this.collection === 'pdf_templates') return String(key) === String(template.id) ? template : null;
			if (this.collection === 'pdf_themes') return { id: 3, name: 'Test', css: '' };

			return null;
		}

		async readMany(keys) {
			recordReads.push({ collection: this.collection, keys: [...keys] });

			return keys.filter((key) => key in records).map((key) => ({ id: key, ...records[key] }));
		}
	}

	class CollectionsService {
		constructor(options) {
			this.options = options;
			created.push({ service: 'CollectionsService', collection: 'directus_collections', options });
		}

		async readOne() {
			return { meta: { pdf_studio_template_ref: { key: template.id, collection: 'pdf_templates' } } };
		}
	}

	class AssetsService {
		constructor(options) {
			this.options = options;
			created.push({ service: 'AssetsService', collection: 'directus_files', options });
		}

		async getAsset(id) {
			assetReads.push({ id: String(id), accountability: this.options.accountability });
			const entry = assets[String(id)];

			if (entry === undefined) throw new Error('Forbidden');
			if (entry instanceof Error) throw entry;

			const { stream, state } = fakeStream(entry.bytes ?? PNG_BYTES, { fail: entry.fail });

			streams.push(state);

			return { stream, file: { type: entry.type ?? 'image/png' }, stat: { size: entry.bytes?.length ?? PNG_BYTES.length } };
		}
	}

	return {
		created,
		assetReads,
		recordReads,
		streams,
		context: {
			services: { ItemsService, CollectionsService, AssetsService },
			database: { client: 'pg' },
			getSchema: async () => ({ collections: { invoices: { primary: 'id' }, pdf_settings: { primary: 'id' } }, relations: [] }),
			logger: { error() {} },
		},
	};
}

async function call(router, path, request) {
	const handler = router.routes.get(path);

	assert.equal(typeof handler, 'function', `${path} is registered`);

	const res = fakeResponse();

	await handler(request, res);

	return res;
}

function request({ params = { collection: 'invoices', id: 'r1' }, query = {}, accountability = ACCOUNTABILITY, headers } = {}) {
	return { params, query, accountability, headers };
}

function filePart(parts, name) {
	return parts.find((part) => part.filename === name);
}

function htmlOf(callRecord) {
	return decoder.decode(filePart(callRecord.parts, 'index.html').bytes);
}

test('S2/S6: the HTML preview embeds the requester-accountable logo data URI and keeps the preview CSP', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ assets: { [LOGO_ID]: { state: 'ok', bytes: PNG_BYTES, type: 'image/png' } } });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const res = await call(router, '/preview/:collection/:id', request());

	assert.equal(res.statusCode, 200);
	assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
	assert.equal(res.headers['content-security-policy'], PREVIEW_CONTENT_POLICY);
	assert.match(res.headers['content-security-policy'], /default-src 'none'/);
	assert.match(res.headers['content-security-policy'], /img-src data:/);
	assert.match(res.body, new RegExp(`<img class="pdf-logo" src="${LOGO_URI.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" alt="">`));
	assert.match(res.body, /<h1>Uno<\/h1>/);
	assert.equal(res.body.includes(LOGO_ID), false, 'the configured file id never appears in the document');
	assert.equal(res.body.includes('/assets/'), false, 'no public asset URL is embedded');
	assert.equal(host.assetReads.length, 1, 'the preview reads the configured logo once');
	assert.equal(host.assetReads[0].id, LOGO_ID);
	assert.equal(host.assetReads[0].accountability, ACCOUNTABILITY, 'the logo read carries the request accountability');
	assert.equal(host.streams.length, 1);
	assert.equal(host.streams[0].destroyed, 1, 'the asset stream is closed');
	assert.equal(host.created.some((entry) => entry.collection === 'directus_files' && entry.service === 'ItemsService'), false);
});

test('S2/S6: single PDF, ZIP and merged PDF each read the logo once under requester accountability', async () => {
	resetReadiness();
	markReady();

	const scenarios = [
		{
			label: 'single PDF',
			path: '/document/:collection/:id',
			params: { collection: 'invoices', id: 'r1' },
			query: {},
			expectType: 'application/pdf',
			expectConversions: 1,
		},
		{
			label: 'ZIP',
			path: '/document/:collection',
			params: { collection: 'invoices' },
			query: { id: ['r1', 'r2'] },
			expectType: 'application/zip',
			expectConversions: 2,
		},
		{
			label: 'merged PDF',
			path: '/document/:collection',
			params: { collection: 'invoices' },
			query: { id: 'r1,r2', output: 'merged' },
			expectType: 'application/pdf',
			expectConversions: 3,
		},
	];

	for (const scenario of scenarios) {
		const host = fakeHost({ assets: { [LOGO_ID]: { state: 'ok', bytes: PNG_BYTES, type: 'image/png' } } });
		const transport = fakeHttp();
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

		const res = await call(router, scenario.path, request({ params: scenario.params, query: scenario.query }));

		assert.equal(res.statusCode, 200, scenario.label);
		assert.equal(res.headers['content-type'], scenario.expectType, scenario.label);
		assert.equal(transport.calls.length, scenario.expectConversions, scenario.label);
		assert.equal(host.assetReads.length, 1, `${scenario.label}: one logo read per request`);
		assert.equal(host.assetReads[0].id, LOGO_ID, scenario.label);
		assert.equal(host.assetReads[0].accountability, ACCOUNTABILITY, `${scenario.label}: requester accountability`);
		assert.equal(host.streams.length, 1, scenario.label);
		assert.equal(host.streams[0].destroyed, 1, `${scenario.label}: stream closed`);
		assert.ok(
			host.created
				.filter((entry) => entry.service === 'AssetsService')
				.every((entry) => entry.options.accountability !== null && entry.options.accountability !== undefined),
			`${scenario.label}: never a system logo read`,
		);

		const conversions = transport.calls.filter((callRecord) => callRecord.url.endsWith('/forms/chromium/convert/html'));

		assert.equal(conversions.length, scenario.label === 'merged PDF' ? 2 : scenario.expectConversions, scenario.label);
		assert.ok(conversions.every((callRecord) => htmlOf(callRecord).includes(`<img class="pdf-logo" src="${LOGO_URI}" alt="">`)), scenario.label);
	}
});

test('S2/S7: a missing or unreadable logo fails every route with a localized configuration diagnostic before reading records', async () => {
	resetReadiness();
	markReady();

	const routes = [
		{ path: '/preview/:collection/:id', params: { collection: 'invoices', id: 'r1' }, query: {} },
		{ path: '/document/:collection/:id', params: { collection: 'invoices', id: 'r1' }, query: {} },
		{ path: '/document/:collection', params: { collection: 'invoices' }, query: { id: 'r1' } },
	];

	for (const { path, params, query } of routes) {
		const host = fakeHost({ assets: {} });
		const transport = fakeHttp();
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

		const english = await call(router, path, request({ params, query }));

		assert.equal(english.statusCode, 500, path);
		assert.equal(JSON.parse(english.body).errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION', path);
		assert.match(JSON.parse(english.body).errors[0].message, /pdf_templates\.logo was not found or is not readable/, path);
		assert.equal(JSON.parse(english.body).errors[0].message.includes(LOGO_ID), false, path);
		assert.deepEqual(host.recordReads, [], `${path}: no record is read for an unreadable logo`);
		assert.equal(host.assetReads.length, 1, `${path}: the configured asset is checked once`);
		assert.equal(host.assetReads[0].accountability, ACCOUNTABILITY, path);
		assert.equal(transport.calls.length, 0, `${path}: nothing reaches the engine`);

		const spanishHost = fakeHost({ assets: {} });
		const spanishRouter = fakeRouter();

		mountEndpoint(spanishRouter, spanishHost.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const spanish = await call(
			spanishRouter,
			path,
			request({ params, query, headers: { 'directus-locale': 'es-MX' } }),
		);

		assert.equal(JSON.parse(spanish.body).errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION', path);
		assert.match(JSON.parse(spanish.body).errors[0].message, /El logo asignado en pdf_templates\.logo no se encontró o no es legible/, path);
		assert.deepEqual(spanishHost.recordReads, [], path);
	}
});

test('S2: the logo is validated even when the template has no marker, and invalid bytes are refused', async () => {
	resetReadiness();
	markReady();

	const withoutMarker = fakeHost({
		template: { ...TEMPLATE, html: '<h1>{{ $title }}</h1>' },
		assets: { [LOGO_ID]: { state: 'ok', bytes: PNG_BYTES, type: 'image/png' } },
	});
	const goodRouter = fakeRouter();

	mountEndpoint(goodRouter, withoutMarker.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const preview = await call(goodRouter, '/preview/:collection/:id', request());

	assert.equal(preview.statusCode, 200);
	assert.equal(withoutMarker.assetReads.length, 1, 'a configured logo is validated once without a marker');
	assert.doesNotMatch(preview.body, /pdf-logo/, 'no logo markup is added when the marker is absent');

	const invalid = fakeHost({
		template: { ...TEMPLATE, html: '<h1>{{ $title }}</h1>' },
		assets: { [LOGO_ID]: { state: 'ok', bytes: UTF8_SCRIPT, type: 'image/png' } },
	});
	const invalidRouter = fakeRouter();

	mountEndpoint(invalidRouter, invalid.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const refused = await call(invalidRouter, '/document/:collection/:id', request());

	assert.equal(refused.statusCode, 500);
	assert.equal(JSON.parse(refused.body).errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.match(JSON.parse(refused.body).errors[0].message, /not a usable PNG or JPEG image/);
	assert.deepEqual(invalid.recordReads, [], 'invalid logo bytes stop the run before any record is read');
});

test('S7: a request without accountability is refused before any logo read', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ assets: { [LOGO_ID]: { state: 'ok', bytes: PNG_BYTES, type: 'image/png' } } });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const missing = { params: { collection: 'invoices', id: 'r1' }, query: {} };

	for (const request_ of [{ ...missing, accountability: null }, missing]) {
		const res = await call(router, '/preview/:collection/:id', request_);

		assert.equal(res.statusCode, 401);
		assert.match(res.body, /PDF_STUDIO_UNIDENTIFIED_REQUEST/);
	}

	assert.deepEqual(host.created, [], 'no service is built without an accountability');
	assert.deepEqual(host.assetReads, [], 'no asset is read without an accountability');
});

const UTF8_SCRIPT = new TextEncoder().encode('<script>alert(1)</script>');
