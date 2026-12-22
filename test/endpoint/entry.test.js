import test from 'node:test';
import assert from 'node:assert/strict';

import endpoint, { mountEndpoint } from '../../src/endpoint/index.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { emptyFonts, fakeHttp, pdfBytes } from '../generate/support.js';

const ROUTES = ['/preview/:collection/:id', '/document/:collection/:id', '/document/:collection'];

const ACCOUNTABILITY = { user: 'u1', role: 'editor', admin: false };

const TEMPLATE = { id: 7, html: '<h1>{{ $title }}</h1>', css: 'h1{color:red}', theme: 3 };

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
	const collectionReads = [];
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
				return config.templates ?? [];
			}

			return [];
		}

		async readOne(key) {
			readOneCalls.push(`${this.collection}:${String(key)}`);

			if (this.collection === 'pdf_templates') {
				const listed = (config.templates ?? []).find((row) => String(row.id) === String(key));

				return (config.templatesById ?? {})[String(key)] ?? listed ?? null;
			}

			if (this.collection === 'pdf_themes') return (config.themesById ?? { 3: { id: 3, name: 'Professional', css: '' } })[String(key)] ?? null;

			return null;
		}

		async readMany(keys) {
			const records = config.records ?? { r1: { title: 'Uno' } };

			return keys.filter((key) => key in records).map((key) => ({ id: key, ...records[key] }));
		}
	}

	/** The native collection configuration: `meta.pdf_studio_template` is read here (S1, S2). */
	class CollectionsService {
		constructor(options) {
			this.options = options;
			created.push({ collection: 'directus_collections', options });
		}

		async readOne(collection) {
			collectionReads.push(collection);

			// A stock instance grants `directus_collections` to app-access roles only, so a
			// caller-scoped read is refused exactly as Directus refuses it.
			if (config.collectionConfigRequiresSystem === true && this.options.accountability !== null) {
				throw new Error('You don\'t have permission to access collection "directus_collections" or it does not exist.');
			}

			if (config.collectionConfigUnreadable === true) {
				throw new Error('You don\'t have permission to access this collection.');
			}

			const note = 'Internal collection note';

			if (config.assignedTemplate !== undefined) {
				return { collection, meta: { pdf_studio_template: config.assignedTemplate, note } };
			}

			const first = (config.templates ?? [])[0];

			return { collection, meta: { pdf_studio_template: first === undefined ? null : first.id, note } };
		}
	}

	return {
		created,
		readOneCalls,
		collectionReads,
		logged,
		context: {
			services: { ItemsService, CollectionsService },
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
		host.created
			.filter((entry) => entry.collection !== 'directus_collections')
			.every((entry) => entry.options.accountability === ACCOUNTABILITY),
		'every user data read carries the authenticated request accountability',
	);
	assert.ok(
		host.created
			.filter((entry) => entry.collection === 'directus_collections')
			.every((entry) => entry.options.accountability === null),
		'the assignment lookup is system-scoped configuration',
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

test('S7: settings and the assignment are read as system while every user data read keeps the request accountability', async () => {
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

	for (const system of ['pdf_settings', 'directus_collections']) {
		assert.ok(created(system).length > 0, `${system} is read`);
		assert.ok(
			created(system).every((entry) => entry.options.accountability === null),
			`${system} is read as system configuration`,
		);
	}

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

test('S7/S2: an API-only editor without directus_collections access still previews and downloads', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [TEMPLATE],
		assignedTemplate: 7,
		collectionConfigRequiresSystem: true,
		settingsRequiresSystem: true,
	});
	const transport = fakeHttp();
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	const preview = await call(router, '/preview/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(preview.statusCode, 200, 'the assignment is system-scoped like pdf_settings');
	assert.match(preview.body, /<h1>Uno<\/h1>/);
	assert.equal(preview.body.includes('Internal collection note'), false, 'no collection metadata reaches the caller');

	const document_ = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(document_.statusCode, 200);
	assert.deepEqual([...document_.body], [...pdfBytes('out')]);

	assert.ok(
		host.created
			.filter((entry) => entry.collection === 'directus_collections')
			.every((entry) => entry.options.accountability === null),
		'the assignment lookup is system-scoped',
	);

	for (const collection of ['pdf_templates', 'pdf_themes', 'invoices']) {
		assert.ok(
			host.created
				.filter((entry) => entry.collection === collection)
				.every((entry) => entry.options.accountability === ACCOUNTABILITY),
			`${collection} keeps the request accountability`,
		);
	}
});

test('S7: an API-only editor who cannot read the record gets 403 on every route', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [TEMPLATE],
		assignedTemplate: 7,
		collectionConfigRequiresSystem: true,
		records: {},
	});
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const routes = [
		{ path: '/preview/:collection/:id', params: { collection: 'invoices', id: 'r1' }, query: {} },
		{ path: '/document/:collection/:id', params: { collection: 'invoices', id: 'r1' }, query: {} },
		{ path: '/document/:collection', params: { collection: 'invoices' }, query: { id: 'r1' } },
	];

	for (const { path, params, query } of routes) {
		const res = await call(router, path, request({ params, query }));

		assert.equal(res.statusCode, 403, path);
		assert.equal(JSON.parse(res.body).errors[0].extensions.code, 'PDF_STUDIO_RECORD_UNREADABLE', path);
		assert.doesNotMatch(res.body, /Internal collection note/, `${path} leaks no metadata`);
	}
});

