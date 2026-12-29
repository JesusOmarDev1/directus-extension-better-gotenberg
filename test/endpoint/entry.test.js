import test from 'node:test';
import assert from 'node:assert/strict';

import endpoint, { mountEndpoint } from '../../src/endpoint/index.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { emptyFonts, fakeHttp, pdfBytes } from '../generate/support.js';

const ROUTES = ['/preview/:collection/:id', '/document/:collection/:id', '/document/:collection', '/languages/:collection'];

const ACCOUNTABILITY = { user: 'u1', role: 'editor', admin: false };

const TEMPLATE = { id: 7, html: '<h1>{{ $title }}</h1>', css: 'h1{color:red}', theme: 3, pdf_password_field: null };

/** A router that keeps the registered handlers instead of matching requests. */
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

/** The pieces of an express response this endpoint uses. */
function fakeResponse() {
	const listeners = new Map();
	const res = {
		statusCode: 200,
		headers: {},
		body: undefined,
		headersSent: false,
		destroyed: false,
		writes: 0,
		status(code) {
			res.writes += 1;
			res.statusCode = code;

			return res;
		},
		setHeader(name, value) {
			res.writes += 1;
			res.headers[name.toLowerCase()] = value;

			return res;
		},
		end(body) {
			res.writes += 1;
			res.headersSent = true;
			res.body = body;

			return res;
		},
		destroy() {
			res.destroyed = true;
		},
		on(event, listener) {
			const entries = listeners.get(event) ?? [];
			entries.push(listener);
			listeners.set(event, entries);

			return res;
		},
		off(event, listener) {
			const entries = listeners.get(event) ?? [];
			listeners.set(event, entries.filter((entry) => entry !== listener));

			return res;
		},
		removeListener(event, listener) {
			return res.off(event, listener);
		},
		emit(event) {
			for (const listener of [...(listeners.get(event) ?? [])]) listener();
		},
		listenerCount(event) {
			return (listeners.get(event) ?? []).length;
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
			this.entry = { collection, options };
			created.push(this.entry);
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

		async readOne(key, query) {
			// The one system read of a template: its two administrator-owned settings.
			if (this.collection === 'pdf_templates' && this.options.accountability === null) {
				this.entry.configuration = query?.fields?.join() === 'pdf_password_field,pdf_watermark,pdf_password';
			}

			readOneCalls.push(`${this.collection}:${String(key)}${this.entry.configuration ? ':settings' : ''}`);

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

	/** The native collection configuration: `meta.pdf_studio_template_ref` is read here (S1, S2). */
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
				return { collection, meta: { pdf_studio_template_ref: { key: config.assignedTemplate, collection: 'pdf_templates' }, note } };
			}

			const first = (config.templates ?? [])[0];

			return { collection, meta: { pdf_studio_template_ref: first === undefined ? null : { key: first.id, collection: 'pdf_templates' }, note } };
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
	assert.equal(res.headers['cache-control'], 'no-store');
	assert.match(res.body, /<h1>Uno<\/h1>/);

	assert.ok(host.created.length > 0);
	assert.ok(
		host.created
			.filter((entry) => entry.collection !== 'directus_collections' && !entry.configuration)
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
	assert.equal(res.headers['cache-control'], 'no-store');
	assert.equal(res.headers['x-content-type-options'], 'nosniff');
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
		templates: [{ id: 11, collection: 'pdf_probe', html: '<h1>{{ $title }}</h1>', css: null, theme: 3, pdf_password_field: null }],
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

	const created = (collection) => host.created.filter((entry) => entry.collection === collection && !entry.configuration);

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
				.filter((entry) => entry.collection === collection && !entry.configuration)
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
	assert.deepEqual(host.readOneCalls, ['pdf_templates:7', 'pdf_templates:7:settings', 'pdf_themes:3']);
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
	assert.deepEqual(host.readOneCalls, ['pdf_templates:7', 'pdf_templates:7:settings', 'pdf_themes:3']);
});

test('S2: every route authorizes the assigned template before refusing a conflicting template parameter', async () => {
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
		assert.deepEqual(host.readOneCalls, ['pdf_templates:7', 'pdf_templates:7:settings'], `${path} authorizes the assigned template and fetches no conflicting template`);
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
		assert.match(JSON.parse(res.body).errors[0].message, /Collection "invoices" has no readable PDF Studio template assigned/, path);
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
		assert.equal(JSON.parse(refused.body).errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION', path);
		assert.match(JSON.parse(refused.body).errors[0].message, /Collection "invoices" has no readable PDF Studio template assigned/, path);
		assert.doesNotMatch(refused.body, /Internal collection note/, `${path} leaks no metadata`);
		assert.deepEqual(unreadable.readOneCalls, [], `${path} fetches no template`);

		const stale = fakeHost({ templates: [], assignedTemplate: 11 });
		const staleRouter = fakeRouter();

		mountEndpoint(staleRouter, stale.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const missing = await call(staleRouter, path, request({ params, query }));

		assert.equal(missing.statusCode, 500, `${path} fails closed on a deleted template`);
		assert.equal(JSON.parse(missing.body).errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION', path);
		assert.equal(
			JSON.parse(missing.body).errors[0].message,
			JSON.parse(refused.body).errors[0].message,
			`${path} answers the same uniform configuration message`,
		);
		assert.doesNotMatch(missing.body, /\b11\b/, `${path} never reveals the configured template id`);
		assert.deepEqual(stale.readOneCalls, ['pdf_templates:11'], `${path} fetches only the assigned template`);
	}
});

test('S1/S2: absent, unreadable and inaccessible assignments log a safe internal cause but answer one uniform error', async () => {
	resetReadiness();
	markReady();

	const cases = [
		{ label: 'unassigned', config: { templates: [TEMPLATE], assignedTemplate: null }, cause: /assignment:unassigned/ },
		{ label: 'unreadable assignment', config: { templates: [TEMPLATE], collectionConfigUnreadable: true }, cause: /assignment:assignment-unreadable/ },
		{ label: 'assigned template unreadable', config: { templates: [], assignedTemplate: 11 }, cause: /assignment:assigned-template-unreadable/ },
	];
	const bodies = new Set();

	for (const { label, config, cause } of cases) {
		const host = fakeHost(config);
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

		const res = await call(router, '/preview/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));
		const body = JSON.parse(res.body);

		assert.equal(res.statusCode, 500, label);
		assert.equal(body.errors[0].extensions.code, 'PDF_STUDIO_INVALID_CONFIGURATION', label);
		assert.match(body.errors[0].message, /Collection "invoices" has no readable PDF Studio template assigned/, label);
		assert.doesNotMatch(res.body, /\b(7|11)\b|Internal collection note/, `${label}: no template id or metadata reaches the caller`);
		bodies.add(body.errors[0].message);

		const line = host.logged.at(-1);

		assert.match(line, /^\[pdf-studio\] PDF_STUDIO_INVALID_CONFIGURATION:/, `${label}: the failure is logged`);
		assert.match(line, cause, `${label}: the safe internal cause stays in the log`);
		assert.doesNotMatch(line, /\b(7|11)\b|Internal collection note/, `${label}: the log line carries no template id or metadata`);
	}

	assert.equal(bodies.size, 1, 'every state answers the same public message');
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

test('S1: a literal comma in a record id path stays one record while query ids keep splitting', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [TEMPLATE],
		records: { 'r1,2': { title: 'Comma' }, r1: { title: 'Uno' }, r2: { title: 'Dos' } },
	});
	const pathTransport = fakeHttp();
	const pathRouter = fakeRouter();

	mountEndpoint(pathRouter, host.context, { http: pathTransport.http, fonts: emptyFonts() });

	const literal = await call(
		pathRouter,
		'/document/:collection/:id',
		request({ params: { collection: 'invoices', id: 'r1,2' } }),
	);

	assert.equal(literal.statusCode, 200);
	assert.equal(literal.headers['content-type'], 'application/pdf');
	assert.match(literal.headers['content-disposition'], /Comma/);
	assert.equal(pathTransport.calls.length, 1, 'the comma path id is one literal record');

	const queryTransport = fakeHttp();
	const queryRouter = fakeRouter();

	mountEndpoint(queryRouter, host.context, { http: queryTransport.http, fonts: emptyFonts() });

	const batch = await call(
		queryRouter,
		'/document/:collection',
		request({ params: { collection: 'invoices' }, query: { id: 'r1,r2' } }),
	);

	assert.equal(batch.statusCode, 200);
	assert.equal(batch.headers['content-type'], 'application/zip');
	assert.equal(queryTransport.calls.length, 2, 'the id query parameter still splits on commas');
});

test('S1: disconnecting the requester aborts in-flight HTTP, removes the close listener and sends nothing', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE], records: { r1: { title: 'Uno' } } });
	const router = fakeRouter();
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});
	let seen;

	const http = ({ signal }) => {
		seen = signal;
		markStarted();

		return new Promise((resolve, reject) => {
			signal.addEventListener(
				'abort',
				() => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })),
				{ once: true },
			);
		});
	};

	mountEndpoint(router, host.context, { http, fonts: emptyFonts() });

	const res = fakeResponse();
	const pending = router.routes.get('/document/:collection/:id')(
		request({ params: { collection: 'invoices', id: 'r1' } }),
		res,
	);

	await started;
	res.destroyed = true;
	res.emit('close');

	let timer;
	const bounded = new Promise((resolve, reject) => {
		timer = setTimeout(() => reject(new Error('the handler did not finish after the disconnect')), 1000);
	});

	try {
		await Promise.race([pending, bounded]);
	} finally {
		clearTimeout(timer);
	}

	assert.equal(seen.aborted, true, 'the in-flight HTTP request sees the abort signal');
	assert.equal(res.writes, 0, 'nothing is written to the closed response');
	assert.equal(res.listenerCount('close'), 0, 'the close listener is removed');
});

