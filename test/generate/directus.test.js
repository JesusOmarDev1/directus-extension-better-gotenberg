import test from 'node:test';
import assert from 'node:assert/strict';

import { createDataPort } from '../../src/generate/directus.ts';
import { createAccountableDataPort } from '../../src/generate/accountable.ts';

/**
 * A stand-in for the host's `ItemsService`: it records the collection and options it
 * was built with and answers from a fixed table. No database is involved.
 */
function fakeContext({ tables = {}, primary = 'id', fail = {}, accountability = { user: 'u1', role: 'r1' }, collections = {} } = {}) {
	const constructed = [];
	const queries = [];
	const collectionReads = [];

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
			this.entry = { service: 'ItemsService', collection, options };
			constructed.push(this.entry);
		}

		async readByQuery(query) {
			queries.push({ collection: this.collection, query });

			if (fail[`query:${this.collection}`]) throw new Error(fail[`query:${this.collection}`]);

			return tables[this.collection] ?? [];
		}

		async readOne(key, query) {
			// The one system read of a template: its two administrator-owned settings.
			if (this.collection === 'pdf_templates' && this.options.accountability === null) {
				this.entry.configuration = query?.fields?.join() === 'pdf_password_field,pdf_watermark';
			}

			if (fail[`readOne:${this.collection}`]) throw new Error(fail[`readOne:${this.collection}`]);

			return (tables[this.collection] ?? []).find((row) => String(row[primary]) === String(key)) ?? null;
		}

		async readMany(keys, query) {
			queries.push({ collection: this.collection, keys: [...keys], query });

			const rows = tables[this.collection] ?? [];

			return rows.filter((row) => keys.map(String).includes(String(row[primary])));
		}
	}

	/** The host service that answers the collection metadata, never `ItemsService` on `directus_collections`. */
	class CollectionsService {
		constructor(options) {
			this.options = options;
			constructed.push({ service: 'CollectionsService', collection: 'directus_collections', options });
		}

		async readOne(collection) {
			collectionReads.push(collection);

			if (fail.collections) throw new Error(fail.collections);

			return collections[collection] ?? null;
		}
	}

	return {
		constructed,
		queries,
		collectionReads,
		accountability,
		context: {
			services: { ItemsService, CollectionsService },
			database: { knex: true },
			getSchema: async () => ({
				collections: { invoices: { primary, singleton: false }, pdf_settings: { primary, singleton: true } },
				relations: [],
			}),
			accountability,
		},
	};
}

test('S7/S2/S4: only the settings, assignment and two template settings are system reads; user data reads keep the request accountability', async () => {
	const tables = {
		pdf_settings: [{ id: 1, gotenberg_url: 'http://g:3000' }],
		pdf_templates: [{ id: 7, html: '<p>x</p>' }],
		pdf_themes: [{ id: 3, name: 'T', css: '' }],
		invoices: [{ id: 'r1' }],
	};
	const collections = { invoices: { meta: { pdf_studio_template: 7 } } };

	// The raw port: the assignment lookup is system-scoped on its own, so no caller can
	// reach collection metadata with it; user data keeps the context accountability.
	const fake = fakeContext({ tables, collections });
	const data = createDataPort(fake.context);

	await data.readCollectionTemplate('invoices');
	await data.readTemplateById('7');
	await data.readThemeById('3');
	await data.readRecords('invoices', ['r1']);

	const forCollection = (name) => fake.constructed.filter((entry) => entry.collection === name && !entry.configuration);

	assert.ok(forCollection('directus_collections').length > 0, 'directus_collections is read');
	assert.ok(
		forCollection('directus_collections').every((entry) => entry.options.accountability === null),
		'the assignment lookup is system-scoped',
	);

	for (const scoped of ['pdf_templates', 'pdf_themes', 'invoices']) {
		assert.ok(forCollection(scoped).length > 0, `${scoped} is read`);
		assert.ok(
			forCollection(scoped).every((entry) => entry.options.accountability === fake.accountability),
			`${scoped} keeps the request accountability`,
		);
	}

	// The production port the endpoint hands out: pdf_settings joins the assignment as
	// the only two system reads, everything else stays with the requester.
	const composed = fakeContext({ tables, collections });
	const port = createAccountableDataPort(composed.context, composed.accountability);

	await port.readSettings();
	await port.readCollectionTemplate('invoices');
	await port.readTemplateById('7');
	await port.readThemeById('3');
	await port.readRecords('invoices', ['r1']);

	const composedFor = (name) => composed.constructed.filter((entry) => entry.collection === name && !entry.configuration);

	for (const system of ['pdf_settings', 'directus_collections']) {
		assert.ok(composedFor(system).length > 0, `${system} is read`);
		assert.ok(
			composedFor(system).every((entry) => entry.options.accountability === null),
			`${system} is read as system configuration`,
		);
	}

	for (const scoped of ['pdf_templates', 'pdf_themes', 'invoices']) {
		assert.ok(composedFor(scoped).length > 0, `${scoped} is read`);
		assert.ok(
			composedFor(scoped).every((entry) => entry.options.accountability === composed.accountability),
			`${scoped} keeps the request accountability`,
		);
	}
});

test('S4: settings are the pdf_settings singleton row', async () => {
	const fake = fakeContext({ tables: { pdf_settings: [{ id: 1, gotenberg_url: 'http://g:3000', filename_prefix: 'x-' }] } });

	const row = await createDataPort(fake.context).readSettings();

	assert.equal(row.gotenberg_url, 'http://g:3000');
	assert.deepEqual(fake.queries[0].query, { limit: 1 });
});