test('S2: malformed, repeated, structured or non-integer template parameters are refused as 400 before any read on every route', async () => {
	resetReadiness();
	markReady();

	const routes = [
		{ path: '/preview/:collection/:id', params: { collection: 'invoices', id: 'r1' }, query: {} },
		{ path: '/document/:collection/:id', params: { collection: 'invoices', id: 'r1' }, query: {} },
		{ path: '/document/:collection', params: { collection: 'invoices' }, query: { id: 'r1' } },
	];
	const malformed = [
		{ template: ['7', '7'] },
		{ template: ['7', '9'] },
		{ template: { id: '7' } },
		{ template: 'abc' },
		{ template: '' },
		{ template: '   ' },
		{ template: '7.5' },
		{ template: '0' },
		{ template: '-1' },
		{ template: '7abc' },
		{ template: 7 },
		{ template: null },
	];

	for (const { path, params, query } of routes) {
		for (const override of malformed) {
			const host = fakeHost({ templates: [TEMPLATE], assignedTemplate: 7 });
			const router = fakeRouter();

			mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

			const res = await call(router, path, request({ params, query: { ...query, ...override } }));
			const label = `${path} ${JSON.stringify(override)}`;

			assert.equal(res.statusCode, 400, label);
			assert.equal(JSON.parse(res.body).errors[0].extensions.code, 'PDF_STUDIO_REQUEST_INVALID', label);
			assert.deepEqual(host.created, [], `${label} builds no service and reads nothing`);
			assert.deepEqual(host.readOneCalls, [], `${label} fetches no template`);
		}
	}
});

test('S2/S6: the collection assignment selects the template and reads its required theme', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE], assignedTemplate: 7 });
	const transport = fakeHttp();
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: transport.http, fonts: emptyFonts() });

	const res = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 200);
	assert.deepEqual(host.collectionReads, ['invoices'], 'the collection configuration is read with its accountability');
	assert.deepEqual(host.readOneCalls, ['pdf_templates:7', 'pdf_themes:3']);
});

test('S2: a template query value that matches the assignment is accepted', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE], assignedTemplate: 7 });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	const res = await call(
		router,
		'/document/:collection/:id',
		request({ params: { collection: 'invoices', id: 'r1' }, query: { template: '7' } }),
	);

	assert.equal(res.statusCode, 200);
	assert.deepEqual(host.readOneCalls, ['pdf_templates:7', 'pdf_themes:3']);
});

