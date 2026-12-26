import test from 'node:test';
import assert from 'node:assert/strict';

import { mountEndpoint } from '../../src/endpoint/index.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';

const ROWS = [{ code: 'es-MX', name: 'Español' }];
const overview = {
	collections: {
		products: { primary: 'id', fields: { translations: { special: ['translations'] } } },
		products_tr: { primary: 'id', fields: {} },
		languages: { primary: 'code', fields: {} },
	},
	relations: [
		{ collection: 'products_tr', field: 'products_id', related_collection: 'products', meta: { one_field: 'translations', junction_field: 'code' } },
		{ collection: 'products_tr', field: 'code', related_collection: 'languages', meta: { one_field: null, junction_field: 'products_id' } },
	],
};

async function call({ query = {}, accountability = { user: 'u' } } = {}) {
	const routes = new Map();
	const seen = [];

	class ItemsService {
		constructor(collection, options) {
			seen.push([collection, options.accountability]);
		}

		async readOne() {
			return { id: 7, html: '{{ $translations.name }}', css: '', theme: 3 };
		}

		async readByQuery() {
			return ROWS;
		}
	}

	class CollectionsService {
		async readOne() {
			return { meta: { pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } } };
		}
	}

	mountEndpoint(
		{ all() {}, get: (path, handler) => routes.set(path, handler) },
		{ services: { ItemsService, CollectionsService }, database: {}, getSchema: async () => overview },
	);

	const response = {
		headers: {},
		status(code) { response.statusCode = code; return response; },
		setHeader(name, value) { response.headers[name.toLowerCase()] = value; return response; },
		end(body) { response.body = String(body); return response; },
	};

	await routes.get('/languages/:collection')({ params: { collection: 'products' }, query, headers: {}, accountability }, response);

	return { response, body: JSON.parse(response.body), seen };
}

test.afterEach(() => resetReadiness());

test('S17: the languages route answers JSON, read with the requester accountability', async () => {
	markReady();

	const { response, body, seen } = await call();

	assert.equal(response.statusCode, 200);
	assert.deepEqual(body, { data: [{ code: 'es-MX', name: 'Español' }] });
	assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
	assert.equal(response.headers['cache-control'], 'no-store');
	assert.equal(response.headers['x-content-type-options'], 'nosniff');
	assert.deepEqual(seen.find(([collection]) => collection === 'languages')[1], { user: 'u' });
});

test('S17: the languages route fails like the others', async () => {
	markFailed('broken schema');
	assert.equal((await call()).body.errors[0].extensions.code, 'PDF_STUDIO_NOT_READY');

	resetReadiness();
	markReady();

	const anonymous = await call({ accountability: null });

	assert.equal(anonymous.body.errors[0].extensions.code, 'PDF_STUDIO_UNIDENTIFIED_REQUEST');
	assert.deepEqual(anonymous.seen, []);

	const bad = await call({ query: { template: '1x' } });

	assert.equal(bad.response.statusCode, 400);
	assert.deepEqual(bad.seen, []);
});
