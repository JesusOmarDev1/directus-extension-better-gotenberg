import test from 'node:test';
import assert from 'node:assert/strict';

import { templateAssignmentId, templateAssignmentValue } from '../../src/shared/template-assignment.ts';

test('S2: the stored {key, collection} value resolves to the integer template id', () => {
	assert.equal(templateAssignmentId({ key: 7, collection: 'pdf_templates' }), 7);
	assert.equal(templateAssignmentId({ key: '7', collection: 'pdf_templates' }), 7);
	assert.equal(templateAssignmentId('{"key":7,"collection":"pdf_templates"}'), 7);
	assert.deepEqual(templateAssignmentValue(7), { key: 7, collection: 'pdf_templates' });
});

test('S2: a malformed stored value behaves as not assigned', () => {
	const collection = 'pdf_templates';
	const malformed = [
		null, undefined, '', 7, '7', 'abc', '{', [], {}, { key: 7 }, { key: 7, collection: 'invoices' },
		{ collection }, { key: null, collection }, { key: 0, collection }, { key: -1, collection },
		{ key: 1.5, collection }, { key: 'x', collection },
	];

	for (const value of malformed) assert.equal(templateAssignmentId(value), null, JSON.stringify(value));
});