test('S2: every route refuses a conflicting template parameter before fetching any template', async () => {
	resetReadiness();
	markReady();

	const requests = [
		{ path: '/preview/:collection/:id', params: { collection: 'invoices', id: 'r1' } },
		{ path: '/document/:collection/:id', params: { collection: 'invoices', id: 'r1' } },
		{ path: '/document/:collection', params: { collection: 'invoices' }, query: { id: 'r1' } },
	];

	for (const { path, params, query } of requests) {
		const host = fakeHost({
			templates: [TEMPLATE, { ...TEMPLATE, id: 9 }],
			assignedTemplate: 7,
		});
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const res = await call(router, path, request({ params, query: { ...query, template: '9' } }));

		assert.equal(res.statusCode, 400, path);
		assert.equal(JSON.parse(res.body).errors[0].extensions.code, 'PDF_STUDIO_REQUEST_INVALID', path);
		assert.match(JSON.parse(res.body).errors[0].message, /template query parameter "9" is refused/, path);
		assert.doesNotMatch(res.body, /\b7\b/, `${path} never reveals the configured template id`);
		assert.deepEqual(host.readOneCalls, [], `${path} fetches no template or theme`);
	}
});

test('S2: every route refuses a collection without an assignment, even with exactly one template', async () => {
	resetReadiness();
	markReady();

	const requests = [
		{ path: '/preview/:collection/:id', params: { collection: 'invoices', id: 'r1' } },
		{ path: '/document/:collection/:id', params: { collection: 'invoices', id: 'r1' } },
		{ path: '/document/:collection', params: { collection: 'invoices' }, query: { id: 'r1' } },
	];

	for (const { path, params, query } of requests) {
		const host = fakeHost({ templates: [TEMPLATE], assignedTemplate: null });
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const res = await call(router, path, request({ params, query }));

		assert.equal(res.statusCode, 500, path);
		assert.equal(JSON.parse(res.body).errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION', path);
		assert.match(JSON.parse(res.body).errors[0].message, /Collection "invoices" has no PDF Studio template assigned/, path);
		assert.match(JSON.parse(res.body).errors[0].message, /\(PDF Template\)/, `${path} names the field in English`);
		assert.doesNotMatch(res.body, /Plantilla PDF/, `${path} keeps the Spanish field label out of the English message`);
		assert.deepEqual(host.readOneCalls, [], `${path} never selects the single template implicitly`);
	}
});

test('S2: every route fails closed when the assignment or the assigned template cannot be read', async () => {
	resetReadiness();
	markReady();

	const routes = [
		{ path: '/preview/:collection/:id', params: { collection: 'invoices', id: 'r1' } },
		{ path: '/document/:collection/:id', params: { collection: 'invoices', id: 'r1' } },
		{ path: '/document/:collection', params: { collection: 'invoices' }, query: { id: 'r1' } },
	];

	for (const { path, params, query } of routes) {
		const unreadable = fakeHost({ templates: [TEMPLATE], collectionConfigUnreadable: true });
		const router = fakeRouter();

		mountEndpoint(router, unreadable.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const refused = await call(router, path, request({ params, query }));

		assert.equal(refused.statusCode, 500, `${path} fails closed on an unreadable configuration`);
		assert.match(JSON.parse(refused.body).errors[0].message, /could not be read/, path);
		assert.doesNotMatch(refused.body, /permissions/, `${path} does not blame the caller for a system-scoped read`);
		assert.deepEqual(unreadable.readOneCalls, [], `${path} fetches no template`);

		const stale = fakeHost({ templates: [], assignedTemplate: 11 });
		const staleRouter = fakeRouter();

		mountEndpoint(staleRouter, stale.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const missing = await call(staleRouter, path, request({ params, query }));

		assert.equal(missing.statusCode, 500, `${path} fails closed on a deleted template`);
		assert.match(JSON.parse(missing.body).errors[0].message, /The PDF Studio template assigned to collection "invoices" was not found or is not readable/, path);
		assert.doesNotMatch(missing.body, /\b11\b/, `${path} never reveals the configured template id`);
		assert.deepEqual(stale.readOneCalls, ['pdf_templates:11'], `${path} fetches only the assigned template`);
	}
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
