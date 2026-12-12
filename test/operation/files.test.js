import test from 'node:test';
import assert from 'node:assert/strict';

import { createFilesPort, ROOT_FOLDER_NAME } from '../../src/operation/files.ts';

/**
 * The host contract under test (Directus 12.2.0): `FoldersService.createOne` and
 * `FilesService.uploadOne` return the primary key itself, a bare string for a UUID
 * key, not a row. The doubles below return exactly that, and also record the payloads
 * and any delete call, so "never deletes" is an assertion.
 */
function harness(config = {}) {
	const calls = {
		folderQueries: [],
		folderCreates: [],
		folderDeletes: [],
		uploads: [],
		fileDeletes: [],
		folderOptions: null,
		fileOptions: null,
	};

	const folderResults = [...(config.folderResults ?? ['root-key', 'run-key'])];
	const fileResult = 'fileResult' in config ? config.fileResult : 'file-key';
	const accountability = config.accountability ?? { role: 'r1', user: 'u1' };

	class FoldersService {
		constructor(options) {
			calls.folderOptions = options;
		}

		async readByQuery(query) {
			calls.folderQueries.push(query);

			return config.existingRoot === undefined || config.existingRoot === null ? [] : [{ id: config.existingRoot }];
		}

		async createOne(payload) {
			calls.folderCreates.push(payload);

			const result = folderResults.shift();

			if (result instanceof Error) throw result;

			return result;
		}

		async deleteOne(key) {
			calls.folderDeletes.push(key);
		}
	}

	class FilesService {
		constructor(options) {
			calls.fileOptions = options;
		}

		async uploadOne(stream, payload) {
			const chunks = [];

			for await (const chunk of stream) chunks.push(Buffer.from(chunk));

			calls.uploads.push({ bytes: Buffer.concat(chunks), payload });

			if (config.uploadThrows) throw config.uploadThrows;

			return fileResult;
		}

		async deleteOne(key) {
			calls.fileDeletes.push(key);
		}
	}

	return {
		calls,
		accountability,
		context: {
			services: { FoldersService, FilesService },
			database: { knex: true },
			accountability,
			getSchema: async () => ({ collections: {}, relations: [] }),
		},
	};
}

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

test('S5: a created folder and file are identified by the bare key Directus returns', async () => {
	const { calls, context } = harness();
	const port = createFilesPort(context);

	const folder = await port.openRunFolder('run-2024-05-01T10-20-30-000Z');

	assert.equal(folder, 'run-key');
	assert.deepEqual(calls.folderCreates, [
		{ name: ROOT_FOLDER_NAME, parent: null },
		{ name: 'run-2024-05-01T10-20-30-000Z', parent: 'root-key' },
	]);

	const fileId = await port.upload({
		filename: 'acme-Uno.pdf',
		bytes: PDF,
		contentType: 'application/pdf',
		folder,
	});

	assert.equal(fileId, 'file-key');
	assert.deepEqual(calls.uploads[0].payload, {
		title: 'acme-Uno.pdf',
		filename_download: 'acme-Uno.pdf',
		type: 'application/pdf',
		folder: 'run-key',
	});
	assert.deepEqual([...calls.uploads[0].bytes], [...PDF], 'the bytes reach the Files service unchanged');
});

test('S5: an existing bundle folder is reused and the run folder is created under it', async () => {
	const { calls, context } = harness({ existingRoot: 'root-existing', folderResults: ['run-key'] });

	const folder = await createFilesPort(context).openRunFolder('run-1');

	assert.equal(folder, 'run-key');
	assert.deepEqual(calls.folderCreates, [{ name: 'run-1', parent: 'root-existing' }]);
	assert.deepEqual(calls.folderQueries, [
		{ filter: { name: { _eq: ROOT_FOLDER_NAME }, parent: { _null: true } }, limit: 1 },
	]);
});

test('S5: a row object with an id is still accepted if the host ever returns one', async () => {
	const { context } = harness({ folderResults: ['root-key', { id: 'run-key' }], fileResult: { id: 'file-key' } });
	const port = createFilesPort(context);

	assert.equal(await port.openRunFolder('run-2'), 'run-key');
	assert.equal(
		await port.upload({ filename: 'a.pdf', bytes: PDF, contentType: 'application/pdf', folder: 'run-key' }),
		'file-key',
	);
});

test('S5: a missing folder key is still a failure, never an invented id', async () => {
	const { context } = harness({ existingRoot: 'root-existing', folderResults: [null] });

	await assert.rejects(() => createFilesPort(context).openRunFolder('run-3'), (error) => {
		assert.match(error.message, /Directus Folders did not return the created folder id/);
		return true;
	});
});

test('S5: a missing bundle folder key is reported as the bundle folder failure', async () => {
	const { context } = harness({ folderResults: [undefined] });

	await assert.rejects(() => createFilesPort(context).openRunFolder('run-4'), (error) => {
		assert.match(error.message, /Directus Folders did not return the bundle folder id/);
		return true;
	});
});

test('S5: a missing file key is still a failure, never an uploaded-without-id result', async () => {
	const { context } = harness({ existingRoot: 'root-existing', folderResults: ['run-key'], fileResult: null });
	const port = createFilesPort(context);

	await port.openRunFolder('run-5');

	await assert.rejects(
		() => port.upload({ filename: 'a.pdf', bytes: PDF, contentType: 'application/pdf', folder: 'run-key' }),
		(error) => {
			assert.match(error.message, /Directus Files did not return the created file id/);
			return true;
		},
	);
});

test('S5/L3: a failed upload leaves the run folder in place and never calls a delete', async () => {
	const { calls, context } = harness({
		existingRoot: 'root-existing',
		folderResults: ['run-key'],
		uploadThrows: new Error('permission denied on directus_files'),
	});
	const port = createFilesPort(context);

	const folder = await port.openRunFolder('run-6');

	await assert.rejects(
		() => port.upload({ filename: 'a.pdf', bytes: PDF, contentType: 'application/pdf', folder }),
		/denied on directus_files/,
	);

	assert.deepEqual(calls.folderCreates, [{ name: 'run-6', parent: 'root-existing' }], 'the run folder stays');
	assert.deepEqual(calls.folderDeletes, [], 'the bundle never deletes a folder');
	assert.deepEqual(calls.fileDeletes, [], 'the bundle never deletes a file');

	// The same holds when the engine-produced bytes arrive and only the key is missing.
	const missing = harness({ existingRoot: 'root-existing', folderResults: ['run-key'], fileResult: undefined });
	const missingPort = createFilesPort(missing.context);
	const missingFolder = await missingPort.openRunFolder('run-7');

	await assert.rejects(
		() => missingPort.upload({ filename: 'a.pdf', bytes: PDF, contentType: 'application/pdf', folder: missingFolder }),
		/Directus Files did not return the created file id/,
	);
	assert.deepEqual(missing.calls.folderDeletes, []);
});

test('S7: both services are built with the request accountability', async () => {
	const { calls, context, accountability } = harness({ existingRoot: 'root-existing', folderResults: ['run-key'] });
	const port = createFilesPort(context);

	await port.openRunFolder('run-8');
	await port.upload({ filename: 'a.pdf', bytes: PDF, contentType: 'application/pdf', folder: 'run-key' });

	assert.equal(calls.folderOptions?.accountability, accountability);
	assert.equal(calls.fileOptions?.accountability, accountability);
	assert.equal(calls.folderOptions?.knex, context.database);
});
