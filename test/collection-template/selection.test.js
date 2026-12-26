import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	COLLECTION_TEMPLATE_FIELD,
	COLLECTION_TEMPLATE_INTERFACE,
	SYSTEM_SCHEMA,
} from '../../src/shared/schema/definition.ts';
import {
	fetchCollectionTemplates,
	INTERFACE_ID,
	normalizeTemplateValue,
	templateOptionLabel,
	templateOptions,
} from '../../src/collection-template/selection.ts';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('S1: the bundle registers the collection-template interface and keeps the existing entries', async () => {
	const manifest = JSON.parse(await read('../../package.json'));
	const entries = manifest['directus:extension'].entries;

	assert.deepEqual(entries.slice(0, 4), [
		{ type: 'endpoint', name: 'preview', source: 'src/endpoint/index.ts' },
		{ type: 'hook', name: 'initialize', source: 'src/hook/index.ts' },
		{ type: 'interface', name: 'pdf-studio-actions', source: 'src/interface/index.ts' },
		{ type: 'layout', name: 'pdf-sidebar', source: 'src/layout/index.ts' },
	]);
	assert.deepEqual(entries[4], {
		type: 'interface',
		name: 'collection-template',
		source: 'src/collection-template/index.ts',
	});
});

test('S1: the interface id is the one the schema assigns to the assignment field', async () => {
	assert.equal(INTERFACE_ID, COLLECTION_TEMPLATE_INTERFACE);
	assert.equal(COLLECTION_TEMPLATE_FIELD, 'pdf_studio_template');

	const field = SYSTEM_SCHEMA[0].fields.find((entry) => entry.field === COLLECTION_TEMPLATE_FIELD);
	assert.ok(field, 'the assignment field exists on the system collection');
	assert.equal(field.interface, INTERFACE_ID);

	const source = await read('../../src/collection-template/index.ts');
	assert.match(source, /id:\s*INTERFACE_ID/);
	assert.match(source, /component:\s*InterfaceComponent/);
	assert.match(source, /types:\s*\['integer'\]/);
});

