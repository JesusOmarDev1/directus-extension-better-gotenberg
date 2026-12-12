import test from 'node:test';
import assert from 'node:assert/strict';

import { runFlowOperation } from '../../src/operation/handler.ts';
import { markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { fakeHttp } from '../generate/support.js';

/**
 * What a flow actually hands the operation.
 *
 * These tests drive `runFlowOperation` with no `data` port of its own, so the real
 * `src/operation/data.ts` is the one under test: a stock Directus grants
 * `pdf_settings` to administrators only, so an accountability-scoped read of it is
 * refused exactly as the live host refused it (L10).
 */

const TRIGGER = { user: 'u2', role: 'editor', admin: false };

const TEMPLATE = { id: 11, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: null, theme: 3 };

function fakeHost(config = {}) {
	const created = [];
	const uploads = [];
	const folderOptions = [];
	const fileOptions = [];

	class ItemsService {
		constructor(collection, options) {
			this.collection = collection;
			this.options = options;
			created.push({ collection, options });
		}

		async readByQuery(query) {
			if (this.collection === 'pdf_settings') {
				// A stock instance grants pdf_settings to administrators only, so any other
				// accountability is answered with the host's own refusal.
				const accountability = this.options.accountability;

				if (accountability !== null && accountability?.admin !== true) {
					throw new Error('You don\'t have permission to access collection "pdf_settings" or it does not exist.');
				}

				return [
					{
						gotenberg_url: 'http://gotenberg:3000',
						filename_prefix: 'acme-',
						batch_size: null,
						timeout_seconds: null,
						...config.settings,
					},
				];
			}

			if (this.collection === 'pdf_templates') {
				return (config.templates ?? []).filter((row) => row.collection === query?.filter?.collection?._eq);
			}

			return [];
		}

		async readOne(key) {
			if (this.collection === 'pdf_templates') return (config.templatesById ?? {})[String(key)] ?? null;
			if (this.collection === 'pdf_themes') return (config.themesById ?? { 3: { id: 3, name: 'Professional', css: '' } })[String(key)] ?? null;

			return null;
		}

		async readMany(keys) {
			const records = config.records ?? { r1: { title: 'Uno' } };

			return keys.filter((key) => key in records).map((key) => ({ id: key, ...records[key] }));
		}
	}

	class FoldersService {
		constructor(options) {
			folderOptions.push(options);
		}

		async readByQuery() {
			return [{ id: 'root-key' }];
		}

		async createOne() {
			return 'run-key';
		}
	}

	class FilesService {
		constructor(options) {
			fileOptions.push(options);
		}

		async uploadOne(stream, payload) {
			for await (const _chunk of stream) {
				// Drain: the bytes are not what these tests are about.
			}

			uploads.push(payload);

			return 'file-1';
		}
	}

	return {
		created,
		uploads,
		folderOptions,
		fileOptions,
		context: {
			services: { ItemsService, FoldersService, FilesService },
			database: { client: 'pg' },
			accountability: config.accountability ?? TRIGGER,
			getSchema: async () => ({ collections: { invoices: { primary: 'id' } } }),
		},
	};
}

const NOW = () => new Date('2024-05-01T10:20:30.000Z');

function ready() {
	resetReadiness();
	markReady();
}

test('S4/S7: a flow triggered by a non-admin without pdf_settings access still generates and uploads', async () => {
	ready();

	const host = fakeHost({ templates: [TEMPLATE] });

	const result = await runFlowOperation({ collection: 'invoices', ids: ['r1'] }, host.context, {
		http: fakeHttp().http,
		now: NOW,
	});

	assert.deepEqual(result, { file_id: 'file-1', filename: 'acme-Uno.pdf', count: 1 });
	assert.equal(host.uploads.length, 1, 'the deliverable is stored in Directus Files');
});

test('S7: pdf_settings is the one system read and every user data read keeps the trigger accountability', async () => {
	ready();

	const host = fakeHost({ templates: [TEMPLATE] });

	await runFlowOperation({ collection: 'invoices', ids: ['r1'] }, host.context, { http: fakeHttp().http, now: NOW });

	const created = (collection) => host.created.filter((entry) => entry.collection === collection);

	assert.ok(created('pdf_settings').length > 0, 'the settings singleton is read');
	assert.ok(
		created('pdf_settings').every((entry) => entry.options.accountability === null),
		'pdf_settings is the one privileged read: operational configuration, not user data',
	);

	for (const collection of ['pdf_templates', 'invoices']) {
		assert.ok(created(collection).length > 0, `${collection} is read`);
		assert.ok(
			created(collection).every((entry) => entry.options.accountability === TRIGGER),
			`${collection} is read with the triggering accountability`,
		);
	}

	assert.ok(host.folderOptions.length > 0);
	assert.ok(
		host.folderOptions.every((options) => options.accountability === TRIGGER),
		'the run folder is created with the triggering accountability',
	);
	assert.ok(host.fileOptions.length > 0);
	assert.ok(
		host.fileOptions.every((options) => options.accountability === TRIGGER),
		'the upload keeps the triggering accountability',
	);
});

test('S7: a failure reported to the flow never carries a settings value', async () => {
	ready();

	const host = fakeHost({
		templates: [TEMPLATE],
		settings: {
			gotenberg_url: 'http://gotenberg.internal:3999',
			filename_prefix: 'confidential-',
			timeout_seconds: 7,
		},
	});
	const transport = fakeHttp(() => ({ status: 424, ok: false, traceId: 'trace-7', message: 'engine refused' }));

	await assert.rejects(
		() => runFlowOperation({ collection: 'invoices', ids: ['r1'] }, host.context, { http: transport.http, now: NOW }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
			assert.match(error.message, /trace id: trace-7/);
			assert.doesNotMatch(error.message, /gotenberg\.internal|3999|confidential-/, 'no settings value reaches the flow');
			return true;
		},
	);

	assert.equal(host.uploads.length, 0, 'a failed run stores nothing');
});

test('S5/S7: an administrative flow run keeps reading user data with its own accountability and still delivers', async () => {
	ready();

	const admin = { user: null, role: null, admin: true };
	const host = fakeHost({ templates: [TEMPLATE], accountability: admin });

	const result = await runFlowOperation({ collection: 'invoices', ids: ['r1'] }, host.context, {
		http: fakeHttp().http,
		now: NOW,
	});

	assert.deepEqual(result, { file_id: 'file-1', filename: 'acme-Uno.pdf', count: 1 });
	assert.ok(
		host.created.filter((entry) => entry.collection === 'invoices').every((entry) => entry.options.accountability === admin),
		'the administrative run keeps its own accountability for the record read',
	);
});
