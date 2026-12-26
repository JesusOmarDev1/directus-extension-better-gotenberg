import test from 'node:test';
import assert from 'node:assert/strict';

import { withConversionSlot } from '../../src/generate/slots.ts';

test('S17: six conversions run, 32 wait, the next is busy, and an aborted waiter frees its place', async () => {
	const held = [];
	const order = [];
	const controller = new AbortController();
	const run = (id, signal) => withConversionSlot(signal, () => new Promise((resolve) => {
		order.push(id);
		held.push(resolve);
	}));
	const runs = Array.from({ length: 37 }, (_, id) => run(id));
	const leaving = run('leaving', controller.signal);

	assert.equal(held.length, 6);
	await assert.rejects(run('over'), (error) => error.code === 'PDF_STUDIO_ENGINE_BUSY' && /conversion queue full/.test(error.name));
	controller.abort();
	await assert.rejects(leaving, { name: 'AbortError' });
	runs.push(run(37));

	while (order.length < 38 || held.length > 0) {
		held.shift()?.();
		await new Promise((resolve) => setImmediate(resolve));
		assert.ok(held.length <= 6);
	}

	await Promise.all(runs);
	assert.deepEqual(order, Array.from({ length: 38 }, (_, id) => id));
});
