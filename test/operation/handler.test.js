import test from 'node:test';
import assert from 'node:assert/strict';

import { runFlowOperation } from '../../src/operation/handler.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { emptyFonts, fakeDataPort, fakeHttp, filenames, partText, pdfBytes, settings } from '../generate/support.js';

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: null, theme: 3 };

function fakeFiles({ failUpload = null, failFolder = null } = {}) {
	const calls = { folders: [], uploads: [] };

	return {
		calls,
		port: {
			async openRunFolder(name) {
				if (failFolder) throw new Error(failFolder);
				calls.folders.push(name);

				return 'folder-run-1';
			},
			async upload(input) {
				if (failUpload) throw new Error(failUpload);
				calls.uploads.push(input);

				return 'file-1';
			},
		},
	};
}

/** A context the handler would receive from the host; only the ports are exercised. */
const context = { services: {}, database: {}, getSchema: async () => ({}), accountability: { user: 'u1' } };

function harness({ records = [{ id: 'r1', title: 'Uno' }], templates = [TEMPLATE], failUpload = null, failFolder = null, transport } = {}) {
	resetReadiness();
	markReady();

	const data = fakeDataPort({ templatesForCollection: templates, themesById: { 3: { id: 3, name: 'Professional', css: '' } }, records });
	const t = transport ?? fakeHttp();
	const files = fakeFiles({ failUpload, failFolder });

	return {
		data,
		http: t.http,
		httpCalls: t.calls,
		files,
		overrides: { data, http: t.http, files: files.port, fonts: emptyFonts(), now: () => new Date('2024-05-01T10:20:30.000Z') },
	};
}

test('S3: the operation fails closed before any work while initialization has not succeeded', async () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	const data = fakeDataPort({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1' }] });
	const files = fakeFiles();

	await assert.rejects(
		() => runFlowOperation({ collection: 'invoices', ids: ['r1'] }, context, { data, http: fakeHttp().http, files: files.port, fonts: emptyFonts() }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /expected interface "input-code"/);
			return true;
		},
	);

	assert.equal(data.calls.settings, 0, 'no settings are read while the gate is closed');
	assert.deepEqual(files.calls.folders, []);
	assert.deepEqual(files.calls.uploads, []);
});

test('S5: a successful run uploads one file into its own folder and returns file_id, filename and count', async () => {
	const { overrides, files } = harness();

	const result = await runFlowOperation({ collection: 'invoices', ids: ['r1'] }, context, overrides);

	assert.deepEqual(result, { file_id: 'file-1', filename: 'acme-Uno.pdf', count: 1 });
	assert.deepEqual(files.calls.folders, ['run-2024-05-01T10-20-30-000Z'], 'one folder per run');
	assert.equal(files.calls.uploads.length, 1);
	assert.equal(files.calls.uploads[0].filename, 'acme-Uno.pdf');
	assert.equal(files.calls.uploads[0].contentType, 'application/pdf');
	assert.equal(files.calls.uploads[0].folder, 'folder-run-1');
	assert.deepEqual([...files.calls.uploads[0].bytes], [...pdfBytes('out')]);
});

test('S5: a batch run uploads a single ZIP for the whole selection', async () => {
	const { overrides, files } = harness({ records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] });

	const result = await runFlowOperation({ collection: 'invoices', ids: ['r1', 'r2'] }, context, overrides);

	assert.equal(result.count, 2);
	assert.equal(result.filename, 'acme-2-documents.zip');
	assert.equal(files.calls.uploads[0].contentType, 'application/zip');
	assert.equal(files.calls.uploads.length, 1);
});

test('S4: the merged output option reaches the merge stage', async () => {
	const transport = fakeHttp((call) => (call.url.endsWith('/pdf/pipe') ? { bytes: pdfBytes('merged') } : undefined));
	const { overrides, httpCalls, files } = harness({
		records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }],
		transport,
	});

	await runFlowOperation({ collection: 'invoices', ids: ['r1', 'r2'], output: 'merged' }, context, overrides);

	const mergeCall = httpCalls.at(-1);
	assert.equal(mergeCall.url, 'http://gotenberg:3000/forms/pdf/pipe');
	assert.deepEqual(filenames(mergeCall.parts.filter((part) => part.name === 'files')), ['0001.pdf', '0002.pdf']);
	assert.deepEqual(mergeCall.parts.filter((part) => part.name === 'stages').map(partText), ['[{"op":"merge"}]']);
	assert.deepEqual([...files.calls.uploads[0].bytes], [...pdfBytes('merged')]);
	assert.equal(files.calls.uploads[0].contentType, 'application/pdf');
});

