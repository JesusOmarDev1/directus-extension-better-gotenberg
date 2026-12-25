import test from 'node:test';
import assert from 'node:assert/strict';

import { createDirectusPort } from '../../src/shared/schema/directus.ts';

const OLD = 'pdf_studio_template';
const NEW = 'pdf_studio_template_ref';
const ref = (key) => ({ key, collection: 'pdf_templates' });

/** `directus_collections` metadata behind the host's CollectionsService. */
function host(metas, { fail } = {}) {
	const writes = [];
	const port = createDirectusPort({
		database: {},
		async getSchema() {
			return { collections: {}, relations: [] };
		},
		services: {
			CollectionsService: class {
				async readByQuery() {
					return Object.entries(metas).map(([collection, meta]) => ({ collection, meta: meta && { ...meta } }));
				}
				async updateOne(collection, payload) {
					if (fail?.(collection, payload.meta)) throw new Error('write refused');
					writes.push([collection, payload.meta]);
					Object.assign(metas[collection], payload.meta);
				}
			},
		},
		logger: { info() {}, error() {} },
	});

	return { port, writes };
}

test('S2: one write copies an integer assignment and clears it; a second run writes nothing', async () => {
	const metas = { invoices: { [OLD]: 7, [NEW]: null }, plain: { [OLD]: null, [NEW]: null }, table: null };
	const { port, writes } = host(metas);

	assert.equal(await port.migrateCollectionTemplates(), 1);
	assert.deepEqual(writes, [['invoices', { [NEW]: ref(7), [OLD]: null }]]);
	assert.equal(await port.migrateCollectionTemplates(), 0);
	assert.equal(writes.length, 1);

	// S2: an assignment cleared in the new field never comes back.
	metas.invoices[NEW] = null;
	assert.equal(await port.migrateCollectionTemplates(), 0);
	assert.equal(metas.invoices[NEW], null);
});

test('S2: an existing new value wins over a leftover old one', async () => {
	const metas = { invoices: { [OLD]: 7, [NEW]: ref(9) } };
	const { port, writes } = host(metas);

	await port.migrateCollectionTemplates();

	assert.deepEqual(writes, [['invoices', { [OLD]: null }]]);
	assert.deepEqual(metas.invoices[NEW], ref(9));
});

test('S2: the old value stays when the new one is unreadable or the write is refused', async () => {
	const broken = host({ invoices: { [OLD]: 7, [NEW]: { key: 'x' } } });

	await broken.port.migrateCollectionTemplates();
	assert.deepEqual(broken.writes, []);

	const metas = { invoices: { [OLD]: 7, [NEW]: null } };
	const refused = host(metas, { fail: (_, meta) => NEW in meta });

	await assert.rejects(refused.port.migrateCollectionTemplates(), /write refused/);
	assert.deepEqual(metas.invoices, { [OLD]: 7, [NEW]: null });
	assert.deepEqual(refused.writes, []);
});
