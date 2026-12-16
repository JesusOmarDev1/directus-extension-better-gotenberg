import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	canPersistDefaultTemplate,
	canRegenerate,
	chooseTemplate,
	defaultTemplateFromOptions,
	endpointUrl,
	fetchAllTemplatePages,
	fieldOptionsPatch,
	initialTemplateSelection,
	isReadyForRecordActions,
	ItemActionError,
	linkedFileField,
	linkedFileLabel,
	linkedFileMetadata,
	persistDefaultTemplate,
	requestItemDocument,
	safePreviewDocument,
	selectedTemplateId,
	suggestedFilename,
	versionMismatchAdvisory,
} from '../../src/interface/actions.ts';

test('S2: record actions are ready for saved records regardless of edit permission, but not for unsaved items', () => {
	assert.equal(isReadyForRecordActions('invoices', 42), true);
	assert.equal(isReadyForRecordActions('invoices', '+'), false);
	assert.equal(isReadyForRecordActions('invoices', null), false);
	assert.equal(isReadyForRecordActions('', 42), false);
});

test('S2: one applicable template is explicit, multiple require a choice, and none never picks a row', () => {
	assert.deepEqual(chooseTemplate([{ id: 7 }]), { id: '7' });
	assert.equal(chooseTemplate([{ id: 7 }, { id: 8 }]), null);
	assert.equal(chooseTemplate([]), null);
	assert.equal(selectedTemplateId([{ id: 1 }, { id: 2 }], '2'), '2');
	assert.equal(selectedTemplateId([{ id: 1 }, { id: 2 }], '3'), null);
});

test('S2: endpoint URLs preserve the Directus API base path and encode every segment', () => {
	assert.equal(endpointUrl('/directus', 'preview', 'sales orders', 'a/b'), '/directus/pdf-studio/preview/sales%20orders/a%2Fb');
	assert.equal(endpointUrl('', 'document', 'orders', 'one', 'template/7'), '/pdf-studio/document/orders/one?template=template%2F7');
});

test('S2: preview is sandboxable and restrictive even when server headers are unavailable to srcdoc', () => {
	const safe = safePreviewDocument('<!doctype html><html><head></head><body>Preview</body></html>');
	assert.match(safe, /default-src &#39;none&#39;|default-src 'none'/);
	assert.match(safe, /<body>Preview<\/body>/);
	assert.doesNotMatch(safe, /<script/i);
});

test('S2: attachment names are decoded safely with a stable fallback', () => {
	assert.equal(suggestedFilename('attachment; filename="invoice.pdf"'), 'invoice.pdf');
	assert.equal(suggestedFilename("attachment; filename=plain.pdf; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf"), 'résumé.pdf');
	assert.equal(suggestedFilename('attachment; filename="../secret.pdf"'), 'document.pdf');
	assert.equal(suggestedFilename(null), 'document.pdf');
});

test('S2: controller uses the authenticated API for template listing and an explicit single-template endpoint request', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return url === '/items/pdf_templates'
			? { data: { data: [{ id: 11, collection: 'orders' }], meta: { filter_count: 1 } } }
			: { data: '<html><head></head><body>preview</body></html>' };
	} };
	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '' });
	assert.equal(result.templateId, '11');
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[0].config.params.filter, { collection: { _eq: 'orders' } });
	assert.equal(calls[1].url, '/pdf-studio/preview/orders/42?template=11');
	assert.equal(calls[1].config.responseType, 'text');
});

test('S2: controller submits the selected readable template to the document endpoint as a blob', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return url === '/items/pdf_templates'
			? { data: { data: [{ id: 11, collection: 'orders' }, { id: 12, collection: 'orders' }], meta: { filter_count: 2 } } }
		: { data: new Blob(['%PDF']), headers: { 'content-disposition': "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf" } };
	} };
	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', selectedTemplate: 12 });
	assert.equal(result.templateId, '12');
	assert.equal(calls[1].url, '/pdf-studio/document/orders/42?template=12');
	assert.equal(calls[1].config.responseType, 'blob');
	assert.equal(suggestedFilename(result.response?.headers?.['content-disposition'] ?? null), 'résumé.pdf');
});