test('S4: the collection and ids may come from the trigger payload, and the suffix from the operator', async () => {
	const { overrides, data, files } = harness();

	const result = await runFlowOperation(
		{ ids: '{"collection":"invoices","ids":["r1"]}', filename_suffix: 'contrato' },
		context,
		overrides,
	);

	assert.deepEqual(data.calls.records, [{ collection: 'invoices', ids: ['r1'] }]);
	assert.equal(result.filename, 'acme-contrato.pdf');
	assert.equal(files.calls.uploads[0].filename, 'acme-contrato.pdf');
});

test('S4: a missing collection or an empty selection is refused with an actionable error', async () => {
	const { overrides } = harness();

	await assert.rejects(() => runFlowOperation({ ids: ['r1'] }, context, overrides), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /collection/);
		return true;
	});

	await assert.rejects(() => runFlowOperation({ collection: 'invoices', ids: [] }, context, overrides), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_NO_RECORDS');
		assert.match(error.message, /record/i);
		return true;
	});
});

test('S5: a failed generation uploads nothing and creates no folder', async () => {
	const transport = fakeHttp(() => ({ status: 500, ok: false, traceId: 'trace-1', message: 'engine down' }));
	const { overrides, files } = harness({ transport });

	await assert.rejects(() => runFlowOperation({ collection: 'invoices', ids: ['r1'] }, context, overrides), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.match(error.message, /trace id: trace-1/);
		return true;
	});

	assert.deepEqual(files.calls.folders, [], 'no folder is created for a run that produced nothing');
	assert.deepEqual(files.calls.uploads, []);
});

test('S5: an upload failure is reported as an upload failure, not as a generation failure', async () => {
	const { overrides } = harness({ failUpload: 'permission denied on directus_files' });

	await assert.rejects(() => runFlowOperation({ collection: 'invoices', ids: ['r1'] }, context, overrides), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_UPLOAD_FAILED');
		assert.match(error.message, /directus_files/);
		return true;
	});
});

test('S5: a folder failure is reported as an upload failure and nothing is uploaded', async () => {
	const { overrides, files } = harness({ failFolder: 'cannot create folder' });

	await assert.rejects(() => runFlowOperation({ collection: 'invoices', ids: ['r1'] }, context, overrides), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_UPLOAD_FAILED');
		return true;
	});

	assert.deepEqual(files.calls.uploads, []);
});

test('S4: the settings prefix is used verbatim and never comes from the operator', async () => {
	const { overrides, files } = harness();

	await runFlowOperation({ collection: 'invoices', ids: ['r1'], filename_suffix: 'acme-hijack' }, context, overrides);

	assert.equal(files.calls.uploads[0].filename, 'acme-acme-hijack.pdf');
	assert.equal(settings().filename_prefix, 'acme-', 'the prefix stays the configured value');
});

test('S15: persist none drops the deliverable instead of uploading it, and returns no file_id', async () => {
	const { overrides, files } = harness();

	const result = await runFlowOperation({ collection: 'invoices', ids: ['r1'], persist: 'none' }, context, overrides);

	assert.equal(result.file_id, undefined, 'no file exists to reference');
	assert.deepEqual(result, { filename: 'acme-Uno.pdf', count: 1 });
	assert.deepEqual(files.calls.folders, [], 'no folder is created when nothing is stored');
	assert.deepEqual(files.calls.uploads, [], 'no upload happens when persist is none');
});

test('S15: persist none with a batch drops the whole ZIP the same way', async () => {
	const { overrides, files } = harness({ records: [{ id: 'r1', title: 'Uno' }, { id: 'r2', title: 'Dos' }] });

	const result = await runFlowOperation({ collection: 'invoices', ids: ['r1', 'r2'], persist: 'none' }, context, overrides);

	assert.deepEqual(result, { filename: 'acme-2-documents.zip', count: 2 });
	assert.deepEqual(files.calls.folders, []);
	assert.deepEqual(files.calls.uploads, []);
});