test('S2: the assignment is read from the collection metadata through CollectionsService, never from directus_collections items', async () => {
	const fake = fakeContext({ collections: { invoices: { meta: { pdf_studio_template: 7, note: 'Sales' } } } });

	const assignment = await createDataPort(fake.context).readCollectionTemplate('invoices');

	assert.deepEqual(assignment, { state: 'assigned', templateId: 7 });
	assert.deepEqual(fake.collectionReads, ['invoices']);
	assert.deepEqual(fake.queries, [], 'no item query is made against directus_collections');
	assert.ok(
		fake.constructed
			.filter((entry) => entry.service === 'ItemsService')
			.every((entry) => entry.collection !== 'directus_collections'),
		'the metadata is not read with ItemsService',
	);
	assert.ok(
		fake.constructed.some(
			(entry) => entry.service === 'CollectionsService' && entry.options.accountability === null,
		),
		'the assignment read is system-scoped, so an API-only caller needs no directus_collections permission',
	);
});

test('S2: only the assigned template id leaves the metadata read, never the rest of the collection configuration', async () => {
	const fake = fakeContext({
		collections: {
			invoices: {
				collection: 'invoices',
				meta: {
					pdf_studio_template: 7,
					note: 'Internal sales note',
					icon: 'receipt',
					translations: [{ language: 'en-US', translation: 'Secret label' }],
				},
				schema: { name: 'invoices' },
			},
		},
	});

	const assignment = await createDataPort(fake.context).readCollectionTemplate('invoices');

	assert.deepEqual(assignment, { state: 'assigned', templateId: 7 });
	assert.deepEqual(Object.keys(assignment).sort(), ['state', 'templateId'], 'the port returns the id and nothing else');
	assert.equal(JSON.stringify(assignment).includes('Internal sales note'), false);
});

test('S2: a collection without an assignment is unassigned, not derived from its templates', async () => {
	const missing = createDataPort(fakeContext({ collections: { invoices: { meta: { pdf_studio_template: null } } } }).context);
	const absent = createDataPort(fakeContext({ collections: { invoices: { meta: {} } } }).context);
	const unknown = createDataPort(fakeContext({ collections: {} }).context);

	assert.deepEqual(await missing.readCollectionTemplate('invoices'), { state: 'unassigned' });
	assert.deepEqual(await absent.readCollectionTemplate('invoices'), { state: 'unassigned' });
	assert.deepEqual(await unknown.readCollectionTemplate('invoices'), { state: 'unassigned' });
});

test('S2: an unreadable or malformed assignment fails closed', async () => {
	const forbidden = createDataPort(fakeContext({ fail: { collections: 'Forbidden' } }).context);
	const malformed = createDataPort(fakeContext({ collections: { invoices: { meta: { pdf_studio_template: 'abc' } } } }).context);

	assert.deepEqual(await forbidden.readCollectionTemplate('invoices'), { state: 'unreadable' });
	assert.deepEqual(await malformed.readCollectionTemplate('invoices'), { state: 'unreadable' });
});

test('S7: a template or theme the user cannot read comes back as null instead of an exception', async () => {
	const fake = fakeContext({ fail: { 'readOne:pdf_templates': 'Forbidden', 'readOne:pdf_themes': 'Forbidden' } });
	const data = createDataPort(fake.context);

	assert.equal(await data.readTemplateById('7'), null);
	assert.equal(await data.readThemeById('3'), null);
});

test('S3: readTemplateById drops a legacy collection value and returns generation fields only', async () => {
	const fake = fakeContext({
		tables: { pdf_templates: [{ id: 7, collection: 'quotes', html: '<p>x</p>', css: null, theme: null }] },
	});

	const row = await createDataPort(fake.context).readTemplateById('7');

	assert.equal(row.id, 7);
	assert.equal(row.html, '<p>x</p>');
	assert.equal('collection' in row, false, 'templates are not bound to a collection');
});

test('S4: records are read in selection order even when the host returns them unordered', async () => {
	const rows = [
		{ uuid: 'c', title: 'Tres' },
		{ uuid: 'a', title: 'Uno' },
		{ uuid: 'b', title: 'Dos' },
	];

	const fake = fakeContext({ tables: { invoices: rows }, primary: 'uuid' });
	const ordered = await createDataPort(fake.context).readRecords('invoices', ['a', 'b', 'c']);

	assert.deepEqual(
		ordered.map((row) => row.uuid),
		['a', 'b', 'c'],
	);
	assert.deepEqual(fake.queries[0].keys, ['a', 'b', 'c']);
	assert.deepEqual(fake.queries[0].query, { fields: ['*', '*.*'] }, 'related items are read through the same accountability');
});

test('S7: a record the user cannot read keeps its position as null, so the id can be reported', async () => {
	const fake = fakeContext({ tables: { invoices: [{ id: 'a' }, { id: 'c' }] } });

	const rows = await createDataPort(fake.context).readRecords('invoices', ['a', 'b', 'c']);

	assert.deepEqual(
		rows.map((row) => (row === null ? null : row.id)),
		['a', null, 'c'],
	);
});

test('S11: a forbidden record read answers every id as unreadable, and other errors still throw', async () => {
	const failing = (code) => {
		const { context } = fakeContext();
		context.services.ItemsService = class {
			async readMany() { throw Object.assign(new Error('no'), { name: 'DirectusError', code }); }
		};
		return createDataPort(context);
	};

	assert.deepEqual(await failing('FORBIDDEN').readRecords('invoices', ['a', 'b']), [null, null]);
	await assert.rejects(() => failing('INVALID_QUERY').readRecords('invoices', ['a']), /no/);
});
