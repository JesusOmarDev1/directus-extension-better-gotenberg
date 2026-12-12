import test from 'node:test';
import assert from 'node:assert/strict';

import { mountEndpoint } from '../../src/endpoint/index.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { runFlowOperation } from '../../src/operation/handler.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { fakeDataPort, fakeHttp, settings } from '../generate/support.js';

/**
 * S11: the requester's locale reaches the generation diagnostics.
 *
 * The locale is decided per entry — the operation option for a Flow, the
 * `Directus-Locale` header for the endpoint — and only then threaded into the shared
 * pipeline. Codes never change; only the message language does.
 */

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: null, theme: null };

function dataFor(config = {}) {
	return fakeDataPort({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1', title: 'Uno' }], ...config });
}

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

test('S11: an absent or unknown locale keeps the English diagnostics', async () => {
	const capped = () => dataFor({ settings: settings({ batch_size: 1 }), records: [{ id: 'r1' }, { id: 'r2' }] });

	const absent = await rejection(() => generate({ collection: 'invoices', ids: ['r1', 'r2'] }, { data: capped(), http: fakeHttp().http }));

	assert.equal(absent.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
	assert.match(absent.message, /This run selected 2 records/);

	const unknown = await rejection(() =>
		generate({ collection: 'invoices', ids: ['r1', 'r2'], locale: 'fr-FR' }, { data: capped(), http: fakeHttp().http }),
	);

	assert.equal(unknown.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
	assert.equal(unknown.message, absent.message, 'an unsupported locale never changes the wording');
});

test('S11: es-MX reaches the generation diagnostics and the codes stay unchanged', async () => {
	const cases = [
		{
			code: 'PDF_STUDIO_NO_RECORDS',
			run: () => generate({ collection: 'invoices', ids: [], locale: 'es-MX' }, { data: dataFor(), http: fakeHttp().http }),
			spanish: /no tiene ids de registros/,
		},
		{
			code: 'PDF_STUDIO_BATCH_TOO_LARGE',
			run: () =>
				generate(
					{ collection: 'invoices', ids: ['r1', 'r2', 'r3'], locale: 'es-MX' },
					{ data: dataFor({ settings: settings({ batch_size: 2 }), records: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] }), http: fakeHttp().http },
				),
			spanish: /Esta ejecución seleccionó 3 registros/,
		},
		{
			code: 'PDF_STUDIO_THEME_UNAVAILABLE',
			run: () => generate({ collection: 'invoices', ids: ['r1'], locale: 'es-MX' }, { data: dataFor(), http: fakeHttp().http }),
			spanish: /pdf_templates\.theme está vacío/,
		},
		{
			code: 'PDF_STUDIO_TEMPLATE_INVALID',
			run: () =>
				generate(
					{ collection: 'invoices', ids: ['r1'], locale: 'es-MX' },
					{
						data: fakeDataPort({
							templatesForCollection: [{ ...TEMPLATE, html: '   ' }],
							records: [{ id: 'r1', title: 'Uno' }],
						}),
						http: fakeHttp().http,
					},
				),
			spanish: /pdf_templates\.7\.html está vacío/,
		},
	];

	for (const { code, run, spanish } of cases) {
		const error = await rejection(run);

		assert.equal(error.code, code, code);
		assert.match(error.message, spanish, code);
		assert.doesNotMatch(error.message, /pdf_templates\.theme is empty|This run|is empty\. A template needs/, code);
	}
});

test('S11: es-MX messages interpolate their named parameters', async () => {
	const error = await rejection(() =>
		generate(
			{ collection: 'invoices', ids: ['r1', 'r2', 'r3'], locale: 'es-MX' },
			{ data: dataFor({ settings: settings({ batch_size: 2 }), records: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] }), http: fakeHttp().http },
		),
	);

	assert.match(error.message, /3 registros/, 'the selected count');
	assert.match(error.message, /permite 2/, 'the configured maximum');
});

test('S11: the operation locale option reaches the diagnostics the operation raises itself', async () => {
	resetReadiness();
	markReady();

	const data = dataFor();
	const files = { async openRunFolder() { return 'folder'; }, async upload() { return 'file'; } };

	const empty = await rejection(() =>
		runFlowOperation({ collection: 'invoices', ids: [], locale: 'es-MX' }, {}, { data, http: fakeHttp().http, files }),
	);

	assert.equal(empty.code, 'PDF_STUDIO_NO_RECORDS');
	assert.match(empty.message, /no tiene ids de registros/);
	assert.equal(data.calls.settings, 0, 'the option is invalid before any read');

	const capped = await rejection(() =>
		runFlowOperation(
			{ collection: 'invoices', ids: ['r1', 'r2'], locale: 'es-MX' },
			{},
			{ data: dataFor({ settings: settings({ batch_size: 1 }), records: [{ id: 'r1' }, { id: 'r2' }] }), http: fakeHttp().http, files },
		),
	);

	assert.equal(capped.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
	assert.match(capped.message, /tamaño del lote/, 'the option reaches the shared pipeline too');
});

test('S11: the operation default locale stays en-US when the option is absent', async () => {
	resetReadiness();
	markReady();

	const error = await rejection(() =>
		runFlowOperation({ collection: 'invoices', ids: [] }, {}, { data: dataFor(), http: fakeHttp().http, files: {} }),
	);

	assert.equal(error.code, 'PDF_STUDIO_NO_RECORDS');
	assert.match(error.message, /This run has no record ids/);
});

/** A router that keeps the registered handlers instead of matching requests. */
function fakeRouter() {
	const routes = new Map();

	return {
		routes,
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
			res.headersSent = true;
		},
	};

	return res;
}

/** A host whose `ItemsService` answers from memory, enough to reach the pipeline. */
function fakeHost({ settingsRow = settings(), templates = [TEMPLATE], records = { r1: { title: 'Uno' }, r2: { title: 'Dos' } } } = {}) {
	class ItemsService {
		constructor(collection) {
			this.collection = collection;
		}

		async readByQuery(query) {
			if (this.collection === 'pdf_settings') return [settingsRow];
			if (this.collection === 'pdf_templates') return templates.filter((row) => row.collection === query?.filter?.collection?._eq);

			return [];
		}

		async readOne(key) {
			if (this.collection === 'pdf_templates') return templates.find((row) => String(row.id) === String(key)) ?? null;

			return null;
		}

		async readMany(keys) {
			return keys.filter((key) => key in records).map((key) => ({ id: key, ...records[key] }));
		}
	}

	return {
		services: { ItemsService },
		database: {},
		getSchema: async () => ({ collections: { invoices: { primary: 'id' } } }),
		logger: { error() {} },
	};
}

async function endpointCall({ path = '/document/:collection/:id', headers, params = { collection: 'invoices', id: 'r1' }, query = {}, host } = {}) {
	const router = fakeRouter();

	mountEndpoint(router, host ?? fakeHost(), { http: fakeHttp().http });

	const handler = router.routes.get(path);

	assert.equal(typeof handler, 'function', `${path} is registered`);

	const res = fakeResponse();

	await handler({ params, query, headers, accountability: { user: 'u1', admin: false } }, res);

	return res;
}

test('S11: the endpoint Directus-Locale header reaches the readiness message, and its absence falls back to en-US', async () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	const spanish = await endpointCall({ headers: { 'directus-locale': 'es-MX' }, host: {} });

	assert.equal(spanish.statusCode, 503);
	assert.match(JSON.parse(spanish.body).errors[0].message, /todavía no está disponible/);
	assert.equal(JSON.parse(spanish.body).errors[0].extensions.code, 'PDF_STUDIO_NOT_READY');

	const english = await endpointCall({ host: {} });

	assert.equal(english.statusCode, 503);
	assert.match(JSON.parse(english.body).errors[0].message, /not available on this instance yet/);

	const unknown = await endpointCall({ headers: { 'directus-locale': 'fr-FR' }, host: {} });

	assert.equal(unknown.statusCode, 503);
	assert.match(JSON.parse(unknown.body).errors[0].message, /not available on this instance yet/);
});

test('S11: the endpoint Directus-Locale header reaches a generation diagnostic', async () => {
	resetReadiness();
	markReady();

	const res = await endpointCall({
		path: '/document/:collection',
		params: { collection: 'invoices' },
		query: { id: ['r1', 'r2'] },
		headers: { 'directus-locale': 'es-MX' },
		host: fakeHost({ settingsRow: settings({ batch_size: 1 }) }),
	});

	assert.equal(res.statusCode, 413);
	assert.equal(JSON.parse(res.body).errors[0].extensions.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
	assert.match(JSON.parse(res.body).errors[0].message, /Esta ejecución seleccionó 2 registros/);
});
