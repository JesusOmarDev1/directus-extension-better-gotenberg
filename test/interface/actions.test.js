import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	canPersistDefaultTemplate,
	chooseTemplate,
	defaultTemplateFromOptions,
	endpointUrl,
	fetchAllTemplatePages,
	fieldOptionsPatch,
	initialTemplateSelection,
	isReadyForRecordActions,
	ItemActionError,
	notifyToast,
	persistDefaultTemplate,
	requestItemDocument,
	safePreviewDocument,
	selectedTemplateId,
	suggestedFilename,
	templateOptionLabel,
	versionMismatchAdvisory,
} from '../../src/interface/actions.ts';

test('S2: record actions are ready for saved records regardless of edit permission, but not for unsaved items', () => {
	assert.equal(isReadyForRecordActions('invoices', 42), true);
	assert.equal(isReadyForRecordActions('invoices', '+'), false);
	assert.equal(isReadyForRecordActions('invoices', null), false);
	assert.equal(isReadyForRecordActions('', 42), false);
});

test('S42: a toast shows its message text immediately and tolerates a missing host store', () => {
	const added = [];
	const stores = { useNotificationsStore: () => ({ add: (notification) => added.push(notification) }) };

	notifyToast(stores, 'PDF Studio', 'Generando PDF…', 'warning');
	notifyToast(stores, 'PDF Studio', 'qa-2-documents.pdf', 'success');
	notifyToast(stores, 'PDF Studio', 'No se pudo descargar.', 'error');

	assert.deepEqual(added, [
		{ title: 'PDF Studio', text: 'Generando PDF…', type: 'warning', alwaysShowText: true },
		{ title: 'PDF Studio', text: 'qa-2-documents.pdf', type: 'success', alwaysShowText: true },
		{ title: 'PDF Studio', text: 'No se pudo descargar.', type: 'error', alwaysShowText: true },
	]);

	assert.doesNotThrow(() => notifyToast(undefined, 'PDF Studio', 'x', 'success'));
	assert.doesNotThrow(() => notifyToast({ useNotificationsStore: () => { throw new Error('no injection'); } }, 'PDF Studio', 'x', 'success'));
});

test('S2: one applicable template is explicit, multiple require a choice, and none never picks a row', () => {
	assert.deepEqual(chooseTemplate([{ id: 7 }]), { id: '7' });
	assert.equal(chooseTemplate([{ id: 7 }, { id: 8 }]), null);
	assert.equal(chooseTemplate([]), null);
	assert.equal(selectedTemplateId([{ id: 1 }, { id: 2 }], '2'), '2');
	assert.equal(selectedTemplateId([{ id: 1 }, { id: 2 }], '3'), null);
});

test('S21: template selectors show the name when non-empty and fall back to the localized default label', () => {
	assert.equal(templateOptionLabel({ id: 7, name: 'Invoices' }, 'en-US'), 'Invoices');
	assert.equal(templateOptionLabel({ id: 7, name: '  Facturas  ' }, 'es-MX'), 'Facturas');
	assert.equal(templateOptionLabel({ id: 7, name: '' }, 'en-US'), 'Template 7');
	assert.equal(templateOptionLabel({ id: 7, name: '   ' }, 'es-MX'), 'Plantilla 7');
	assert.equal(templateOptionLabel({ id: 7, name: null }, 'en-US'), 'Template 7');
	assert.equal(templateOptionLabel({ id: 7 }, 'en-US'), 'Template 7');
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

test('S30: the shared template listing keeps only valid rows of the requested collection and normalizes names', async () => {
	const api = {
		async get() {
			return {
				data: {
					data: [
						{ id: 11, name: 42, collection: 'orders' },
						{ id: 12, name: 'Other', collection: 'quotes' },
						{ id: 'bad', name: 'No collection' },
						{ id: 13, name: 'Second', collection: 'orders' },
					],
					meta: { filter_count: 2 },
				},
			};
		},
	};

	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '' });

	assert.deepEqual(result.choices, [
		{ id: 11, name: null, collection: 'orders' },
		{ id: 13, name: 'Second', collection: 'orders' },
	]);
});

test('S2: controller uses the authenticated API for template listing and an explicit single-template endpoint request', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return url === '/items/pdf_templates'
			? { data: { data: [{ id: 11, name: 'Invoices', collection: 'orders' }], meta: { filter_count: 1 } } }
			: { data: '<html><head></head><body>preview</body></html>' };
	} };
	const result = await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '' });
	assert.equal(result.templateId, '11');
	assert.equal(result.choices[0].name, 'Invoices');
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[0].config.params.filter, { collection: { _eq: 'orders' } });
	assert.deepEqual(calls[0].config.params.fields, ['id', 'name', 'collection']);
	assert.equal(calls[1].url, '/pdf-studio/preview/orders/42?template=11');
	assert.equal(calls[1].config.responseType, 'text');
	assert.equal(calls[1].config.headers['Directus-Locale'], 'en-US');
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

