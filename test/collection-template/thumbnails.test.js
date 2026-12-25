import test from 'node:test';
import assert from 'node:assert/strict';

import { createThumbnailStore } from '../../src/collection-template/thumbnails.ts';

function setup(fail = {}) {
	const calls = [];
	const created = [];
	const revoked = [];
	const api = {
		async get(url, config) {
			calls.push({ url, config });
			const id = Number(url.split('/').pop());
			if (fail[id]) throw Object.assign(new Error('x'), { response: { status: fail[id] } });
			return { data: `blob-${id}` };
		},
	};
	const urls = {
		createObjectURL: (blob) => { created.push(blob); return `url:${blob}`; },
		revokeObjectURL: (url) => revoked.push(url),
	};
	const states = {};
	const store = createThumbnailStore(api, urls, (id, state) => { states[id] = state; });

	return { store, calls, created, revoked, states };
}

test('S31: thumbnails load once per template, through the authenticated client, as blobs', async () => {
	const { store, calls, states } = setup({ 2: 500, 3: 503 });

	await store.load([1, 2, 3]);
	await store.load([1, 2, 3]);

	assert.deepEqual(calls.map((call) => call.url), ['/pdf-studio/thumbnail/1', '/pdf-studio/thumbnail/2', '/pdf-studio/thumbnail/3']);
	assert.equal(calls[0].config.responseType, 'blob');
	assert.deepEqual(states, {
		1: { status: 'ready', url: 'url:blob-1' },
		2: { status: 'failed' },
		3: { status: 'down' },
	});

	await store.retry([1, 2, 3]);
	assert.equal(calls.length, 5, 'only the failed ones are asked again');
});

test('S31: release revokes every object URL and a late answer creates none', async () => {
	const { store, created, revoked } = setup();

	await store.load([1]);
	const late = store.load([2]);
	store.release();
	await late;

	assert.deepEqual(revoked, ['url:blob-1']);
	assert.deepEqual(created, ['blob-1']);
});

/** A white page with one dark box, as RGBA. */
function page(width, height, box) {
	const data = new Uint8ClampedArray(width * height * 4).fill(255);

	for (let y = box.top; y < box.bottom; y += 1) {
		for (let x = box.left; x < box.right; x += 1) data.set([0, 0, 0], (y * width + x) * 4);
	}

	return data;
}

test('S33: a nearly blank page is framed closer, and no ink is ever cut off', async () => {
	const { pageZoom } = await import('../../src/collection-template/thumbnails.ts');
	const zoom = (box) => pageZoom(page(200, 280, box), 200, 280);

	assert.equal(zoom({ left: 10, top: 10, right: 20, bottom: 15 }), 2.5, 'a few words: capped');
	assert.equal(zoom({ left: 10, top: 10, right: 120, bottom: 40 }), 200 / 130, 'limited by the right edge of the ink');
	assert.equal(zoom({ left: 10, top: 10, right: 40, bottom: 270 }), 1, 'ink down to the foot keeps the whole page');
	assert.equal(zoom({ left: 0, top: 0, right: 200, bottom: 20 }), 1, 'full width keeps the whole page');
	assert.equal(zoom({ left: 0, top: 0, right: 0, bottom: 0 }), 1, 'a blank page stays a page');
});

test('a finished request is no longer tracked, so release does not abort it', async () => {
	const { store, calls } = setup({ 2: 500 });

	await store.load([1, 2]);
	store.release();

	assert.deepEqual(calls.map((call) => call.config.signal.aborted), [false, false]);
});
