import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	ADVANCED_COPY,
	AdvancedSettingsError,
	advancedCopy,
	advancedSettingsDirty,
	advancedSettingsForm,
	canSaveAdvancedSettings,
	collectionDocumentUrl,
	collectionTemplateSelection,
	CollectionDocumentError,
	dedupeLayoutsById,
	exceedsBatchCeiling,
	fetchCollectionTemplates,
	loadAdvancedSettings,
	requestCollectionDocument,
	saveAdvancedSettings,
} from '../../src/layout/actions.ts';

test('S43: layout dedupe keeps the native first entry and removes the extension duplicate', () => {
	const native = { id: 'tabular', name: 'Tabla', hasState: true };
	const extension = { id: 'tabular', name: 'Tabla', hasState: false };
	const list = [{ id: 'calendar' }, native, { id: 'cards' }, extension];

	dedupeLayoutsById(list);

	assert.deepEqual(list, [{ id: 'calendar' }, native, { id: 'cards' }]);
	assert.equal(list.find((layout) => layout.id === 'tabular'), native, 'the native layout config survives');
	assert.doesNotThrow(() => dedupeLayoutsById(null));
});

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

const EMPTY_PASSES = {
	objectStreams: null,
	dedup: null,
	recompressImages: null,
	compressStreams: null,
	subsetFonts: null,
};

const FULL_PASSES = {
	objectStreams: false,
	dedup: true,
	recompressImages: false,
	compressStreams: true,
	subsetFonts: false,
};

test('S35: the advanced settings row is read from the singleton in both data shapes and mapped from snake_case', async () => {
	const row = {
		id: 1,
		gotenberg_url: 'http://gotenberg:3000',
		color_mode: 'gray',
		optimize: false,
		optimize_passes: {
			object_streams: false,
			dedup: true,
			recompress_images: false,
			compress_streams: true,
			subset_fonts: false,
		},
	};
	const urls = [];
	const objectClient = {
		async get(url) {
			urls.push(url);
			return { data: { data: row } };
		},
	};
	const arrayClient = {
		async get(url) {
			urls.push(url);
			return { data: { data: [row] } };
		},
	};
	const expected = { colorMode: 'gray', optimize: false, passes: FULL_PASSES };

	assert.deepEqual(await loadAdvancedSettings(objectClient), expected);
	assert.deepEqual(await loadAdvancedSettings(arrayClient), expected);
	assert.deepEqual(urls, ['/items/pdf_settings', '/items/pdf_settings']);
});

test('S35: malformed settings fields fall back to null instead of failing the panel', async () => {
	const row = (data) => ({ async get() { return { data: { data } }; } });

	assert.deepEqual(
		await loadAdvancedSettings(row({ color_mode: 'sepia', optimize: 'yes', optimize_passes: 'nope' })),
		{ colorMode: null, optimize: null, passes: EMPTY_PASSES },
	);
	assert.deepEqual(
		await loadAdvancedSettings(row({
			color_mode: 42,
			optimize: 1,
			optimize_passes: { object_streams: true, dedup: 'true', recompress_images: null },
		})),
		{
			colorMode: null,
			optimize: null,
			passes: { objectStreams: true, dedup: null, recompressImages: null, compressStreams: null, subsetFonts: null },
		},
	);
	assert.deepEqual(
		await loadAdvancedSettings(row({ id: 1, gotenberg_url: null })),
		{ colorMode: null, optimize: null, passes: EMPTY_PASSES },
	);
	assert.deepEqual(
		await loadAdvancedSettings(row({ color_mode: 'color', optimize: true, optimize_passes: [true] })),
		{ colorMode: 'color', optimize: true, passes: EMPTY_PASSES },
	);
});

test('S35: an unreadable settings row yields null so the panel can disable itself', async () => {
	const failing = { async get() { throw { response: { status: 403, data: { errors: [{ message: 'Forbidden' }] } } }; } };
	const empty = (data) => ({ async get() { return { data }; } });

	assert.equal(await loadAdvancedSettings(failing), null);
	assert.equal(await loadAdvancedSettings(empty({ data: null })), null);
	assert.equal(await loadAdvancedSettings(empty({ data: {} })), null);
	assert.equal(await loadAdvancedSettings(empty({ data: [] })), null);
	assert.equal(await loadAdvancedSettings(empty({ data: 'nope' })), null);
});

test('S35: saving the advanced settings patches exactly the three snake_case fields', async () => {
	const calls = [];
	const api = {
		async get() { throw new Error('the save never reads'); },
		async patch(url, body) {
			calls.push({ url, body });
			return { data: { data: {} } };
		},
	};

	const saved = await saveAdvancedSettings(api, { colorMode: 'gray', optimize: true, passes: FULL_PASSES });

	assert.equal(saved, true);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/items/pdf_settings');
	assert.deepEqual(Object.keys(calls[0].body).sort(), ['color_mode', 'optimize', 'optimize_passes']);
	assert.deepEqual(calls[0].body, {
		color_mode: 'gray',
		optimize: true,
		optimize_passes: {
			object_streams: false,
			dedup: true,
			recompress_images: false,
			compress_streams: true,
			subset_fonts: false,
		},
	});
	assert.deepEqual(Object.keys(calls[0].body.optimize_passes), [
		'object_streams',
		'dedup',
		'recompress_images',
		'compress_streams',
		'subset_fonts',
	]);
});

