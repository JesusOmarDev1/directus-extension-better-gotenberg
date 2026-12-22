import test from 'node:test';
import assert from 'node:assert/strict';

import { createAccountableDataPort } from '../../src/generate/accountable.ts';
import { createDataPort } from '../../src/generate/directus.ts';
import { MAX_LOGO_BYTES } from '../../src/shared/limits.ts';
import { PNG_BYTES } from './support.js';

const LOGO_ID = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';
const ACCOUNTABILITY = { user: 'u1', role: 'editor', admin: false };

/**
 * A storage-like stream: async iterable, with a `destroy` spy the adapter must call
 * on every exit. `readAfterDestroy` proves the adapter stops pulling when it hits the cap.
 */
function fakeStream(chunks, { failAt } = {}) {
	const state = { destroyed: 0, yielded: 0 };

	const stream = {
		async *[Symbol.asyncIterator]() {
			for (const chunk of chunks) {
				if (state.destroyed > 0) throw new Error('read after destroy');
				state.yielded += 1;
				if (failAt !== undefined && state.yielded === failAt) throw new Error('stream failed');
				yield chunk;
			}
		},
		destroy() {
			state.destroyed += 1;
		},
	};

	return { stream, state };
}

function fakeContext({ assets, accountability = ACCOUNTABILITY, throwOnConstruct = false, missingAssets = false, templateRow } = {}) {
	const assetsCreated = [];
	const assetsCalls = [];
	const itemCalls = [];
	let schemaReads = 0;

	class AssetsService {
		constructor(options) {
			this.options = options;
			assetsCreated.push(options);

			if (throwOnConstruct) throw new Error('storage unavailable');
		}

		async getAsset(id) {
			assetsCalls.push(String(id));

			const entry = typeof assets === 'function' ? assets(id) : assets;

			if (entry instanceof Error) throw entry;
			if (entry === undefined) throw new Error('Forbidden');

			return entry;
		}
	}

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
			itemCalls.push({ collection, options });
		}

		async readOne() {
			return templateRow ?? null;
		}

		async readByQuery() {
			return [];
		}

		async readMany() {
			return [];
		}
	}

	class CollectionsService {
		constructor(options) {
			this.options = options;
		}

		async readOne() {
			return null;
		}
	}

	return {
		assetsCreated,
		assetsCalls,
		itemCalls,
		schemaReads: () => schemaReads,
		context: {
			services: missingAssets ? { ItemsService, CollectionsService } : { ItemsService, CollectionsService, AssetsService },
			database: { knex: true },
			accountability,
			getSchema: async () => {
				schemaReads += 1;

				return { collections: {}, relations: [] };
			},
		},
	};
}

test('S2: readTemplateById carries the nullable logo UUID and never invents one', async () => {
	const withLogo = fakeContext({ templateRow: { id: 7, html: '<p>x</p>', theme: null, logo: LOGO_ID } });
	const row = await createDataPort(withLogo.context).readTemplateById('7');

	assert.equal(row.logo, LOGO_ID);

	for (const missing of [{ id: 7, html: '<p>x</p>', theme: null }, { id: 7, html: '<p>x</p>', theme: null, logo: null }, { id: 7, logo: '   ' }]) {
		const fake = fakeContext({ templateRow: missing });
		const result = await createDataPort(fake.context).readTemplateById('7');

		assert.equal(result.logo, null, JSON.stringify(missing));
	}
});

test('S2/S7: readLogoById uses Directus AssetsService under the requester accountability and closes the stream', async () => {
	const { stream, state } = fakeStream([PNG_BYTES]);
	const fake = fakeContext({ assets: { stream, file: { type: 'image/png' }, stat: { size: PNG_BYTES.length } } });
	const port = createDataPort(fake.context);

	const result = await port.readLogoById(LOGO_ID);

	assert.deepEqual(result, { state: 'ok', bytes: PNG_BYTES, type: 'image/png' });
	assert.deepEqual(fake.assetsCalls, [LOGO_ID]);
	assert.equal(fake.assetsCreated.length, 1);
	assert.equal(fake.assetsCreated[0].accountability, ACCOUNTABILITY, 'the asset read carries the requester accountability');
	assert.equal(fake.assetsCreated[0].knex, fake.context.database);
	assert.equal(state.destroyed, 1, 'the stream is closed after a successful read');
	assert.equal(fake.schemaReads(), 1, 'the per-request schema is resolved once');
});