test('S2: controller requires a fresh readable selection for multiple templates and never requests an unsaved item', async () => {
	const calls = [];
	const api = { async get(url) {
		calls.push(url);
		return { data: { data: [{ id: 11, collection: 'orders' }, { id: 12, collection: 'orders' }], meta: { filter_count: 2 } } };
	} };
	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', selectedTemplate: 'gone' });
	assert.equal(result.requiresChoice, true);
	assert.deepEqual(calls, ['/items/pdf_templates']);
	await assert.rejects(() => requestItemDocument(api, { collection: 'orders', id: '+', action: 'preview', selectedTemplate: '' }), /unsaved/);
	assert.deepEqual(calls, ['/items/pdf_templates']);
});

test('S2: template pagination continues without metadata and refuses truncation at its safety cap', async () => {
	const offsets = [];
	const rows = await fetchAllTemplatePages(async (offset) => {
		offsets.push(offset);
		return { data: offset === 0 ? Array.from({ length: 100 }, (_, id) => ({ id })) : [{ id: 100 }] };
	});
	assert.equal(rows.length, 101);
	assert.deepEqual(offsets, [0, 100]);
	await assert.rejects(() => fetchAllTemplatePages(async () => ({ data: Array.from({ length: 1 }, (_, id) => ({ id })) }), 1, 1), /could not be listed completely/);
});

test('S15: a 404 document/preview failure offers a hard refresh instead of blaming the server', async () => {
	const notFound = Object.assign(new Error('Request failed with status code 404'), {
		response: { status: 404, data: { errors: [{ message: 'Route not found', extensions: { code: 'NOT_FOUND' } }] } },
	});
	const api = {
		async get(url) {
			if (url === '/items/pdf_templates') return { data: { data: [{ id: 11, collection: 'orders' }], meta: { filter_count: 1 } } };
			throw notFound;
		},
	};

	await assert.rejects(
		() => requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '' }),
		(error) => error instanceof ItemActionError && error.reason === 'action-failed' && error.status === 404,
	);

	const advisory = versionMismatchAdvisory(404);
	assert.match(advisory, /hard.refresh/i);
	assert.match(advisory, /try again/i);
	assert.doesNotMatch(advisory, /server|endpoint|administrator|permission|broken/i);
	assert.equal(versionMismatchAdvisory(500), null);
	assert.equal(versionMismatchAdvisory(403), null);
	assert.equal(versionMismatchAdvisory(null), null);
	assert.equal(versionMismatchAdvisory(undefined), null);
});

test('S15: linked PDF metadata is read from the item payload alone and degrades silently', () => {
	const expanded = { pdf_file: { id: 'f1', title: 'Invoice 2024', modified_on: '2024-05-06T07:08:09Z' } };

	assert.deepEqual(linkedFileMetadata(expanded, 'pdf_file'), { id: 'f1', title: 'Invoice 2024', modifiedOn: '2024-05-06T07:08:09Z' });
	assert.equal(linkedFileLabel(linkedFileMetadata(expanded, 'pdf_file'), 'en-US'), 'Invoice 2024 · May 6, 2024');
	assert.match(linkedFileLabel(linkedFileMetadata(expanded, 'pdf_file'), 'es-MX'), /^Invoice 2024 · .*2024$/);
	assert.deepEqual(
		linkedFileMetadata({ pdf_file: { id: 'f2', filename_download: 'receipt.pdf', uploaded_on: '2023-01-02T00:00:00Z' } }, 'pdf_file'),
		{ id: 'f2', title: 'receipt.pdf', modifiedOn: '2023-01-02T00:00:00Z' },
	);

	assert.equal(linkedFileMetadata({ pdf_file: 'f1' }, 'pdf_file'), null);
	assert.equal(linkedFileMetadata({ pdf_file: null }, 'pdf_file'), null);
	assert.equal(linkedFileMetadata({ pdf_file: {} }, 'pdf_file'), null);
	assert.equal(linkedFileMetadata({}, 'pdf_file'), null);
	assert.equal(linkedFileMetadata(null, 'pdf_file'), null);
	assert.equal(linkedFileMetadata({ other: { id: 'f9', title: 'Hidden' } }, 'pdf_file'), null);

	assert.equal(linkedFileField(undefined), 'pdf_file');
	assert.equal(linkedFileField({ linked_file_field: 'contract_file' }), 'contract_file');
	assert.equal(linkedFileField({ linked_file_field: '  ' }), 'pdf_file');

	assert.equal(linkedFileLabel({ id: 'f1', title: null, modifiedOn: null }, 'en-US'), null);
	assert.equal(linkedFileLabel({ id: 'f1', title: 'Invoice', modifiedOn: 'not-a-date' }, 'en-US'), 'Invoice');
	assert.equal(linkedFileLabel({ id: 'f1', title: 'Invoice', modifiedOn: null }, 'unknown-locale'), 'Invoice');
});