test('S35: a refused save keeps the API status and localized cause in a typed failure', async () => {
	const forbidden = {
		async patch() {
			throw {
				response: {
					status: 403,
					data: { errors: [{ message: 'You don\'t have permission to access collection "pdf_settings".', extensions: { code: 'FORBIDDEN' } }] },
				},
			};
		},
	};

	await assert.rejects(
		() => saveAdvancedSettings(forbidden, { colorMode: 'color', optimize: true, passes: FULL_PASSES }),
		(error) => error instanceof AdvancedSettingsError
			&& error.status === 403
			&& error.serverMessage === 'You don\'t have permission to access collection "pdf_settings".',
	);

	const clientWithoutPatch = { async get() { return { data: {} }; } };

	await assert.rejects(
		() => saveAdvancedSettings(clientWithoutPatch, { colorMode: 'color', optimize: true, passes: FULL_PASSES }),
		(error) => error instanceof AdvancedSettingsError && error.status === null && error.serverMessage === null,
	);

	const networkFailure = { async patch() { throw new Error('Network Error'); } };

	await assert.rejects(
		() => saveAdvancedSettings(networkFailure, { colorMode: 'color', optimize: true, passes: FULL_PASSES }),
		(error) => error instanceof AdvancedSettingsError && error.status === null && error.serverMessage === null,
	);
});

test('S35: the advanced form applies the engine defaults and reports whether it is pristine', () => {
	const defaults = { colorMode: 'color', optimize: true, passes: { objectStreams: true, dedup: true, recompressImages: true, compressStreams: true, subsetFonts: true } };

	assert.deepEqual(advancedSettingsForm({ colorMode: null, optimize: null, passes: EMPTY_PASSES }), defaults);
	assert.deepEqual(advancedSettingsForm(null), defaults);
	assert.deepEqual(
		advancedSettingsForm({ colorMode: 'gray', optimize: false, passes: FULL_PASSES }),
		{ colorMode: 'gray', optimize: false, passes: FULL_PASSES },
	);

	assert.equal(advancedSettingsDirty(defaults, { ...defaults, passes: { ...defaults.passes } }), false);
	assert.equal(advancedSettingsDirty(defaults, { ...defaults, colorMode: 'gray' }), true);
	assert.equal(advancedSettingsDirty(defaults, { ...defaults, optimize: false }), true);
	assert.equal(advancedSettingsDirty(defaults, { ...defaults, passes: { ...defaults.passes, subsetFonts: false } }), true);
});

test('S35: the save action is disabled while loading, unavailable, pristine or pending', () => {
	const ready = { loading: false, available: true, dirty: true, pending: false };

	assert.equal(canSaveAdvancedSettings(ready), true);
	assert.equal(canSaveAdvancedSettings({ ...ready, loading: true }), false);
	assert.equal(canSaveAdvancedSettings({ ...ready, available: false }), false);
	assert.equal(canSaveAdvancedSettings({ ...ready, dirty: false }), false);
	assert.equal(canSaveAdvancedSettings({ ...ready, pending: true }), false);
});

test('S35: the advanced panel copy is pinned in both locales', () => {
	for (const [key, pair] of Object.entries(ADVANCED_COPY)) {
		assert.ok(pair['en-US'].trim() !== '', `${key} needs English copy`);
		assert.ok(pair['es-MX'].trim() !== '', `${key} needs Spanish copy`);
	}

	assert.equal(ADVANCED_COPY['layout.pdf.advanced.title']['en-US'], 'Advanced');
	assert.equal(ADVANCED_COPY['layout.pdf.advanced.title']['es-MX'], 'Avanzado');
	assert.equal(ADVANCED_COPY['layout.pdf.advanced.gray']['en-US'], 'Black and white');
	assert.equal(ADVANCED_COPY['layout.pdf.advanced.gray']['es-MX'], 'Blanco y negro');
	assert.equal(advancedCopy('en-US', 'layout.pdf.advanced.save'), 'Save');
	assert.equal(advancedCopy('es-MX', 'layout.pdf.advanced.save'), 'Guardar');
	assert.equal(advancedCopy('es_mx', 'layout.pdf.advanced.saved'), 'Configuración de generación guardada.');
	assert.equal(advancedCopy('fr-FR', 'layout.pdf.advanced.saved'), 'Generation settings saved.');
	assert.equal(advancedCopy(null, 'layout.pdf.advanced.loading'), 'Loading generation settings…');
});

test('S35: the sidebar component wires the always-visible advanced panel and its states', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(source, /pdf-advanced/);
	assert.match(source, /loadAdvancedSettings/);
	assert.match(source, /saveAdvancedSettings/);
	assert.match(source, /AdvancedSettingsError/);
	assert.match(source, /advancedSettingsForm/);
	assert.match(source, /advancedSettingsDirty/);
	assert.match(source, /canSaveAdvancedSettings/);
	assert.match(source, /advancedCopy/);
	assert.match(source, /layout\.pdf\.advanced\.title/);
	assert.match(source, /layout\.pdf\.advanced\.unavailable/);
	assert.match(source, /layout\.pdf\.advanced\.save_failed/);
	assert.match(source, /type="checkbox"/);
	assert.match(source, /type="radio"/);
	assert.match(source, /advancedSettings\.optimize/);
	assert.match(source, /advancedSettings\.passes\[/);
	assert.match(source, /layout\.pdf\.advanced\.pass_object_streams/);
	assert.match(source, /layout\.pdf\.advanced\.pass_dedup/);
	assert.match(source, /layout\.pdf\.advanced\.pass_recompress_images/);
	assert.match(source, /layout\.pdf\.advanced\.pass_compress_streams/);
	assert.match(source, /layout\.pdf\.advanced\.pass_subset_fonts/);
	assert.match(source, /:disabled="!advancedSaveAllowed"/);
	assert.match(source, /advancedSettings\.colorMode/);
});