test('S1: a response destroyed while generation finishes receives no headers or body', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE], records: { r1: { title: 'Uno' } } });
	const router = fakeRouter();
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});
	let release;
	const gate = new Promise((resolve) => {
		release = resolve;
	});

	const http = async () => {
		markStarted();
		await gate;

		return { status: 200, ok: true, traceId: null, bytes: pdfBytes('out'), message: '' };
	};

	mountEndpoint(router, host.context, { http, fonts: emptyFonts() });

	const res = fakeResponse();
	const pending = router.routes.get('/document/:collection/:id')(
		request({ params: { collection: 'invoices', id: 'r1' } }),
		res,
	);

	await started;
	res.destroyed = true;
	release();
	await pending;

	assert.equal(res.writes, 0, 'a destroyed response receives no header, status or body write');
	assert.equal(res.listenerCount('close'), 0, 'the close listener is removed after completion');
});

test('the HTTP boundary localizes invalid requests and missing identity without changing the error contract', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();
	const engine = fakeHttp();
	mountEndpoint(router, host.context, { http: engine.http, fonts: emptyFonts() });

	const preview = '/preview/:collection/:id';
	const document = '/document/:collection';
	const cases = [
		[preview, { params: { id: 'r1' } }, 'La vista previa necesita una colección en la ruta: /pdf-studio/preview/:collection/:id.'],
		[preview, { params: { collection: 'invoices' } }, 'La vista previa necesita un ID de registro en la ruta: /pdf-studio/preview/:collection/:id.'],
		[document, { params: {}, query: { id: 'r1' } }, 'El endpoint necesita una colección en la ruta: /pdf-studio/document/:collection/:id.'],
		[document, { query: {} }, 'El endpoint necesita al menos un ID de registro: agrégalo en la ruta (/pdf-studio/document/:collection/:id) o en el parámetro de consulta id, repetido o separado por comas.'],
		[document, { query: { id: 'r1', output: 'pdf' } }, 'El parámetro de consulta output debe ser "zip" o "merged".'],
		[document, { query: { id: 'r1', template: 'invalid' } }, 'El parámetro de consulta template debe ser un solo ID entero de plantilla; omítelo para usar la plantilla asignada a la colección.'],
		[document, { accountability: null }, 'PDF Studio necesita la identidad de la solicitud para leer un registro: envía una solicitud autenticada. No se leyó nada.', 401],
	];

	for (const [route, overrides, message, status = 400] of cases) {
		const res = await call(router, route, {
			accountability: ACCOUNTABILITY,
			params: { collection: 'invoices', id: 'r1' },
			query: { id: 'r1' },
			headers: { 'directus-locale': 'es-MX' },
			...overrides,
		});
		const code = status === 401 ? 'PDF_STUDIO_UNIDENTIFIED_REQUEST' : 'PDF_STUDIO_REQUEST_INVALID';
		assert.equal(res.statusCode, status);
		assert.deepEqual(JSON.parse(res.body), { errors: [{ message, extensions: { code } }] });
		assert.equal(res.headers['cache-control'], 'no-store');
		assert.equal(res.headers['x-content-type-options'], 'nosniff');
		assert.equal(res.headers['content-length'], String(Buffer.byteLength(res.body, 'utf8')));
	}

	for (const headers of [{}, { 'directus-locale': 'fr-FR' }]) {
		const res = await call(router, document, {
			accountability: ACCOUNTABILITY,
			params: { collection: 'invoices' },
			query: { id: 'r1', output: 'pdf' },
			headers,
		});
		assert.equal(res.statusCode, 400);
		assert.deepEqual(JSON.parse(res.body), { errors: [{
			message: 'The output query parameter must be "zip" or "merged".',
			extensions: { code: 'PDF_STUDIO_REQUEST_INVALID' },
		}] });
	}

	assert.deepEqual(host.created, []);
	assert.deepEqual(engine.calls, []);
});

