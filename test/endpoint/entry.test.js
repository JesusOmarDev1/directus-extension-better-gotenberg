import test from 'node:test';
import assert from 'node:assert/strict';

import endpoint, { mountEndpoint } from '../../src/endpoint/index.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { emptyFonts, fakeHttp, pdfBytes } from '../generate/support.js';

const ROUTES = ['/preview/:collection/:id', '/document/:collection/:id', '/document/:collection'];

const ACCOUNTABILITY = { user: 'u1', role: 'editor', admin: false };

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: 'h1{color:red}', theme: 3 };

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

/** The pieces of an express response this endpoint uses. */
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

/**
 * A host context whose `ItemsService` answers from memory and records every
 * construction, so a test can see which collection was read with which accountability.
 */
function fakeHost(config = {}) {
	const created = [];
	const readOneCalls = [];
	const logged = [];

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
			created.push({ collection, options });
		}

		async readByQuery(query) {
			if (this.collection === 'pdf_settings') {
				// A stock instance grants pdf_settings to administrators only, so an
				// accountability-scoped read is refused exactly as Directus refuses it.
				if (config.settingsRequiresSystem === true && this.options.accountability !== null) {
					throw new Error('You don\'t have permission to access collection "pdf_settings" or it does not exist.');
				}

				return [
					{
						gotenberg_url: 'http://gotenberg:3000',
						filename_prefix: 'acme-',
						batch_size: null,
						timeout_seconds: null,
						...config.settings,
					},
				];
			}

			if (this.collection === 'pdf_templates') {
				return (config.templates ?? []).filter((row) => row.collection === query?.filter?.collection?._eq);
			}

			return [];
		}

		async readOne(key) {
			readOneCalls.push(`${this.collection}:${String(key)}`);

			if (this.collection === 'pdf_templates') return (config.templatesById ?? {})[String(key)] ?? null;
			if (this.collection === 'pdf_themes') return (config.themesById ?? { 3: { id: 3, name: 'Professional', css: '' } })[String(key)] ?? null;

			return null;
		}

		async readMany(keys) {
			const records = config.records ?? { r1: { title: 'Uno' } };

			return keys.filter((key) => key in records).map((key) => ({ id: key, ...records[key] }));
		}
	}

	return {
		created,
		readOneCalls,
		logged,
		context: {
			services: { ItemsService },
			database: { client: 'pg' },
			getSchema: async () => ({ collections: { invoices: { primary: 'id' } } }),
			logger: {
				error(message) {
					logged.push(message);
				},
			},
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

function request({ params = {}, query = {}, accountability = ACCOUNTABILITY } = {}) {
	return { params, query, accountability };
}

test('S1: the endpoint keeps its id and mounts one route per delivery shape', () => {
	assert.equal(endpoint.id, 'pdf-studio');
	assert.equal(typeof endpoint.handler, 'function');

	const router = fakeRouter();

	endpoint.handler(router, fakeHost().context);

	assert.deepEqual([...router.routes.keys()], ROUTES);
});

test('S3: an unready schema answers a neutral diagnostic to a normal requester, reading nothing', async () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	const host = fakeHost();
	const router = fakeRouter();

	endpoint.handler(router, host.context);

	for (const path of ROUTES) {
		const res = await call(
			router,
			path,
			request({ params: { collection: 'invoices', id: 'r1' }, query: { id: 'r1' } }),
		);

		const body = JSON.parse(res.body);

		assert.equal(res.statusCode, 503, path);
		assert.match(res.headers['content-type'], /^application\/json/);
		assert.equal(body.errors[0].extensions.code, 'PDF_STUDIO_NOT_READY');
		assert.match(body.errors[0].message, /not available/);
		assert.match(body.errors[0].message, /administrator/, 'the caller is told who can fix it');
		assert.doesNotMatch(
			res.body,
			/pdf_templates|input-code|interface|pdf_settings|conflict/i,
			`${path} never carries the initialization detail`,
		);
		assert.doesNotMatch(res.body, /\n\s+at /, 'no stack trace reaches the requester');
	}

	assert.deepEqual(host.created, [], 'nothing is read while the gate is closed');
	assert.equal(
		host.logged.filter((line) => /input-code/.test(line)).length,
		ROUTES.length,
		'the exact conflict is logged for every refused request, even when it is hidden',
	);
});

test('S7: an administrator gets the exact conflict detail, because they can fix it', async () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	const host = fakeHost();
	const router = fakeRouter();

	endpoint.handler(router, host.context);

	const res = await call(
		router,
		'/document/:collection/:id',
		request({
			params: { collection: 'invoices', id: 'r1' },
			accountability: { ...ACCOUNTABILITY, admin: true },
		}),
	);

	assert.equal(res.statusCode, 503);
	assert.match(JSON.parse(res.body).errors[0].message, /pdf_templates\.html: expected interface "input-code"/);
	assert.ok(host.logged.some((line) => /input-code/.test(line)), 'the detail is logged for an administrator too');
	assert.deepEqual(host.created, [], 'nothing is read while the gate is closed');
});

