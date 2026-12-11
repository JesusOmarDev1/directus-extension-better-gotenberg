import test from 'node:test';
import assert from 'node:assert/strict';

import { parseRecordIds, runFolderName } from '../../src/operation/options.ts';

test('S4: the flow may pass the selected ids as a list', () => {
	assert.deepEqual(parseRecordIds(['a', 1, 'a', ' b ']), { collection: null, ids: ['a', '1', 'b'] });
	assert.deepEqual(parseRecordIds([]), { collection: null, ids: [] });
});

test('S4: the flow may pass the trigger payload as JSON text', () => {
	assert.deepEqual(parseRecordIds('["a","b"]'), { collection: null, ids: ['a', 'b'] });
	assert.deepEqual(parseRecordIds('{"collection":"invoices","ids":["a","b"]}'), {
		collection: 'invoices',
		ids: ['a', 'b'],
	});
	assert.deepEqual(parseRecordIds('{"ids":"a,b"}'), { collection: null, ids: ['a', 'b'] });
});

test('S4: a plain comma separated string is accepted, and empty input yields nothing', () => {
	assert.deepEqual(parseRecordIds('a, b ,,c'), { collection: null, ids: ['a', 'b', 'c'] });
	assert.deepEqual(parseRecordIds(''), { collection: null, ids: [] });
	assert.deepEqual(parseRecordIds(null), { collection: null, ids: [] });
	assert.deepEqual(parseRecordIds(undefined), { collection: null, ids: [] });
	assert.deepEqual(parseRecordIds({}), { collection: null, ids: [] });
	assert.deepEqual(parseRecordIds(42), { collection: null, ids: [] });
});

test('S5: each run gets its own folder name, derived from the clock and nothing else', () => {
	assert.equal(runFolderName(new Date('2024-05-01T10:20:30.000Z')), 'run-2024-05-01T10-20-30-000Z');
	assert.equal(runFolderName(new Date('2025-12-31T23:59:59.999Z')), 'run-2025-12-31T23-59-59-999Z');
});
