import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { requestItemDocument } from '../../src/interface/actions.ts';
import { requestCollectionDocument } from '../../src/layout/actions.ts';
import { validateTemplate } from '../../src/render/index.ts';

const source = (path) => readFile(new URL(`../../src/${path}`, import.meta.url), 'utf8');

test('S18: both downloads pass the cancel signal to the API client', async () => {
	const seen = [];
	const api = { async get(url, config) { seen.push(config.signal); return { data: new Blob(['x']) }; } };
	const { signal } = new AbortController();

	await requestItemDocument(api, { collection: 'c', id: '1', signal });
	await requestCollectionDocument(api, { collection: 'c', ids: ['1'], output: 'merged', signal });
	assert.deepEqual(seen, [signal, signal]);
});

test('S18: closing and unmounting abort the run', async () => {
	const item = await source('interface/interface.vue');
	const sidebar = await source('layout/pdf-sidebar.vue');

	assert.match(item, /function closePreview\(\)[\s\S]{0,200}viewer\.close\(\)/);
	assert.match(item, /onBeforeUnmount\(\(\) => \{[\s\S]{0,200}viewer\.destroy\(\)/);
	assert.match(sidebar, /onBeforeUnmount\(\(\) => \{[\s\S]{0,200}runController\?\.abort\(\)/);
});

test('S23: a render that never settles stops blocking the next one', async () => {
	const { createRenderQueue } = await import('../../src/interface/render-queue.ts');
	const queue = createRenderQueue(5);
	const order = [];

	void queue.add(() => new Promise(() => {}));
	await queue.add(async () => { order.push('next'); });
	assert.deepEqual(order, ['next']);
});

test('S23: renders that settle still run one after another', async () => {
	const { createRenderQueue } = await import('../../src/interface/render-queue.ts');
	const queue = createRenderQueue(1000);
	const order = [];
	const slow = queue.add(async () => { await new Promise((r) => setImmediate(r)); order.push('a'); throw new Error('a'); });
	const next = queue.add(async () => { order.push('b'); });

	await assert.rejects(slow, /a/);
	await next;
	await queue.idle();
	assert.deepEqual(order, ['a', 'b']);
});

test('S24: search text is read only up to a fixed size and says so', async () => {
	const { readSearchPages, MAX_SEARCH_CHARS } = await import('../../src/interface/search.ts');
	let reads = 0;
	const page = async () => { reads += 1; return [{ str: 'x'.repeat(MAX_SEARCH_CHARS / 2), eol: false }]; };
	const result = await readSearchPages(10, page, () => true);

	assert.equal(result.truncated, true);
	assert.equal(result.pages.length, 1);
	assert.equal(reads, 2);
	assert.deepEqual(await readSearchPages(1, async () => [], () => true), { pages: [[]], truncated: false });
	assert.equal(await readSearchPages(2, async () => [], () => false), null);
});

test('S20: positions stay right after many markers and lines', () => {
	assert.throws(() => validateTemplate(`${'{{ $a }}\n'.repeat(5000)}ab{{ nope }}`), (error) => error.line === 5001 && error.column === 3);
});

test('the queue is not idle while a render it stopped waiting for still runs', async () => {
	const { createRenderQueue } = await import('../../src/interface/render-queue.ts');
	const queue = createRenderQueue(1);
	let finish;
	let idle = false;

	void queue.add(() => new Promise((resolve) => { finish = resolve; }));
	await queue.add(async () => {});
	const done = queue.idle().then(() => { idle = true; });
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(idle, false);
	finish();
	await done;
});
