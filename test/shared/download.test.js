import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

import { ItemActionError, requestItemDocument } from '../../src/interface/actions.ts';
import { CollectionDocumentError, requestCollectionDocument } from '../../src/layout/actions.ts';

const item = (api, extra) => requestItemDocument(api, { collection: 'sales orders', id: 'a/b', ...extra });
const batch = (api, extra) => requestCollectionDocument(api, { collection: 'sales orders', ids: ['a/b', 2], output: 'zip', ...extra });

test('S0: both downloads send the same exact request configuration', async () => {
	const calls = [];
	const response = { data: new Blob(['x']), headers: { 'content-disposition': "attachment; filename*=UTF-8''r%C3%A9.pdf" } };
	const api = { async get(url, config) { calls.push([url, config]); return response; } };
	const { signal } = new AbortController();

	assert.deepEqual(await item(api, { locale: 'es-MX' }), { response });
	assert.deepEqual(await batch(api, { locale: 'es-MX', signal }), { blob: response.data, filename: 'ré.pdf' });
	assert.deepEqual(calls, [
		['/pdf-studio/document/sales%20orders/a%2Fb', { responseType: 'blob', headers: { 'Directus-Locale': 'es-MX' } }],
		['/pdf-studio/document/sales%20orders?id=a%2Fb,2&output=zip', { responseType: 'blob', headers: { 'Directus-Locale': 'es-MX' }, signal }],
	]);
	assert.equal((await batch({ async get() { return { data: new Blob() }; } })).filename, 'document.pdf');
});

test('S0: each download keeps its own failure shape and the original cause', async () => {
	const cause = { response: { status: 413, data: { errors: [{ message: 'Too many.' }] } } };
	const api = { async get() { throw cause; } };

	await assert.rejects(item(api), (error) => {
		assert.ok(error instanceof ItemActionError);
		assert.deepEqual([error.name, error.message, error.reason, error.status, error.serverMessage], ['Error', 'action-failed', 'action-failed', 413, 'Too many.']);
		assert.equal(error.cause, cause);
		return true;
	});
	await assert.rejects(batch(api), (error) => {
		assert.ok(error instanceof CollectionDocumentError);
		assert.deepEqual([error.name, error.message, error.status, error.serverMessage], ['CollectionDocumentError', 'Too many.', 413, 'Too many.']);
		assert.equal(error.cause, cause);
		return true;
	});
	await assert.rejects(batch({ async get() { return { data: 'no' }; } }), { name: 'Error', message: 'The document response is not a Blob.' });
});

test('S2: the layout imports nothing from the interface', async () => {
	const directory = new URL('../../src/layout/', import.meta.url);

	for (const file of await readdir(directory)) {
		assert.doesNotMatch(await readFile(new URL(file, directory), 'utf8'), /\.\.\/interface\//, file);
	}
});