test('S6/S7: the preview answers text/html, reads with the request accountability and never touches Files', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();

	endpoint.handler(router, host.context);

	const res = await call(router, '/preview/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 200);
	assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
	assert.equal(res.headers['content-length'], String(Buffer.byteLength(res.body, 'utf8')));
	assert.match(res.headers['content-security-policy'], /default-src 'none'/);
	assert.equal(res.headers['x-content-type-options'], 'nosniff');
	assert.match(res.body, /<h1>Uno<\/h1>/);

	assert.ok(host.created.length > 0);
	assert.ok(
		host.created.every((entry) => entry.options.accountability === ACCOUNTABILITY),
		'every read carries the authenticated request accountability',
	);
	assert.ok(
		host.created.every((entry) => entry.collection !== 'directus_files'),
		'the endpoint never writes to Directus Files',
	);
});

test('S6: one record streams one PDF, with the content type and download name the naming module builds', async () => {
	resetReadiness();
	markReady();

	const transport = fakeHttp();
	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	const res = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 200);
	assert.equal(res.headers['content-type'], 'application/pdf');
	assert.equal(res.headers['content-disposition'], 'attachment; filename="acme-Uno.pdf"; filename*=UTF-8\'\'acme-Uno.pdf');
	assert.equal(res.headers['content-length'], String(pdfBytes('out').byteLength));
	assert.deepEqual([...res.body], [...pdfBytes('out')], 'the body is the generated document and nothing else');
	assert.equal(transport.calls.length, 1);
	assert.ok(
		host.created.every((entry) => entry.collection !== 'directus_files'),
		'nothing is persisted',
	);
});

test('S7: an editor without pdf_settings access can still generate and stream a PDF', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [{ id: 11, collection: 'pdf_probe', html: '<h1>{{ $title }}</h1>', css: null, theme: 3 }],
		records: { 1: { title: 'Probe' } },
		settingsRequiresSystem: true,
	});
	const transport = fakeHttp();
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	const res = await call(
		router,
		'/document/:collection/:id',
		request({
			params: { collection: 'pdf_probe', id: '1' },
			accountability: { user: 'u2', role: 'editor', admin: false },
		}),
	);

	assert.equal(res.statusCode, 200, 'the editor path does not need pdf_settings access');
	assert.equal(res.headers['content-type'], 'application/pdf');
	assert.match(res.headers['content-disposition'], /filename="acme-Probe\.pdf"/);
	assert.deepEqual([...res.body], [...pdfBytes('out')]);
	assert.equal(transport.calls.length, 1);
});