test('S15: a saved default template is the initial selection only while it stays readable', async () => {
	const rows = [{ id: 11 }, { id: 12 }];

	assert.equal(defaultTemplateFromOptions({ default_template: 12 }), '12');
	assert.equal(defaultTemplateFromOptions({ default_template: '  ' }), null);
	assert.equal(defaultTemplateFromOptions(null), null);
	assert.equal(initialTemplateSelection(rows, '12'), '12');
	assert.equal(initialTemplateSelection(rows, 12), '12');
	assert.equal(initialTemplateSelection(rows, 'deleted-template'), '');
	assert.equal(initialTemplateSelection(rows, null), '');

	const calls = [];
	const api = {
		async get(url, config) {
			calls.push({ url, config });
			return url === '/items/pdf_templates'
				? { data: { data: rows.map((row) => ({ ...row, collection: 'orders' })), meta: { filter_count: 2 } } }
				: { data: new Blob(['%PDF']), headers: { 'content-disposition': 'attachment; filename="fresh.pdf"' } };
		},
	};

	const remembered = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', selectedTemplate: '', defaultTemplate: '12' });
	assert.equal(remembered.requiresChoice, false);
	assert.equal(remembered.templateId, '12');
	assert.equal(calls.at(-1).url, '/pdf-studio/document/orders/42?template=12');

	const stale = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', selectedTemplate: '', defaultTemplate: 'deleted-template' });
	assert.equal(stale.requiresChoice, true);
	assert.equal(calls.at(-1).url, '/items/pdf_templates');
});

test('S15: without a saved default, multiple templates still force an explicit choice', async () => {
	const calls = [];
	const api = {
		async get(url) {
			calls.push(url);
			return url === '/items/pdf_templates'
				? { data: { data: [{ id: 11, collection: 'orders' }, { id: 12, collection: 'orders' }], meta: { filter_count: 2 } } }
				: { data: '<html><head></head><body>preview</body></html>' };
		},
	};

	const forced = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '' });
	assert.equal(forced.requiresChoice, true);
	assert.deepEqual(calls, ['/items/pdf_templates']);

	const explicit = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '11' });
	assert.equal(explicit.requiresChoice, false);
	assert.equal(explicit.templateId, '11');
	assert.deepEqual(calls, ['/items/pdf_templates', '/items/pdf_templates', '/pdf-studio/preview/orders/42?template=11']);
});

test('S15: the default template is persisted for a named field even when the host disables editing the field value', async () => {
	// The alias field carries ["alias","no-data"], so Directus reports `disabled` for value editing.
	// Persisting the default writes field configuration (`meta.options`), not item data, so the
	// value-editing state must not gate it.
	assert.equal(canPersistDefaultTemplate({ disabled: true, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: false, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: undefined, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: true, fieldName: '' }), false);
	assert.equal(canPersistDefaultTemplate({ disabled: true, fieldName: '   ' }), false);
	assert.equal(canPersistDefaultTemplate({ disabled: true, fieldName: null }), false);
	assert.equal(canPersistDefaultTemplate({ disabled: true }), false);

	const writes = [];
	const api = {
		async get() { throw new Error('unused'); },
		async patch(url, body) { writes.push({ url, body }); return { data: {} }; },
	};
	assert.equal(await persistDefaultTemplate(api, {
		collection: 'orders',
		fieldName: 'pdf_actions',
		options: { linked_file_field: 'pdf_file' },
		templateId: '12',
	}), true);
	assert.deepEqual(writes, [{
		url: '/fields/orders/pdf_actions',
		body: { meta: { options: { linked_file_field: 'pdf_file', default_template: '12' } } },
	}]);
});

