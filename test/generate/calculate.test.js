import test from 'node:test';
import assert from 'node:assert/strict';

import { previewHtml } from '../../src/generate/record.ts';
import { fakeDataPort } from './support.js';

function port(html, record) {
	const data = fakeDataPort({
		templatesForCollection: [{ id: 7, html, theme: 3 }],
		themesById: { 3: { id: 3, name: 'T', css: '' } },
		records: [record],
	});
	const seen = [];
	const read = data.readRecords;

	data.readRecords = (collection, ids, reads) => {
		seen.push({ paths: reads.paths.map((path) => path.join('.')), lists: reads.lists.map((path) => path.join('.')) });
		return read(collection, ids);
	};

	return { data, seen };
}

const HTML = '<p>{{money sum($lines, qty * product.price) "MXN"}}</p>';

test('S9: a total asks the record query for its list, read whole, and its row fields', async () => {
	const { data, seen } = port(HTML, { id: 'r1', lines: [{ qty: 2, product: { price: '3.5' } }] });

	assert.match(await previewHtml({ collection: 'invoices', id: 'r1' }, data), /MX\$7\.00/);
	assert.deepEqual(seen, [{ paths: ['lines', 'lines.qty', 'lines.product.price'], lists: ['lines'] }]);
});

test('S9: a row that cannot be totalled reaches the requester with its position', async () => {
	const { data } = port(HTML, { id: 'r1', lines: [{ qty: null, product: { price: 1 } }] });

	await assert.rejects(previewHtml({ collection: 'invoices', id: 'r1' }, data), {
		code: 'PDF_STUDIO_FIELD_UNAVAILABLE',
		message: /row 1/,
	});
});