test('S7: settings are read as system while every user data read keeps the request accountability', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [{ ...TEMPLATE, theme: 3 }],
		themesById: { 3: { id: 3, name: 'Professional', css: 'body{font-family:serif}' } },
	});
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const res = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 200);

	const created = (collection) => host.created.filter((entry) => entry.collection === collection);

	assert.ok(created('pdf_settings').length > 0, 'the settings singleton is read once');
	assert.ok(
		created('pdf_settings').every((entry) => entry.options.accountability === null),
		'pdf_settings is the one privileged read: operational configuration, not user data',
	);

	for (const collection of ['pdf_templates', 'pdf_themes', 'invoices']) {
		assert.ok(created(collection).length > 0, `${collection} is read`);
		assert.ok(
			created(collection).every((entry) => entry.options.accountability === ACCOUNTABILITY),
			`${collection} is read with the request accountability`,
		);
	}

	assert.ok(
		host.created.every((entry) => entry.collection !== 'directus_files'),
		'nothing is persisted',
	);
});

test('S6/S7: a failure body never carries a settings value', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [TEMPLATE],
		settings: {
			gotenberg_url: 'http://gotenberg.internal:3999',
			filename_prefix: 'confidential-',
			timeout_seconds: 7,
		},
		settingsRequiresSystem: true,
	});
	const transport = fakeHttp(() => ({ status: 424, ok: false, traceId: 'trace-7', message: 'engine refused' }));
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	const res = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 502);
	assert.match(res.body, /PDF_STUDIO_ENGINE_FAILED/);
	assert.match(res.body, /trace id: trace-7/);
	assert.doesNotMatch(res.body, /gotenberg\.internal|3999|confidential-/, 'no settings value reaches the caller');
});

test('S6: a selection streams one ZIP, from a repeated id and from a comma separated list', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [TEMPLATE],
		records: { r1: { title: 'Uno' }, r2: { title: 'Dos' } },
	});

	for (const query of [{ id: ['r1', 'r2'] }, { id: 'r1,r2' }]) {
		const transport = fakeHttp();
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

		const res = await call(router, '/document/:collection', request({ params: { collection: 'invoices' }, query }));

		assert.equal(res.statusCode, 200);
		assert.equal(res.headers['content-type'], 'application/zip');
		assert.match(res.headers['content-disposition'], /filename="acme-2-documents\.zip"/);
		assert.equal(transport.calls.length, 2, 'one conversion per record');
	}
});

test('S2/S6: the template query parameter selects the template and reads its required theme', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templatesById: { 9: TEMPLATE } });
	const transport = fakeHttp();
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	await call(
		router,
		'/document/:collection/:id',
		request({ params: { collection: 'invoices', id: 'r1' }, query: { template: '9' } }),
	);

	assert.deepEqual(host.readOneCalls, ['pdf_templates:9', 'pdf_themes:3']);
});

test('S6: a generation failure answers a neutral error and never a half written document', async () => {
	resetReadiness();
	markReady();

	const transport = fakeHttp(() => ({ status: 500, ok: false, traceId: 'trace-9', message: 'chromium exploded' }));
	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	const res = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 502);
	assert.match(res.headers['content-type'], /^application\/json/);
	assert.equal(res.headers['content-disposition'], undefined, 'a failed run never claims a filename');
	assert.match(res.body, /PDF_STUDIO_ENGINE_FAILED/);
	assert.match(res.body, /trace id: trace-9/);
	assert.doesNotMatch(res.body, /Uno/, 'no field value reaches the diagnostic');
	assert.equal(res.destroyed, false);
});

test('S7: a request without an identity is refused before any read, so no system read is possible', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	for (const accountability of [null, 'absent']) {
		const request_ = { params: { collection: 'invoices', id: 'r1' }, query: {} };

		if (accountability !== 'absent') request_.accountability = accountability;

		const res = await call(router, '/preview/:collection/:id', request_);

		assert.equal(res.statusCode, 401, String(accountability));
		assert.match(res.body, /PDF_STUDIO_UNIDENTIFIED_REQUEST/);
	}

	assert.deepEqual(host.created, [], 'no service is built without an accountability');
});