test('S15: the chosen template is saved into the field options for any named field', async () => {
	assert.equal(canPersistDefaultTemplate({ disabled: false, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: true, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: undefined, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: false, fieldName: '' }), false);
	assert.deepEqual(fieldOptionsPatch({ linked_file_field: 'contract_file' }, 12), {
		meta: { options: { linked_file_field: 'contract_file', default_template: '12' } },
	});
	assert.deepEqual(fieldOptionsPatch(null, '11'), { meta: { options: { default_template: '11' } } });

	const calls = [];
	const readOnly = {
		async get() { throw new Error('unused'); },
		async patch(url, body) {
			calls.push({ url, body });
			throw Object.assign(new Error('forbidden'), { response: { status: 403 } });
		},
	};
	assert.equal(await persistDefaultTemplate(readOnly, { collection: 'orders', fieldName: 'pdf_actions', options: { linked_file_field: 'contract_file' }, templateId: '12' }), false);
	assert.deepEqual(calls, [{
		url: '/fields/orders/pdf_actions',
		body: { meta: { options: { linked_file_field: 'contract_file', default_template: '12' } } },
	}]);

	const writes = [];
	const editor = {
		async get() { throw new Error('unused'); },
		async patch(url, body) { writes.push({ url, body }); return { data: {} }; },
	};
	assert.equal(await persistDefaultTemplate(editor, { collection: 'orders', fieldName: 'pdf_actions', options: {}, templateId: 12 }), true);
	assert.deepEqual(writes, [{ url: '/fields/orders/pdf_actions', body: { meta: { options: { default_template: '12' } } } }]);

	assert.equal(await persistDefaultTemplate({ async get() { throw new Error('unused'); } }, { collection: 'orders', fieldName: 'pdf_actions', options: {}, templateId: 12 }), false);
});

test('S15: the interface declares the two field options its persistence and metadata read', async () => {
	const source = await readFile(new URL('../../src/interface/index.ts', import.meta.url), 'utf8');
	assert.match(source, /default_template/);
	assert.match(source, /linked_file_field/);
});

test('S15: regenerate appears only for a saved record that already carries its linked file field', () => {
	assert.equal(canRegenerate({ pdf_file: { id: 'f1', title: 'Invoice' } }, 'pdf_file'), true);
	assert.equal(canRegenerate({ pdf_file: 'f1' }, 'pdf_file'), true);
	assert.equal(canRegenerate({ pdf_file: null }, 'pdf_file'), false);
	assert.equal(canRegenerate({ pdf_file: '' }, 'pdf_file'), false);
	assert.equal(canRegenerate({ pdf_file: { id: null } }, 'pdf_file'), false);
	assert.equal(canRegenerate({}, 'pdf_file'), false);
	assert.equal(canRegenerate(null, 'pdf_file'), false);
	assert.equal(canRegenerate({ contract_file: 'f1' }, 'pdf_file'), false);
	assert.equal(canRegenerate({ pdf_file: 'f1' }, ''), false);
	assert.equal(canRegenerate({ contract_file: 'f1' }, 'contract_file'), true);
});

test('S15: regenerate renders a fresh document through the download endpoint and writes nothing', async () => {
	const calls = [];
	const api = {
		async get(url, config) {
			calls.push({ url, config });
			return url === '/items/pdf_templates'
				? { data: { data: [{ id: 11, collection: 'orders' }], meta: { filter_count: 1 } } }
				: { data: new Blob(['%PDF']), headers: { 'content-disposition': 'attachment; filename="fresh.pdf"' } };
		},
	};

	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'regenerate', selectedTemplate: '' });
	assert.equal(result.response?.data instanceof Blob, true);
	assert.deepEqual(calls.map((call) => call.url), ['/items/pdf_templates', '/pdf-studio/document/orders/42?template=11']);
	assert.equal(calls[1].config.responseType, 'blob');
	assert.equal(calls.every((call) => call.config === undefined || call.config?.method === undefined), true);
	assert.equal(calls.every((call) => call.url.startsWith('/pdf-studio/document') || call.url === '/items/pdf_templates'), true);
});

test('S17: preview dialog exposes a translated open-in-new-tab link and the interface uses catalog copy', async () => {
	const source = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(source, /interface\.open_new_tab/);
	assert.match(source, /target="_blank"/);
	assert.match(source, /rel="noopener"/);
	assert.match(source, /previewUrl/);
	assert.match(source, /resolveLocale/);
	assert.match(source, /document\.documentElement\.lang/);
	assert.match(source, /interface\.preview/);
	assert.match(source, /interface\.download/);
});

test('S2: bundle registers one alias presentation interface without replacing existing entries', async () => {
	const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
	const entries = manifest['directus:extension'].entries;
	assert.deepEqual(entries.map(({ type, name }) => [type, name]), [
		['operation', 'generate-document'], ['endpoint', 'preview'], ['hook', 'initialize'], ['interface', 'pdf-studio-actions'], ['layout', 'pdf-sidebar'],
	]);
});