test('S1: path ids stay one literal record while query ids split commas and drop repeats', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [TEMPLATE],
		records: { 'r1,2': { title: 'Comma Uno' }, r1: { title: 'Uno' }, r2: { title: 'Dos' } },
	});
	const pathTransport = fakeHttp();
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: pathTransport.http, fonts: emptyFonts() });

	const literal = await call(router, '/document/:collection/:id', request({ params: { collection: 'invoices', id: 'r1,2' } }));

	assert.equal(literal.statusCode, 200);
	assert.equal(literal.headers['content-type'], 'application/pdf');
	assert.match(literal.headers['content-disposition'], /filename="acme-Comma-Uno\.pdf"/, 'the comma path id addresses one literal record');
	assert.equal(pathTransport.calls.length, 1, 'the comma in the path never becomes a selection separator');

	const queryTransport = fakeHttp();
	const queryRouter = fakeRouter();

	mountEndpoint(queryRouter, host.context, { http: queryTransport.http, fonts: emptyFonts() });

	const selection = await call(
		queryRouter,
		'/document/:collection',
		request({ params: { collection: 'invoices' }, query: { id: ['r1,r1', 'r2', ' , ', 'r1'] } }),
	);

	assert.equal(selection.statusCode, 200);
	assert.equal(selection.headers['content-type'], 'application/zip');
	assert.match(selection.headers['content-disposition'], /filename="acme-2-documents\.zip"/, 'repeats and blanks are dropped after splitting commas');
	assert.equal(queryTransport.calls.length, 2, 'each unique id converts exactly once');
});

