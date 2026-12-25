import test from 'node:test';
import assert from 'node:assert/strict';

import { collectionTemplateId, templateAssignmentId, templateAssignmentValue } from '../../src/shared/template-assignment.ts';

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

test('S2: an integer assignment the migration has not moved yet still resolves', () => {
	const ref = (key) => ({ key, collection: 'pdf_templates' });

	assert.equal(collectionTemplateId({ pdf_studio_template: 7 }), 7);
	assert.equal(collectionTemplateId({ pdf_studio_template: 7, pdf_studio_template_ref: null }), 7);
	assert.equal(collectionTemplateId({ pdf_studio_template: 7, pdf_studio_template_ref: ref(9) }), 9, 'the new value wins');
	assert.equal(collectionTemplateId({ pdf_studio_template: 7, pdf_studio_template_ref: { key: 'x' } }), null, 'malformed is not assigned');
	assert.equal(collectionTemplateId({ pdf_studio_template: null, pdf_studio_template_ref: null }), null);
	assert.equal(collectionTemplateId(null), null);
});
