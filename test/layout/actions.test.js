import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	collectionDocumentUrl,
	collectionTemplateSelection,
	CollectionDocumentError,
	exceedsBatchCeiling,
	fetchCollectionTemplates,
	requestCollectionDocument,
} from '../../src/layout/actions.ts';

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

test('S21: the collection document URL carries the selected template query parameter', () => {
	assert.equal(
		collectionDocumentUrl('invoices', ['r1', 'r2'], 'merged', '7'),
		'/pdf-studio/document/invoices?id=r1,r2&output=merged&template=7',
	);
	assert.equal(
		collectionDocumentUrl('invoices', ['r1'], 'zip', 'template/7'),
		'/pdf-studio/document/invoices?id=r1&output=zip&template=template%2F7',
	);
	assert.equal(
		collectionDocumentUrl('invoices', ['r1'], 'merged', ''),
		'/pdf-studio/document/invoices?id=r1&output=merged',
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
	assert.equal(calls[0].config.headers['Directus-Locale'], 'en-US');
	assert.equal(result.filename, 'invoice.pdf');
	assert.equal(result.blob.size, 4);
});

test('S21/S22: the sidebar document request uses the chosen template and sends Directus-Locale from the resolved locale', async () => {
	const calls = [];
	const api = {
		async get(url, config) {
			calls.push({ url, config });
			return {
				data: new Blob(['%PDF'], { type: 'application/pdf' }),
				headers: { 'content-disposition': 'attachment; filename="acme-2-documents.pdf"' },
			};
		},
	};

	await requestCollectionDocument(api, {
		collection: 'invoices',
		ids: ['r1', 'r2'],
		output: 'merged',
		templateId: '7',
		locale: 'es-MX',
	});

	assert.equal(calls[0].url, '/pdf-studio/document/invoices?id=r1,r2&output=merged&template=7');
	assert.equal(calls[0].config.headers['Directus-Locale'], 'es-MX');
});

test('S21: templates are listed with id, name and collection, paginated and filtered to the collection client-side', async () => {
	const calls = [];
	const firstPage = Array.from({ length: 100 }, (unused, index) => ({
		id: index + 1,
		name: index === 0 ? 'Invoices' : null,
		collection: 'invoices',
	}));
	const api = {
		async get(url, config) {
			calls.push({ url, config });
			const { offset } = config.params;
			if (offset === 0) {
				return {
					data: {
						data: [...firstPage, { id: 999, name: 'Other', collection: 'quotes' }],
						meta: { filter_count: 101 },
					},
				};
			}

			return {
				data: {
					data: [{ id: 101, name: null, collection: 'invoices' }],
					meta: { filter_count: 101 },
				},
			};
		},
	};

	const rows = await fetchCollectionTemplates(api, 'invoices');

	assert.deepEqual(calls.map((call) => call.url), ['/items/pdf_templates', '/items/pdf_templates']);
	assert.deepEqual(calls[0].config.params.fields, ['id', 'name', 'collection']);
	assert.deepEqual(calls[0].config.params.filter, { collection: { _eq: 'invoices' } });
	assert.deepEqual(calls.map((call) => call.config.params.offset), [0, 100]);
	assert.equal(calls[0].config.params.limit, 100);
	assert.equal(rows.length, 101);
	assert.equal(rows.some((row) => row.id === 999), false, 'another collection is filtered out client-side');
	assert.equal(rows[0].name, 'Invoices');
	assert.equal(rows[100].id, 101);
});

test('S21: the sidebar auto-selects a single template and never guesses when several are available', () => {
	assert.equal(collectionTemplateSelection([{ id: 11 }], ''), '11');
	assert.equal(collectionTemplateSelection([{ id: 11 }], '99'), '11');
	assert.equal(collectionTemplateSelection([{ id: 11 }, { id: 12 }], ''), '');
	assert.equal(collectionTemplateSelection([{ id: 11 }, { id: 12 }], '12'), '12');
	assert.equal(collectionTemplateSelection([{ id: 11 }, { id: 12 }], 'gone'), '');
	assert.equal(collectionTemplateSelection([], '11'), '');
});

test('S23: the sidebar knows the hard batch ceiling', () => {
	assert.equal(exceedsBatchCeiling(0), false);
	assert.equal(exceedsBatchCeiling(100), false);
	assert.equal(exceedsBatchCeiling(101), true);
	assert.equal(exceedsBatchCeiling(3, 2), true);
});

test('S22: sidebar failures keep the endpoint cause, including a Blob error body, and never discard the status', async () => {
	const blobFailure = {
		async get() {
			throw {
				response: {
					status: 413,
					data: new Blob([JSON.stringify({ errors: [{ message: 'Demasiados registros para descargar.', extensions: { code: 'PDF_STUDIO_BATCH_TOO_LARGE' } }] })]),
				},
			};
		},
	};

	await assert.rejects(
		() => requestCollectionDocument(blobFailure, { collection: 'invoices', ids: ['r1', 'r2'], output: 'zip', locale: 'es-MX' }),
		(error) => error instanceof CollectionDocumentError
			&& error.status === 413
			&& error.serverMessage === 'Demasiados registros para descargar.',
	);

	const networkFailure = {
		async get() {
			throw new Error('Network Error');
		},
	};

	await assert.rejects(
		() => requestCollectionDocument(networkFailure, { collection: 'invoices', ids: ['r1', 'r2'], output: 'zip' }),
		(error) => error instanceof CollectionDocumentError && error.status === null && error.serverMessage === null,
	);
});

test('S21/S22/S23/S24: the sidebar component wires template state, output summary, ceiling and localized errors', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(source, /fetchCollectionTemplates/);
	assert.match(source, /templateOptionLabel/);
	assert.match(source, /layout\.pdf\.loading_templates/);
	assert.match(source, /layout\.pdf\.no_templates/);
	assert.match(source, /layout\.pdf\.template_list_failed/);
	assert.match(source, /layout\.pdf\.output_single/);
	assert.match(source, /layout\.pdf\.output_merged/);
	assert.match(source, /layout\.pdf\.output_zip/);
	assert.match(source, /layout\.pdf\.batch_too_large/);
	assert.match(source, /MAX_BATCH_RECORDS/);
	assert.match(source, /interface\.refresh_advisory/);
	assert.match(source, /serverMessage/);
	assert.match(source, /useExtensions/);
	assert.match(source, /directus_/);
});
