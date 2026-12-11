import test from 'node:test';
import assert from 'node:assert/strict';

import { createDataPort } from '../../src/generate/directus.ts';

/**
 * A stand-in for the host's `ItemsService`: it records the collection and options it
 * was built with and answers from a fixed table. No database is involved.
 */
function fakeContext({ tables = {}, primary = 'id', fail = {}, accountability = { user: 'u1', role: 'r1' } } = {}) {
	const constructed = [];
	const queries = [];

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
			constructed.push({ collection, options });
		}

		async readByQuery(query) {
			queries.push({ collection: this.collection, query });

			if (fail[`query:${this.collection}`]) throw new Error(fail[`query:${this.collection}`]);

			return tables[this.collection] ?? [];
		}

		async readOne(key) {
			if (fail[`readOne:${this.collection}`]) throw new Error(fail[`readOne:${this.collection}`]);

			return (tables[this.collection] ?? []).find((row) => String(row[primary]) === String(key)) ?? null;
		}

		async readMany(keys, query) {
			queries.push({ collection: this.collection, keys: [...keys], query });

			const rows = tables[this.collection] ?? [];

			return rows.filter((row) => keys.map(String).includes(String(row[primary])));
		}
	}

	return {
		constructed,
		queries,
		accountability,
		context: {
			services: { ItemsService },
			database: { knex: true },
			getSchema: async () => ({
				collections: { invoices: { primary, singleton: false }, pdf_settings: { primary, singleton: true } },
				relations: [],
			}),
			accountability,
		},
	};
}

test('S7: every read is made with the request accountability, never as system', async () => {
	const fake = fakeContext({ tables: { pdf_settings: [{ id: 1, gotenberg_url: 'http://g:3000' }] } });
	const data = createDataPort(fake.context);

	await data.readSettings();
	await data.readTemplatesForCollection('invoices');
	await data.readThemeById('3');

	assert.ok(fake.constructed.length >= 3);

	for (const built of fake.constructed) {
		assert.equal(built.options.accountability, fake.accountability, `${built.collection} uses the request accountability`);
		assert.notEqual(built.options.accountability, null);
	}
});

test('S4: settings are the pdf_settings singleton row', async () => {
	const fake = fakeContext({ tables: { pdf_settings: [{ id: 1, gotenberg_url: 'http://g:3000', filename_prefix: 'x-' }] } });

	const row = await createDataPort(fake.context).readSettings();

	assert.equal(row.gotenberg_url, 'http://g:3000');
	assert.deepEqual(fake.queries[0].query, { limit: 1 });
});

test('S4: template resolution reads at most two candidates from the record collection', async () => {
	const fake = fakeContext({ tables: { pdf_templates: [{ id: 7, collection: 'invoices', html: '<p>x</p>', css: null, theme: null }] } });

	const rows = await createDataPort(fake.context).readTemplatesForCollection('invoices');

	assert.equal(rows.length, 1);
	assert.deepEqual(fake.queries[0].query, { filter: { collection: { _eq: 'invoices' } }, limit: 2 });
});

test('S7: a template or theme the user cannot read comes back as null instead of an exception', async () => {
	const fake = fakeContext({ fail: { 'readOne:pdf_templates': 'Forbidden', 'readOne:pdf_themes': 'Forbidden' } });
	const data = createDataPort(fake.context);

	assert.equal(await data.readTemplateById('7'), null);
	assert.equal(await data.readThemeById('3'), null);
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