test('S22: interface endpoint requests send Directus-Locale from the resolved UI locale', async () => {
	const calls = [];
	const api = { async get(url, config) {
		calls.push({ url, config });
		return url === '/items/pdf_templates'
			? { data: { data: [{ id: 11, collection: 'orders' }], meta: { filter_count: 1 } } }
			: { data: '<html><head></head><body>preview</body></html>' };
	} };

	await requestItemDocument(api, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '', locale: 'es-MX' });

	assert.equal(calls[1].config.headers['Directus-Locale'], 'es-MX');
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
		(error) => error instanceof ItemActionError && error.reason === 'action-failed' && error.status === 404 && error.serverMessage === 'Route not found',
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

test('S22: item failures keep the endpoint localized message from object, string and Blob bodies and null for network errors', async () => {
	const cases = [
		{
			label: 'object',
			thrown: { response: { status: 413, data: { errors: [{ message: 'Demasiados registros.', extensions: { code: 'PDF_STUDIO_BATCH_TOO_LARGE' } }] } } },
			message: 'Demasiados registros.',
			status: 413,
		},
		{
			label: 'string',
			thrown: { response: { status: 403, data: JSON.stringify({ errors: [{ message: 'Plantilla no legible.', extensions: { code: 'PDF_STUDIO_RECORD_UNREADABLE' } }] }) } },
			message: 'Plantilla no legible.',
			status: 403,
		},
		{
			label: 'Blob',
			thrown: { response: { status: 404, data: new Blob([JSON.stringify({ errors: [{ message: 'Ruta no encontrada.', extensions: { code: 'NOT_FOUND' } }] })]) } },
			message: 'Ruta no encontrada.',
			status: 404,
		},
	];

	for (const { label, thrown, message, status } of cases) {
		const api = {
			async get(url) {
				if (url === '/items/pdf_templates') return { data: { data: [{ id: 11, collection: 'orders' }], meta: { filter_count: 1 } } };
				throw thrown;
			},
		};

		await assert.rejects(
			() => requestItemDocument(api, { collection: 'orders', id: '42', action: 'download', selectedTemplate: '', locale: 'es-MX' }),
			(error) => error instanceof ItemActionError
				&& error.reason === 'action-failed'
				&& error.status === status
				&& error.serverMessage === message,
			label,
		);
	}

	const network = {
		async get(url) {
			if (url === '/items/pdf_templates') return { data: { data: [{ id: 11, collection: 'orders' }], meta: { filter_count: 1 } } };
			throw new Error('Network Error');
		},
	};

	await assert.rejects(
		() => requestItemDocument(network, { collection: 'orders', id: '42', action: 'preview', selectedTemplate: '' }),
		(error) => error instanceof ItemActionError && error.reason === 'action-failed' && error.status === null && error.serverMessage === null,
	);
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
		options: { existing_option: 'kept' },
		templateId: '12',
	}), true);
	assert.deepEqual(writes, [{
		url: '/fields/orders/pdf_actions',
		body: { meta: { options: { existing_option: 'kept', default_template: '12' } } },
	}]);
});

test('S15: the chosen template is saved into the field options for any named field', async () => {
	assert.equal(canPersistDefaultTemplate({ disabled: false, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: true, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: undefined, fieldName: 'pdf_actions' }), true);
	assert.equal(canPersistDefaultTemplate({ disabled: false, fieldName: '' }), false);
	assert.deepEqual(fieldOptionsPatch({ existing_option: 'kept' }, 12), {
		meta: { options: { existing_option: 'kept', default_template: '12' } },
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
	assert.equal(await persistDefaultTemplate(readOnly, { collection: 'orders', fieldName: 'pdf_actions', options: { existing_option: 'kept' }, templateId: '12' }), false);
	assert.deepEqual(calls, [{
		url: '/fields/orders/pdf_actions',
		body: { meta: { options: { existing_option: 'kept', default_template: '12' } } },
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

test('S21: the interface declares only the default-template option and removes linked-file/regenerate copy', async () => {
	const indexSource = await readFile(new URL('../../src/interface/index.ts', import.meta.url), 'utf8');
	const componentSource = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
	const actionsSource = await readFile(new URL('../../src/interface/actions.ts', import.meta.url), 'utf8');

	assert.match(indexSource, /default_template/);
	assert.doesNotMatch(indexSource, /linked_file_field|regenerate/i);
	assert.match(componentSource, /interface\.default_template_hint/);
	assert.match(componentSource, /templateOptionLabel/);
	assert.match(componentSource, /Directus-Locale|requestItemDocument/);
	assert.doesNotMatch(componentSource, /regenerate|linkedFile|linkedLabel|pdfUrl/i);
	assert.doesNotMatch(actionsSource, /regenerate|linkedFile|linked_file_field|canRegenerate/i);
});

test('S47: interface metadata uses the bundle translation catalog for both locales', async () => {
	const indexSource = await readFile(new URL('../../src/interface/index.ts', import.meta.url), 'utf8');
	const { t } = await import('../../src/shared/i18n/index.ts');
	const keys = [...new Set([...indexSource.matchAll(/interface\.metadata\.[a-z_]+/g)].map((match) => match[0]))];

	assert.equal(keys.length, 5, 'interface name, description and option copy use five catalog keys');

	for (const key of keys) {
		const english = t('en-US', key);
		const spanish = t('es-MX', key);

		assert.ok(english.trim() !== '', `${key} has English copy`);
		assert.ok(spanish.trim() !== '', `${key} has Spanish copy`);
		assert.notEqual(english, spanish, `${key} is localized`);
	}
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
		['endpoint', 'preview'], ['hook', 'initialize'], ['interface', 'pdf-studio-actions'], ['layout', 'pdf-sidebar'],
	]);
});