test('S2/S7: the accountable port never routes a logo read through the system port or a null accountability', async () => {
	const { stream, state } = fakeStream([PNG_BYTES]);
	const fake = fakeContext({ assets: { stream, file: { type: 'image/png' } } });
	const port = createAccountableDataPort(fake.context, ACCOUNTABILITY);

	const result = await port.readLogoById(LOGO_ID);

	assert.deepEqual(result, { state: 'ok', bytes: PNG_BYTES, type: 'image/png' });
	assert.equal(fake.assetsCreated.length, 1);
	assert.equal(fake.assetsCreated[0].accountability, ACCOUNTABILITY);
	assert.equal(fake.assetsCreated.every((options) => options.accountability !== null && options.accountability !== undefined), true);
	assert.equal(state.destroyed, 1);

	const nullAccount = fakeContext({ assets: { stream: fakeStream([PNG_BYTES]).stream, file: { type: 'image/png' } } });
	const nullPort = createDataPort({ ...nullAccount.context, accountability: null });

	assert.deepEqual(await nullPort.readLogoById(LOGO_ID), { state: 'unreadable' });
	assert.deepEqual(nullAccount.assetsCreated, [], 'a null accountability never builds an AssetsService');

	const composedNull = fakeContext({ assets: { stream: fakeStream([PNG_BYTES]).stream, file: { type: 'image/png' } } });
	const composed = createAccountableDataPort({ ...composedNull.context, accountability: null }, null);

	assert.deepEqual(await composed.readLogoById(LOGO_ID), { state: 'unreadable' });
	assert.deepEqual(composedNull.assetsCreated, [], 'the composed port never falls back to a system asset read');
});

test('S2: a stream larger than 512 KiB is refused at the bound, stops reading and is closed', async () => {
	const exact = fakeStream([new Uint8Array(MAX_LOGO_BYTES)]);
	const exactFake = fakeContext({ assets: { stream: exact.stream, file: { type: 'image/png' } } });
	const exactResult = await createDataPort(exactFake.context).readLogoById(LOGO_ID);

	assert.equal(exactResult.state, 'ok');
	assert.equal(exactResult.bytes.byteLength, MAX_LOGO_BYTES, 'exactly 512 KiB is accepted');
	assert.equal(exact.state.destroyed, 1);

	const chunks = [new Uint8Array(MAX_LOGO_BYTES), Uint8Array.of(1), Uint8Array.of(2)];
	const over = fakeStream(chunks);
	const overFake = fakeContext({ assets: { stream: over.stream, file: { type: 'image/png' } } });
	const overResult = await createDataPort(overFake.context).readLogoById(LOGO_ID);

	assert.deepEqual(overResult, { state: 'too-large' });
	assert.equal(over.state.yielded, 2, 'the read stops as soon as the bound is exceeded');
	assert.equal(over.state.destroyed, 1, 'the oversized stream is closed');
});

test('S2: stream failures and missing storage are unreadable diagnostics and close what was opened', async () => {
	const failed = fakeStream([PNG_BYTES, PNG_BYTES], { failAt: 2 });
	const failedFake = fakeContext({ assets: { stream: failed.stream, file: { type: 'image/png' } } });
	const failedResult = await createDataPort(failedFake.context).readLogoById(LOGO_ID);

	assert.deepEqual(failedResult, { state: 'unreadable' });
	assert.equal(failed.state.destroyed, 1, 'a failing stream is closed');

	const forbidden = fakeContext({ assets: new Error('Forbidden') });
	assert.deepEqual(await createDataPort(forbidden.context).readLogoById(LOGO_ID), { state: 'unreadable' });

	const missing = fakeContext({ missingAssets: true });
	assert.deepEqual(await createDataPort(missing.context).readLogoById(LOGO_ID), { state: 'unreadable' });
	assert.deepEqual(missing.assetsCalls, [], 'no fallback asset service or HTTP request is attempted');

	const constructError = fakeContext({ assets: {}, throwOnConstruct: true });
	assert.deepEqual(await createDataPort(constructError.context).readLogoById(LOGO_ID), { state: 'unreadable' });

	const badStream = fakeContext({ assets: { stream: null, file: { type: 'image/png' } } });
	assert.deepEqual(await createDataPort(badStream.context).readLogoById(LOGO_ID), { state: 'unreadable' });
});

test('S2: the adapter preserves the declared MIME for the logo validator', async () => {
	for (const type of ['image/jpeg', null, undefined]) {
		const { stream } = fakeStream([PNG_BYTES]);
		const fake = fakeContext({ assets: { stream, file: type === undefined ? {} : { type } } });
		const result = await createDataPort(fake.context).readLogoById(LOGO_ID);

		assert.equal(result.state, 'ok');
		assert.equal(result.type, type ?? null, String(type));
	}
});