test('S1–S2: the assignment keeps the native label and honors the native disabled contract', async () => {
	const definition = await read('../../src/collection-template/index.ts');
	const component = await read('../../src/collection-template/index.vue');

	assert.doesNotMatch(definition, /hideLabel/, 'the native field label and menu are not hidden');
	assert.doesNotMatch(component, /<h2/, 'the component renders no custom heading');
	assert.doesNotMatch(component, /interface\.metadata\.name/, 'the component renders no custom instance title');
	assert.doesNotMatch(component, /pdf-template-label/, 'the component renders no custom field label');
	assert.doesNotMatch(component, /collection_template\.label/, 'the native field label is the only label');
	assert.match(component, /:disabled="disabled \|\| loading/, 'the selector honors Directus disabled and loading state');
	assert.match(component, /input:\s*\[value:\s*number \| null\]/, 'the assignment value contract is unchanged');
});

test('S1: the selector saves through the native Guardar button through a drawer picker over every readable template', async () => {
	const component = await read('../../src/collection-template/index.vue');

	assert.match(component, /<v-drawer/, 'the picker is the Directus drawer');
	assert.match(component, /filterTemplates\(options\.value/, 'the picker is fed the readable templates');
	assert.match(component, /@click="select\(null\)"/, 'the assignment can be cleared');
	assert.match(component, /onBeforeUnmount\(forget\)/, 'object URLs are released');
	assert.match(component, /useApi/, 'templates are read through the host API client');
	assert.match(component, /select\(draft\.value\)/, 'a selection is emitted as the field value');
	assert.match(component, /input:\s*\[value:\s*number \| null\]/, 'the field value is a numeric id or null');
	assert.match(component, /primaryKey/, 'the form primary key guards the pending template load');
	assert.match(component, /fetchCollectionTemplates\(api as unknown as TemplateListClient\)/, 'the selector lists every readable template, not one collection');
	assert.doesNotMatch(component, /interface\/actions/, 'the removed item-action helpers are not used');
	assert.doesNotMatch(component, /<v-button[^>]*@click="save"/, 'the selector never saves the form itself');
});

test('S1: every readable template is offered by numeric id and label', () => {
	const rows = [
		{ id: 3, name: 'Facturas' },
		{ id: 4, name: '' },
	];

	assert.deepEqual(templateOptions(rows, 'en-US'), [
		{ text: 'Facturas', value: 3 },
		{ text: 'Template 4', value: 4 },
	]);
	assert.equal(templateOptionLabel({ id: 7, name: null }, 'es-MX'), 'Plantilla 7');
	assert.equal(templateOptionLabel({ id: 7, name: 'Cotizaciones' }, 'es-MX'), 'Cotizaciones');
});

test('S1: a stored assignment is a numeric template id or null', () => {
	assert.equal(normalizeTemplateValue(1), 1);
	assert.equal(normalizeTemplateValue('12'), 12);
	assert.equal(normalizeTemplateValue(null), null);
	assert.equal(normalizeTemplateValue(undefined), null);
	assert.equal(normalizeTemplateValue(''), null);
	assert.equal(normalizeTemplateValue('not-a-template'), null);
	assert.equal(normalizeTemplateValue(0), null);
});

test('S1: the selector lists every readable template across pages regardless of collection', async () => {
	const calls = [];
	const pages = [
		{ data: [{ id: 1, name: 'Uno' }, { id: 2, name: null }], meta: { filter_count: 4 } },
		{ data: [{ id: 3, name: 'Tres' }, { id: 9, name: 'Otro' }], meta: { filter_count: 4 } },
	];
	const api = {
		async get(url, config) {
			calls.push({ url, config });

			return { data: pages[calls.length - 1] };
		},
	};

	const rows = await fetchCollectionTemplates(api, 2);

	assert.equal(calls[0].url, '/items/pdf_templates');
	assert.equal('filter' in calls[0].config.params, false, 'templates are not filtered by collection');
	assert.deepEqual(calls[0].config.params.fields, ['id', 'name']);
	assert.deepEqual(calls.map((call) => call.config.params.offset), [0, 2]);
	assert.deepEqual(rows, [
		{ id: 1, name: 'Uno' },
		{ id: 2, name: null },
		{ id: 3, name: 'Tres' },
		{ id: 9, name: 'Otro' },
	]);
});

test('S1: pagination follows filter_count past a capped short page and keeps response order', async () => {
	const calls = [];
	const pages = [
		{ data: [{ id: 9, name: 'Nueve' }, { id: 2, name: null }], meta: { filter_count: 4 } },
		{ data: [{ id: 7, name: 'Siete' }], meta: { filter_count: 4 } },
		{ data: [{ id: 4, name: 'Cuatro' }], meta: { filter_count: 4 } },
	];
	const api = {
		async get(url, config) {
			calls.push({ url, config });

			return { data: pages[calls.length - 1] };
		},
	};

	const rows = await fetchCollectionTemplates(api, 5);

	assert.deepEqual(calls.map((call) => call.config.params.offset), [0, 2, 3]);
	assert.deepEqual(calls.map((call) => call.config.params.limit), [5, 5, 5]);
	assert.deepEqual(rows, [
		{ id: 9, name: 'Nueve' },
		{ id: 2, name: null },
		{ id: 7, name: 'Siete' },
		{ id: 4, name: 'Cuatro' },
	]);
});

test('S1: pagination stops on an empty page even when filter_count reports more rows', async () => {
	const calls = [];
	const pages = [
		{ data: [{ id: 1, name: 'Uno' }, { id: 2, name: null }], meta: { filter_count: 5 } },
		{ data: [], meta: { filter_count: 5 } },
	];
	const api = {
		async get(url, config) {
			calls.push({ url, config });

			return { data: pages[calls.length - 1] };
		},
	};

	const rows = await fetchCollectionTemplates(api, 2);

	assert.deepEqual(calls.map((call) => call.config.params.offset), [0, 2]);
	assert.deepEqual(rows, [
		{ id: 1, name: 'Uno' },
		{ id: 2, name: null },
	]);
});

test('S1: pagination stops when a page contributes no new template ids', async () => {
	const calls = [];
	const page = { data: [{ id: 1, name: 'Uno' }, { id: 2, name: null }], meta: { filter_count: 10 } };
	const api = {
		async get(url, config) {
			calls.push({ url, config });

			return { data: page };
		},
	};

	const rows = await fetchCollectionTemplates(api, 2);

	assert.deepEqual(calls.map((call) => call.config.params.offset), [0, 2]);
	assert.deepEqual(rows, [
		{ id: 1, name: 'Uno' },
		{ id: 2, name: null },
	]);
});

test('S1: an unreadable template list fails instead of pretending the collection has none', async () => {
	const api = { async get() { return { data: { errors: [] } }; } };

	await assert.rejects(() => fetchCollectionTemplates(api), /could not be listed/);
});