test('S1: a disconnect aborts in-flight conversions, removes listeners and never writes a destroyed response for document and preview', async () => {
	resetReadiness();
	markReady();

	const bounded = (pending, label) => {
		let timer;
		const timeout = new Promise((resolve, reject) => {
			timer = setTimeout(() => reject(new Error(`${label} did not finish after the disconnect`)), 1000);
		});

		return Promise.race([pending, timeout]).finally(() => clearTimeout(timer));
	};

	const host = fakeHost({ templates: [TEMPLATE], records: { r1: { title: 'Uno' }, r2: { title: 'Dos' } } });
	const router = fakeRouter();
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});
	const seen = [];
	const http = ({ signal }) => {
		seen.push(signal);

		if (seen.length === 2) markStarted();

		return new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), { once: true });
		});
	};

	mountEndpoint(router, host.context, { http, fonts: emptyFonts() });

	const requestListeners = new Map();
	const requestLike = {
		...request({ params: { collection: 'invoices' }, query: { id: ['r1', 'r2'] } }),
		on(event, listener) {
			const list = requestListeners.get(event) ?? [];
			list.push(listener);
			requestListeners.set(event, list);

			return this;
		},
		off(event, listener) {
			const list = requestListeners.get(event) ?? [];
			requestListeners.set(event, list.filter((entry) => entry !== listener));

			return this;
		},
		emit(event) {
			for (const listener of [...(requestListeners.get(event) ?? [])]) listener();
		},
		listenerCount(event) {
			return (requestListeners.get(event) ?? []).length;
		},
	};
	const response = fakeResponse();
	const pending = router.routes.get('/document/:collection')(requestLike, response);

	await started;
	response.destroyed = true;
	requestLike.emit('aborted');
	await bounded(pending, 'document selection');

	assert.equal(seen.length, 2);
	assert.ok(seen.every((signal) => signal.aborted), 'the in-flight conversions receive the abort signal');
	assert.equal(response.writes, 0, 'a destroyed response receives no header, status or body write');
	assert.equal(response.listenerCount('close'), 0, 'the response close listener is removed');
	assert.equal(requestLike.listenerCount('aborted'), 0, 'the request aborted listener is removed');

	const previewHost = fakeHost({ templates: [TEMPLATE], records: { r1: { title: 'Uno' } } });
	let markPreviewStarted;
	const previewStarted = new Promise((resolve) => {
		markPreviewStarted = resolve;
	});
	let releasePreview;
	const previewGate = new Promise((resolve) => {
		releasePreview = resolve;
	});
	class GatedItemsService extends previewHost.context.services.ItemsService {
		async readMany(keys) {
			if (this.collection === 'invoices') {
				markPreviewStarted();
				await previewGate;
			}

			return super.readMany(keys);
		}
	}
	const previewRouter = fakeRouter();

	mountEndpoint(
		previewRouter,
		{ ...previewHost.context, services: { ...previewHost.context.services, ItemsService: GatedItemsService } },
		{ http: fakeHttp().http, fonts: emptyFonts() },
	);

	const previewResponse = fakeResponse();
	const previewPending = previewRouter.routes.get('/preview/:collection/:id')(
		request({ params: { collection: 'invoices', id: 'r1' } }),
		previewResponse,
	);

	await previewStarted;
	previewResponse.destroyed = true;
	previewResponse.emit('close');
	releasePreview();
	await bounded(previewPending, 'preview');

	assert.equal(previewResponse.writes, 0, 'a destroyed preview response receives no write');
	assert.equal(previewResponse.headersSent, false, 'a destroyed preview response never starts');
	assert.equal(previewResponse.listenerCount('close'), 0, 'the preview leaves no close listener behind');
});

