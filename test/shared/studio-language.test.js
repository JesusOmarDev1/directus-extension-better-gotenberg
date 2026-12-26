import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ref } from 'vue';

import { useStudioLanguage } from '../../src/shared/studio-language.ts';
import { requestItemDocument } from '../../src/interface/actions.ts';
import { collectionDocumentUrl, requestCollectionDocument } from '../../src/layout/actions.ts';
import { t } from '../../src/shared/i18n/index.ts';

const DATA = [{ code: 'es-MX', name: 'Español' }, { code: 'de', name: null }];

function setup({ enabled = true, fail = false } = {}) {
	const calls = [];
	const on = ref(enabled);
	const api = { async get(url, config) {
		calls.push([url, config.headers['Directus-Locale']]);
		if (fail) throw new Error('offline');

		return { data: { data: DATA } };
	} };

	return { calls, on, state: useStudioLanguage(api, 'es-MX', () => 'my orders', () => on.value) };
}

test('S17: the options are the template language, then each language by name or code', async () => {
	const { calls, state } = setup();

	await state.load();
	await state.load();

	assert.deepEqual(calls, [['/pdf-studio/languages/my%20orders', 'es-MX']], 'read once');
	assert.deepEqual(state.items.value, [
		{ text: 'Idioma de la plantilla', value: '' },
		{ text: 'Español', value: 'es-MX' },
		{ text: 'de', value: 'de' },
	]);
	assert.equal(state.language.value, '');
});

test('S17: a disabled collection asks nothing, a failure hides the selector, reset forgets', async () => {
	const disabled = setup({ enabled: false });

	await disabled.state.load();
	assert.deepEqual(disabled.calls, []);
	assert.deepEqual(disabled.state.items.value, []);

	const failed = setup({ fail: true });

	await failed.state.load();
	assert.deepEqual(failed.state.items.value, []);

	const chosen = setup();

	await chosen.state.load();
	chosen.state.language.value = 'de';
	chosen.state.reset();
	assert.equal(chosen.state.language.value, '');
	assert.deepEqual(chosen.state.items.value, []);
});

test('S17: preview, download, merged and ZIP send the chosen language; the template language sends none', async () => {
	const urls = [];
	const api = { async get(url) { urls.push(url); return { data: new Blob(['x']) }; } };
	const item = { collection: 'c', id: '1' };

	await requestItemDocument(api, { ...item, language: 'es-MX', preview: true });
	await requestItemDocument(api, { ...item, language: 'es-MX' });
	await requestItemDocument(api, { ...item, language: '' });
	await requestCollectionDocument(api, { collection: 'c', ids: ['1'], output: 'zip', language: 'de' });

	assert.deepEqual(urls, [
		'/pdf-studio/document/c/1?output=preview&lang=es-MX',
		'/pdf-studio/document/c/1?lang=es-MX',
		'/pdf-studio/document/c/1',
		'/pdf-studio/document/c?id=1&output=zip&lang=de',
	]);
	assert.equal(collectionDocumentUrl('c', [1], 'merged', ''), '/pdf-studio/document/c?id=1&output=merged');
});

test('S17: the label is catalogued and both surfaces wire the selector', async () => {
	assert.equal(t('en-US', 'studio.language'), 'Language');
	assert.equal(t('es-MX', 'studio.language'), 'Idioma');

	const source = (path) => readFile(new URL(`../../src/${path}`, import.meta.url), 'utf8');
	const item = await source('interface/interface.vue');
	const sidebar = await source('layout/pdf-sidebar.vue');

	assert.match(item, /class="preview-language"/);
	assert.match(item, /closest\('\.preview-language'\)[\s\S]{0,80}'Escape'/, 'dialog shortcuts leave the focused select alone');
	assert.match(item, /function changeLanguage[\s\S]{0,300}viewer\.cancelRun\(\)/);
	assert.match(sidebar, /class="pdf-language"/);
	assert.match(
		sidebar,
		/\[props\.collection, templateId\.value, actionsAvailable\.value, visible\.value\],\s*\(\) => \{\s*resetLanguages\(\);\s*void loadLanguages\(\);/,
		'everything that enables the list also reloads it',
	);
	assert.match(sidebar, /language: language\.value/);
});

test('S17: cancelling a run aborts its request', async () => {
	const { createViewer } = await import('../../src/interface/viewer.ts');
	const viewer = createViewer({ view: {}, loadEngine: async () => {}, renderFailed: () => '' });
	const run = viewer.startRun();

	viewer.cancelRun();
	assert.equal(run.signal.aborted, true);
	assert.equal(run.isCurrent(), false);
});

// A `v-select` menu is teleported outside the modal dialog, where the browser makes it inert.
test('S17: the dialog selector is a native select, which opens above the modal', async () => {
	const item = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');

	assert.match(item, /class="preview-language"[\s\S]{0,120}<select\b/);
	assert.doesNotMatch(item, /<v-select\b/);
});
