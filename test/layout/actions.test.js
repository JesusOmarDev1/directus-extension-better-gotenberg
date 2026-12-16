import test from 'node:test';
import assert from 'node:assert/strict';

import { collectionDocumentUrl, requestCollectionDocument } from '../../src/layout/actions.ts';

test('S18: the batch sidebar builds the authenticated collection document URL', () => {
	assert.equal(
		collectionDocumentUrl('sales orders', [1, 'a/b'], 'merged'),
		'/pdf-studio/document/sales%20orders?id=1,a%2Fb&output=merged',
	);
	assert.equal(
		collectionDocumentUrl('invoices', ['r1', 'r2'], 'zip'),
		'/pdf-studio/document/invoices?id=r1,r2&output=zip',
	);
});

test('S18: the batch sidebar requests a Blob and keeps the attachment filename', async () => {
	const calls = [];
	const api = {
		async get(url, config) {
			calls.push({ url, config });
			return {
				data: new Blob(['%PDF'], { type: 'application/pdf' }),
				headers: { 'content-disposition': "attachment; filename*=UTF-8''invoice.pdf" },
			};
		},
	};

	const result = await requestCollectionDocument(api, { collection: 'invoices', ids: ['r1', 'r2'], output: 'merged' });

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/pdf-studio/document/invoices?id=r1,r2&output=merged');
	assert.equal(calls[0].config.responseType, 'blob');
	assert.equal(result.filename, 'invoice.pdf');
	assert.equal(result.blob.size, 4);
});