test('S2/S51: the server preview route registers and answers text/html; charset=utf-8', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();

	endpoint.handler(router, host.context);

	assert.ok(router.routes.has('/preview/:collection/:id'), 'the server HTML preview route stays registered');

	const res = await call(router, '/preview/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' } }));

	assert.equal(res.statusCode, 200);
	assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
	assert.match(res.headers['cache-control'], /no-store/);
	assert.match(res.body, /^<!DOCTYPE html>/);
	assert.match(res.body, /<h1>Uno<\/h1>/);
	assert.deepEqual(host.created.filter((entry) => entry.collection === 'directus_files'), []);
});

test('S4: a protected document is marked, preview is one record only, and the password is never logged', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost({
		templates: [{ ...TEMPLATE, pdf_password_field: 'pin' }],
		records: { r1: { title: 'Uno', pin: 'r1-s3cret' }, r2: { title: 'Dos', pin: '' } },
	});
	const router = fakeRouter();
	const engine = fakeHttp();

	mountEndpoint(router, host.context, { http: engine.http, fonts: emptyFonts() });

	const one = { params: { collection: 'invoices', id: 'r1' } };
	const preview = await call(router, '/document/:collection/:id', request({ ...one, query: { output: 'preview' } }));

	assert.equal(preview.statusCode, 200);
	assert.equal(preview.headers['x-pdf-studio-protected'], 'true');

	const selection = { params: { collection: 'invoices' }, query: { id: 'r1', output: 'preview' } };
	const refused = await call(router, '/document/:collection', request(selection));

	assert.equal(refused.statusCode, 400);

	const failed = await call(router, '/document/:collection', request({ params: { collection: 'invoices' }, query: { id: 'r1,r2' } }));

	assert.equal(failed.statusCode, 422);
	assert.doesNotMatch(`${failed.body} ${host.logged.join('\n')}`, /s3cret/);
});

