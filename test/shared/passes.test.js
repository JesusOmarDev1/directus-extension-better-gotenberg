import assert from 'node:assert/strict';
import test from 'node:test';

import { createDataPort } from '../../src/generate/directus.ts';
import { optimizeStage, unreadablePasses } from '../../src/shared/passes.ts';
import { SETTINGS_SEED } from '../../src/shared/schema/definition.ts';

/** S5: the pass columns as the data port narrows them, and the installation default. */

async function storedPasses(value) {
	return (await storedRow(value)).optimize_passes;
}

async function storedRow(value) {
	const port = createDataPort({
		services: {
			ItemsService: class {
				async readByQuery() {
					return [{ gotenberg_url: 'http://g', optimize_passes: value }];
				}
			},
		},
		database: {},
		accountability: null,
		getSchema: async () => ({}),
	});

	return port.readSettings();
}

test('S5: a stored pass object is narrowed to the five columns, anything but a boolean as null', async () => {
	assert.deepEqual(await storedPasses({ dedup: false, subset_fonts: 'no', extra: true }), {
		object_streams: null,
		dedup: false,
		recompress_images: null,
		compress_streams: null,
		subset_fonts: null,
	});

	for (const value of [null, undefined, 'dedup']) assert.equal(await storedPasses(value), null);
});

test('S5: the seeded settings row turns on three passes', () => {
	assert.deepEqual(SETTINGS_SEED.optimize_passes, ['object_streams', 'dedup', 'compress_streams']);
});

test('a stored pass list reaches the engine stage, so unticked passes stay off', async () => {
	for (const list of [['dedup'], []]) {
		assert.deepEqual(await storedPasses(list), list);
	}

	assert.deepEqual(optimizeStage(await storedPasses(['dedup'])), {
		op: 'optimize',
		objectStreams: false,
		dedup: true,
		recompressImages: false,
		compressStreams: false,
		subsetFonts: false,
	});
});

test('S19: only a value that is no list, object or empty counts as unreadable, and it reaches the settings row', async () => {
	for (const value of [null, undefined, [], ['dedup'], ['unknown'], {}, { dedup: 'no' }]) {
		assert.equal(unreadablePasses(value), false, JSON.stringify(value));
		assert.equal('unreadable_passes' in await storedRow(value), false, JSON.stringify(value));
	}

	for (const value of ['dedup', '', 0, false, ['dedup', 1], [null]]) {
		assert.equal(unreadablePasses(value), true, JSON.stringify(value));
		assert.equal((await storedRow(value)).unreadable_passes, true, JSON.stringify(value));
	}
});
