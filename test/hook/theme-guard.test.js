import test from 'node:test';
import assert from 'node:assert/strict';

import { registerThemeDeleteGuard } from '../../src/hook/theme-guard.ts';
import { PdfStudioError } from '../../src/shared/errors.ts';
import { isReady, markReady, resetReadiness } from '../../src/shared/readiness.ts';

/**
 * A host context with only what the guard uses: `services.ItemsService` on
 * `pdf_templates`, the knex handle and the schema overview. The fake service answers a
 * referencing read from a fixed set of theme keys, so "referenced" and "unreferenced"
 * are the only two states the guard can see — and every query is recorded.
 */
function fakeHost({ referenced = [], failRead = null } = {}) {
	const reads = [];
	const context = {
		database: { label: 'knex' },
		async getSchema() {
			return { collections: { pdf_templates: { primary: 'id' } } };
		},
		services: {
			ItemsService: class {
				constructor(collection, options) {
					this.collection = collection;
					this.entry = { collection, options, queries: [] };
					reads.push(this.entry);
				}

				async readByQuery(query) {
					this.entry.queries.push(query);

					if (failRead) throw new Error(failRead);

					if (this.collection !== 'pdf_templates') {
						throw new Error(`unexpected collection read: ${this.collection}`);
					}

					return query.filter.theme._in
						.filter((key) => referenced.includes(key))
						.map((key) => ({ theme: key }));
				}
			},
		},
	};

	return { context, reads };
}

/** The handler Directus would call for the registered delete filter. */
function registeredGuard(context) {
	const registered = [];

	registerThemeDeleteGuard({ filter: (event, handler) => registered.push({ event, handler }) }, context);

	assert.equal(registered.length, 1);

	return registered[0];
}

test('S2: the delete guard is registered on the theme collection delete event', () => {
	const { context } = fakeHost();

	assert.equal(registeredGuard(context).event, 'pdf_themes.items.delete');
});

test('S2: a single referenced theme is refused with PDF_STUDIO_THEME_IN_USE', async () => {
	resetReadiness();
	markReady();

	const { context, reads } = fakeHost({ referenced: ['theme-a'] });
	const { handler } = registeredGuard(context);

	await assert.rejects(() => handler(['theme-a']), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_THEME_IN_USE');
		assert.match(error.message, /used by one or more PDF templates/);
		assert.match(error.message, /cannot be deleted/);
		return true;
	});
	assert.equal(reads.length, 1, 'one preflight read, no delete attempted by the guard');
});

test('S2: the refusal is shaped so the API answers 409 PDF_STUDIO_THEME_IN_USE', async () => {
	resetReadiness();
	markReady();

	const { context } = fakeHost({ referenced: ['theme-a'] });

	await assert.rejects(() => registeredGuard(context).handler(['theme-a']), (error) => {
		// Directus recognizes a `@directus/errors` error by this shape (duck typed), and
		// answers any other thrown error with 500 INTERNAL_SERVER_ERROR.
		assert.ok(error instanceof PdfStudioError);
		assert.equal(error.name, 'DirectusError');
		assert.equal(error.status, 409);
		assert.equal(error.code, 'PDF_STUDIO_THEME_IN_USE');
		assert.deepEqual(error.extensions, {});
		return true;
	});
});

test('S2: the preflight read uses the theme keys and system accountability', async () => {
	resetReadiness();
	markReady();

	const { context, reads } = fakeHost({ referenced: ['theme-a'] });
	const { handler } = registeredGuard(context);

	await assert.rejects(() => handler(['theme-a', 'theme-b']));

	const [read] = reads;

	assert.equal(read.collection, 'pdf_templates');
	assert.equal(read.options.accountability, null, 'the preflight is not narrowed by the deleter permissions');
	assert.equal(read.options.knex, context.database);
	assert.deepEqual(read.options.schema, { collections: { pdf_templates: { primary: 'id' } } });
	assert.deepEqual(read.queries[0].filter, { theme: { _in: ['theme-a', 'theme-b'] } });
});

test('S2: an unreferenced theme reaches the delete unchanged', async () => {
	resetReadiness();
	markReady();

	const { context } = fakeHost({ referenced: [] });
	const { handler } = registeredGuard(context);
	const keys = ['theme-b'];

	assert.equal(await handler(keys), keys, 'the payload is returned so Directus continues the delete');
});

test('S2: a mixed selection is refused as a whole when any key is referenced', async () => {
	resetReadiness();
	markReady();

	const { context, reads } = fakeHost({ referenced: ['theme-a'] });
	const { handler } = registeredGuard(context);

	await assert.rejects(() => handler(['theme-a', 'theme-b']), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_THEME_IN_USE');
		return true;
	});
	assert.equal(reads.length, 1, 'the whole request is refused before any key is deleted');
});

test('S2: a bare key is treated as a one-key selection', async () => {
	resetReadiness();
	markReady();

	const { context, reads } = fakeHost({ referenced: ['theme-a'] });
	const { handler } = registeredGuard(context);

	await assert.rejects(() => handler('theme-a'), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_THEME_IN_USE');
		return true;
	});
	assert.deepEqual(reads[0].queries[0].filter, { theme: { _in: ['theme-a'] } });
});

test('S10: a closed readiness gate reads nothing and refuses the delete as not ready (fail closed)', async () => {
	resetReadiness();

	const { context, reads } = fakeHost({ referenced: [] });
	const { handler } = registeredGuard(context);
	const keys = ['theme-a'];

	await assert.rejects(() => handler(keys), (error) => {
		assert.ok(error instanceof PdfStudioError);
		assert.equal(error.name, 'DirectusError');
		assert.equal(error.status, 503);
		assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
		assert.doesNotMatch(error.message, /used by one or more/);
		return true;
	});
	assert.deepEqual(reads, [], 'nothing is queried before initialization vouched for the schema');
	assert.equal(isReady(), false);
});

test('S2: a query-less delete payload still passes through while the readiness gate is closed', async () => {
	resetReadiness();

	const { context, reads } = fakeHost();
	const payload = [];

	assert.equal(await registeredGuard(context).handler(payload), payload);
	assert.deepEqual(reads, []);
});

test('S2: a query-less delete payload passes through without a preflight', async () => {
	resetReadiness();
	markReady();

	const { context, reads } = fakeHost();

	await registeredGuard(context).handler([]);

	assert.deepEqual(reads, []);
});

test('S2: a failed preflight read is an error, never a silent delete', async () => {
	resetReadiness();
	markReady();

	const { context } = fakeHost({ failRead: 'connection terminated' });

	await assert.rejects(() => registeredGuard(context).handler(['theme-a']), /connection terminated/);
});