test('S16: lang chooses the document language; a malformed one is refused before any read', async () => {
	markReady();

	const host = fakeHost({ templates: [TEMPLATE] });
	const router = fakeRouter();

	mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

	// The languages route takes no `lang`.
	for (const path of ROUTES.slice(0, 3)) {
		for (const lang of ['', 'es MX', 'es;x', '../es', 'a'.repeat(36), ['es', 'en'], { a: 'es' }]) {
			const res = await call(router, path, request({ params: { collection: 'invoices', id: 'r1' }, query: { id: 'r1', lang } }));

			assert.equal(res.statusCode, 400, `${path} ${JSON.stringify(lang)}`);
			assert.match(JSON.parse(res.body).errors[0].message, /lang query parameter/);
		}
	}

	assert.deepEqual(host.created, []);

	const res = await call(router, '/preview/:collection/:id', request({ params: { collection: 'invoices', id: 'r1' }, query: { lang: 'es-mx' } }));

	assert.equal(res.statusCode, 200);
	assert.match(res.body, /<html lang="es-MX">/);
});

test('S19: unreadable passes add one warning header and one log line without the stored value', async () => {
	resetReadiness();
	markReady();

	for (const [stored, warned] of [['secret-value', true], [['dedup'], false], [[], false]]) {
		const host = fakeHost({ templates: [TEMPLATE], settings: { optimize: true, optimize_passes: stored } });
		const router = fakeRouter();

		mountEndpoint(router, host.context, { http: fakeHttp().http, fonts: emptyFonts() });

		for (const [path, params, query] of [
			['/document/:collection/:id', { collection: 'invoices', id: 'r1' }, {}],
			['/document/:collection', { collection: 'invoices' }, { id: 'r1' }],
		]) {
			host.logged.length = 0;

			const res = await call(router, path, request({ params, query }));

			assert.equal(res.statusCode, 200);
			assert.equal(res.headers['x-pdf-studio-warning'], warned ? 'optimize-passes-unreadable' : undefined);
			assert.deepEqual(
				host.logged,
				warned ? ['[pdf-studio] the stored optimize_passes cannot be read; all optimization passes ran'] : [],
			);
		}
	}
});

test('S16: control characters in a logged message are escaped to one line', async () => {
	resetReadiness();
	markReady();

	const host = fakeHost();
	const router = fakeRouter();

	endpoint.handler(router, host.context);

	const res = await call(router, '/preview/:collection/:id', request({ params: { collection: 'x\r\n[pdf-studio] forjó\u001b[2J\u009b\u2028z', id: '1' } }));

	assert.ok(res.statusCode >= 400);
	assert.equal(host.logged.length, 1);
	assert.doesNotMatch(host.logged[0], /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
	assert.ok(host.logged[0].includes('x\\u000d\\u000a[pdf-studio] forjó\\u001b[2J\\u009b\\u2028z'), host.logged[0]);
});
