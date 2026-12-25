import test from 'node:test';
import assert from 'node:assert/strict';

import { previewHtml } from '../../src/generate/record.ts';
import { fakeDataPort } from './support.js';

test('S10: a filtered and sorted loop asks the record query for its list and fields, in the template language', async () => {
	const data = fakeDataPort({
		templatesForCollection: [{
			id: 7,
			html: '<p>{{#each $lines where(product.active) sort(product.name)}}{{ @item.product.name }};{{/each}}{{count($lines where(done))}}</p>',
			theme: 3,
			pdf_language: 'sv',
		}],
		themesById: { 3: { id: 3, name: 'T', css: '' } },
		records: [{ id: 'r1', lines: ['ö', 'z'].map((name) => ({ done: true, product: { active: true, name } })) }],
	});
	const seen = [];
	const read = data.readRecords;

	data.readRecords = (collection, ids, reads) => {
		seen.push({ paths: reads.paths.map((path) => path.join('.')), lists: reads.lists.map((path) => path.join('.')) });
		return read(collection, ids);
	};

	assert.match(await previewHtml({ collection: 'invoices', id: 'r1' }, data), /<p>z;ö;2<\/p>/);
	assert.deepEqual(seen, [{ paths: ['lines', 'lines.product.active', 'lines.product.name', 'lines.done'], lists: ['lines'] }]);
});
