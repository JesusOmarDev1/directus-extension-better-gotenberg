import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { enUS, esMX, t } from '../../src/shared/i18n/index.ts';

import {
	AdvancedSettingsError,
	activeAdvancedPasses,
	advancedPassesSummary,
	advancedSettingsDirty,
	advancedSettingsForm,
	canSaveAdvancedSettings,
	collectionDocumentUrl,
	CollectionDocumentError,
	dedupeLayoutsById,
	exceedsBatchCeiling,
	loadAdvancedSettings,
	loadBatchLimit,
	requestCollectionDocument,
	saveAdvancedSettings,
} from '../../src/layout/actions.ts';

/** A component's source plus the composable it shares with the other surface. */
async function withStudioContext(component) {
	const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

	return (await read(component)) + (await read('../../src/shared/studio-context.ts'));
}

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

test('S3: the collection document URL never carries a template query parameter', () => {
	assert.equal(
		collectionDocumentUrl('invoices', ['r1', 'r2'], 'merged'),
		'/pdf-studio/document/invoices?id=r1,r2&output=merged',
	);
	assert.equal(
		collectionDocumentUrl('invoices', ['r1'], 'zip'),
		'/pdf-studio/document/invoices?id=r1&output=zip',
	);
	assert.doesNotMatch(collectionDocumentUrl('invoices', ['r1'], 'merged'), /template=/);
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

test('S3/S22: the sidebar document request sends no template query and sends Directus-Locale from the resolved locale', async () => {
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

	const result = await requestCollectionDocument(api, {
		collection: 'invoices',
		ids: ['r1', 'r2'],
		output: 'merged',
		locale: 'es-MX',
	});

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/pdf-studio/document/invoices?id=r1,r2&output=merged');
	assert.equal(calls[0].url.includes('template='), false, 'no template query is sent');
	assert.equal(calls[0].config.headers['Directus-Locale'], 'es-MX');
	assert.equal(result.filename, 'acme-2-documents.pdf');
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

test('S3/S22/S23/S24: the sidebar component wires output summary, ceiling and localized errors without template state', async () => {
	const source = await withStudioContext('../../src/layout/pdf-sidebar.vue');

	assert.doesNotMatch(source, /fetchCollectionTemplates|templateOptionLabel|collectionTemplateSelection|<select|template_label|choose_template|loading_templates|no_templates|template_list_failed|templatesLoading|selectedTemplate|\btemplates\b/);
	assert.match(source, /layout\.pdf\.status_single/);
	assert.match(source, /layout\.pdf\.status_many/);
	assert.match(source, /layout\.pdf\.batch_too_large/);
	assert.match(source, /MAX_BATCH_RECORDS/);
	assert.match(source, /interface\.refresh_advisory/);
	assert.match(source, /serverMessage/);
	assert.match(source, /useExtensions/);
	assert.match(source, /directus_/);
});

test('S3: the sidebar surfaces the server localized failure in the alert and the error toast', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(source, /cause\.serverMessage/);
	assert.match(source, /notifyToast\(stores, 'PDF Studio', error\.value, 'error'\)/);
	assert.match(source, /role="alert"/);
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
		{ colorMode: null, optimize: null, passes: EMPTY_PASSES, unreadablePasses: true },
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
		{ colorMode: 'color', optimize: true, passes: EMPTY_PASSES, unreadablePasses: true },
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

test('S35 follow-up: saving patches only the edited Advanced columns in snake_case', async () => {
	const calls = [];
	const api = {
		async get() { throw new Error('the save never reads'); },
		async patch(url, body) {
			calls.push({ url, body });
			return { data: { data: {} } };
		},
	};
	const baseline = advancedSettingsForm({
		colorMode: 'gray',
		optimize: true,
		passes: { objectStreams: true, dedup: false, recompressImages: true, compressStreams: true, subsetFonts: true },
	});

	const saved = await saveAdvancedSettings(api, { ...baseline, colorMode: 'color' }, baseline);

	assert.equal(saved, true);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, '/items/pdf_settings');
	assert.deepEqual(calls[0].body, { color_mode: 'color' });
	assert.deepEqual(Object.keys(calls[0].body), ['color_mode'], 'untouched columns are not sent');
});

test('S35 follow-up: conditionally omitted Advanced columns stay untouched when another column is edited', async () => {
	const calls = [];
	const api = {
		async patch(url, body) {
			calls.push({ url, body });
			return { data: { data: {} } };
		},
	};
	const loaded = advancedSettingsForm({ colorMode: null, optimize: null, passes: EMPTY_PASSES });

	await saveAdvancedSettings(api, { ...loaded, optimize: true }, loaded);
	await saveAdvancedSettings(api, { ...loaded, passes: { ...loaded.passes, subsetFonts: false } }, loaded);
	await saveAdvancedSettings(api, { colorMode: 'gray', optimize: true, passes: FULL_PASSES }, loaded);

	assert.deepEqual(calls.map((call) => call.body), [
		{ optimize: true },
		{
			optimize_passes: ['object_streams', 'dedup', 'recompress_images', 'compress_streams'],
		},
		{
			color_mode: 'gray',
			optimize: true,
			optimize_passes: ['dedup', 'compress_streams'],
		},
	]);
	assert.deepEqual(Object.keys(calls[2].body), ['color_mode', 'optimize', 'optimize_passes']);
});

test('S35 follow-up: saving requires the loaded baseline explicitly', async () => {
	const source = await readFile(new URL('../../src/layout/actions.ts', import.meta.url), 'utf8');

	assert.match(source, /export async function saveAdvancedSettings\([\s\S]*?baseline: AdvancedSettings,\s*\): Promise<true> \{/, 'the baseline is a required argument');
	assert.doesNotMatch(source, /baseline: AdvancedSettings\s*=/, 'the baseline is not defaulted from empty settings');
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
		() => saveAdvancedSettings(forbidden, { colorMode: 'color', optimize: true, passes: FULL_PASSES }, advancedSettingsForm(null)),
		(error) => error instanceof AdvancedSettingsError
			&& error.status === 403
			&& error.serverMessage === 'You don\'t have permission to access collection "pdf_settings".',
	);

	const clientWithoutPatch = { async get() { return { data: {} }; } };

	await assert.rejects(
		() => saveAdvancedSettings(clientWithoutPatch, { colorMode: 'color', optimize: true, passes: FULL_PASSES }, advancedSettingsForm(null)),
		(error) => error instanceof AdvancedSettingsError && error.status === null && error.serverMessage === null,
	);

	const networkFailure = { async patch() { throw new Error('Network Error'); } };

	await assert.rejects(
		() => saveAdvancedSettings(networkFailure, { colorMode: 'color', optimize: true, passes: FULL_PASSES }, advancedSettingsForm(null)),
		(error) => error instanceof AdvancedSettingsError && error.status === null && error.serverMessage === null,
	);
});

test('S35: the advanced form applies the engine defaults and reports whether it is pristine', () => {
	const defaults = { colorMode: 'color', optimize: false, passes: { objectStreams: true, dedup: true, recompressImages: true, compressStreams: true, subsetFonts: true } };

	assert.deepEqual(advancedSettingsForm({ colorMode: null, optimize: null, passes: EMPTY_PASSES }), defaults);
	assert.deepEqual(advancedSettingsForm(null), defaults);
	assert.deepEqual(
		advancedSettingsForm({ colorMode: 'gray', optimize: false, passes: FULL_PASSES }),
		{ colorMode: 'gray', optimize: false, passes: FULL_PASSES },
	);

	assert.equal(advancedSettingsDirty(defaults, { ...defaults, passes: { ...defaults.passes } }), false);
	assert.equal(advancedSettingsDirty(defaults, { ...defaults, colorMode: 'gray' }), true);
	assert.equal(advancedSettingsDirty(defaults, { ...defaults, optimize: true }), true);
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
	for (const key of Object.keys(enUS).filter((name) => name.startsWith('layout.pdf.advanced.'))) {
		assert.ok(enUS[key].trim() !== '', `${key} needs English copy`);
		assert.ok(esMX[key].trim() !== '', `${key} needs Spanish copy`);
	}

	assert.equal(t('en-US', 'layout.pdf.advanced.save'), 'Save');
	assert.equal(t('es-MX', 'layout.pdf.advanced.save'), 'Guardar');
	assert.equal(t('es_mx', 'layout.pdf.advanced.state_saved'), 'Guardado');
	assert.equal(t('fr-FR', 'layout.pdf.advanced.state_saved'), 'Saved');
	assert.equal(t(null, 'layout.pdf.advanced.loading'), 'Loading settings…');
});

test('S2: the advanced panel summarizes active passes with the live localized count', () => {
	const allTrue = { objectStreams: true, dedup: true, recompressImages: true, compressStreams: true, subsetFonts: true };
	const threeTrue = { ...allTrue, dedup: false, subsetFonts: false };

	assert.equal(activeAdvancedPasses(allTrue), 5);
	assert.equal(activeAdvancedPasses(threeTrue), 3);
	assert.equal(activeAdvancedPasses(FULL_PASSES), 2);
	assert.equal(advancedPassesSummary('es-MX', threeTrue), '3 de 5');
	assert.equal(advancedPassesSummary('en-US', threeTrue), '3 of 5');
	assert.equal(advancedPassesSummary('fr-FR', FULL_PASSES), '2 of 5');
});

test('S2: the form is dirty only relative to the baseline from the last load or saved write', () => {
	const loaded = advancedSettingsForm({
		colorMode: 'gray',
		optimize: true,
		passes: { objectStreams: true, dedup: true, recompressImages: false, compressStreams: true, subsetFonts: false },
	});
	const edited = { ...loaded, passes: { ...loaded.passes, subsetFonts: true } };

	assert.equal(advancedSettingsDirty(loaded, loaded), false);
	assert.equal(advancedSettingsDirty(loaded, { colorMode: 'gray', optimize: true, passes: { ...loaded.passes } }), false);
	assert.equal(advancedSettingsDirty(loaded, { ...loaded, optimize: false }), true);
	assert.equal(advancedSettingsDirty(loaded, { ...loaded, optimize: true }), false);
	assert.equal(advancedSettingsDirty(loaded, edited), true);
	assert.equal(advancedSettingsDirty(loaded, { ...loaded, passes: { ...loaded.passes } }), false);
	assert.equal(advancedSettingsDirty(edited, { ...edited, passes: { ...edited.passes } }), false);
	assert.equal(advancedSettingsDirty(edited, loaded), true);
});

test('S2: the advanced panel renders a compact four-option color selector, a native optimize checkbox and a collapsed passes summary', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(source, /class="pdf-color-options"/);
	assert.equal((source.match(/<v-radio\b/g) ?? []).length, 4, 'the color selector offers exactly four radio options');
	assert.match(source, /<v-checkbox[^>]*class="pdf-optimize"/);
	assert.match(source, /:aria-checked="advancedSettings\.optimize \? 'true' : 'false'"/);
	assert.match(source, /<details v-if="advancedSettings\.optimize" class="pdf-advanced-passes">/);
	assert.doesNotMatch(source, /<details[^>]*class="pdf-advanced-passes"[^>]*\bopen\b/, 'the passes group starts collapsed');
	assert.match(source, /advancedPassesSummary\(locale, advancedSettings\.value\.passes\)/);
	assert.match(source, /advancedBaseline\.value = advancedSettingsForm\(loaded\);/);
	assert.match(source, /advancedBaseline\.value = \{ colorMode: sent\.colorMode, optimize: sent\.optimize, passes: \{ \.\.\.sent\.passes \} \};/);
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
	assert.match(source, /layout\.pdf\.advanced\.title/);
	assert.match(source, /layout\.pdf\.advanced\.unavailable/);
	assert.match(source, /layout\.pdf\.advanced\.save_failed/);
	assert.match(source, /<v-checkbox/);
	assert.match(source, /<v-radio/);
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

test('S35 follow-up: Advanced can be reopened after a failed first load', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(
		source,
		/function onAdvancedToggle\(event: Event\): void \{\s*if \(!\(event\.target as HTMLDetailsElement\)\.open \|\| advancedLoadedOnce\.value\) return;\s*void loadAdvanced\(\);/,
		'opening starts a load without permanently marking it loaded first',
	);
	assert.match(
		source,
		/if \(loaded !== null\) advancedLoadedOnce\.value = true;/,
		'only a successful first load prevents another attempt',
	);
	assert.doesNotMatch(
		source,
		/advancedLoadedOnce\.value = true;[\s\S]{0,80}void loadAdvanced\(\);/,
		'a failed first load is retried when Advanced is reopened',
	);
});

test('S51 follow-up: stale sidebar outcomes and an old finally never overwrite a newer download', async () => {
	const source = await readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

	assert.match(
		source,
		/watch\(\s*\(\) => \[visible\.value, props\.collection\] as const,[\s\S]*?runRequestId \+= 1;[\s\S]*?busy\.value = null;/,
		'a collection change invalidates and clears the in-flight download',
	);
	assert.match(
		source,
		/watch\(selectedIds, \(\) => \{[\s\S]*?runRequestId \+= 1;[\s\S]*?busy\.value = null;/,
		'a selection change invalidates and clears the in-flight download',
	);
	assert.match(source, /const requestId = \+\+runRequestId;/, 'each download owns a request identity');
	assert.match(source, /const result = await requestCollectionDocument\([\s\S]*?if \(requestId !== runRequestId\) return;/, 'a late success is ignored');
	assert.match(source, /catch \(cause\) \{[\s\S]*?if \(requestId !== runRequestId\) return;/, 'a late failure is ignored');
	assert.match(source, /await extractApiErrorMessage\(cause\);\s*if \(requestId !== runRequestId\) return;/, 'identity is re-checked after awaited error parsing');
	assert.match(source, /finally \{[\s\S]*?if \(requestId === runRequestId\) busy\.value = null;/, 'a late finally never resets a newer request busy state');
	assert.match(source, /onBeforeUnmount\(\(\) => \{[\s\S]*?runRequestId \+= 1;/, 'unmount invalidates the in-flight download');
});

test('S25: the sidebar limit is the configured batch_size capped at 100, or 100 when unreadable', async () => {
	const answering = (batch_size) => ({ get: async () => ({ data: { data: { batch_size } } }) });

	assert.equal(await loadBatchLimit(answering(10)), 10);
	assert.equal(await loadBatchLimit(answering(500)), 100);
	for (const value of [null, 0, 2.5, '10']) assert.equal(await loadBatchLimit(answering(value)), 100);
	assert.equal(await loadBatchLimit({ get: async () => { throw new Error('403'); } }), 100);
});

test('S35: an unset optimize shows as off, an untouched form writes nothing and turning it on writes true', async () => {
	const bodies = [];
	const api = { patch: async (_url, body) => { bodies.push(body); } };
	const empty = { colorMode: null, optimize: null, passes: EMPTY_PASSES };
	const loaded = advancedSettingsForm(empty);

	assert.equal(loaded.optimize, false);
	await saveAdvancedSettings(api, advancedSettingsForm(empty), loaded);
	await saveAdvancedSettings(api, { ...loaded, optimize: true }, loaded);
	assert.deepEqual(bodies, [{}, { optimize: true }]);
});

test('S19: an unreadable stored pass value can be saved again as the passes shown', async () => {
	const patches = [];
	const api = {
		async get() { return { data: { data: { color_mode: 'color', optimize: true, optimize_passes: 'all' } } }; },
		async patch(url, body) { patches.push(body); return { data: {} }; },
	};
	const loaded = advancedSettingsForm(await loadAdvancedSettings(api));

	assert.equal(advancedSettingsDirty(loaded, loaded), true, 'Save is offered without any toggle');
	await saveAdvancedSettings(api, loaded, loaded);
	assert.deepEqual(patches, [{ optimize_passes: ['object_streams', 'dedup', 'recompress_images', 'compress_streams', 'subset_fonts'] }]);

	const off = { ...loaded, optimize: false };
	assert.equal(advancedSettingsDirty({ ...loaded, optimize: false }, off), false, 'nothing warns while optimize is off');
});

test('S15: one selected record whose key contains a comma uses the literal single-record route', () => {
	assert.equal(
		collectionDocumentUrl('invoices', [',r2'], 'zip', 'es'),
		'/pdf-studio/document/invoices/%2Cr2?output=zip&lang=es',
	);
});

test('S15: a batch with a key that contains a comma is refused before any request', async () => {
	const calls = [];
	const api = { get: async (url) => calls.push(url) };

	for (const [locale, message] of [['en-US', /contains a comma/], ['es-MX', /contiene una coma/]]) {
		await assert.rejects(
			requestCollectionDocument(api, { collection: 'invoices', ids: ['r1', ',r2'], output: 'merged', locale }),
			(error) => error instanceof CollectionDocumentError && message.test(error.serverMessage),
		);
	}

	assert.deepEqual(calls, []);
});
