import test from 'node:test';
import assert from 'node:assert/strict';
import { PDF_STUDIO_SCHEMA, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { enUS, esMX } from '../../src/shared/i18n/messages.ts';
import { fetchCollectionTemplates } from '../../src/collection-template/selection.ts';
import { loadTemplate } from '../../src/generate/template.ts';

test('S1/S3: pdf_templates declares no collection field or seeds and both catalogs drop the legacy keys', () => {
	const templates = PDF_STUDIO_SCHEMA.find((c) => c.collection === 'pdf_templates');
	assert.equal(templates.fields.some((f) => f.field === 'collection'), false);
	assert.equal(TRANSLATION_STRINGS.some((r) => r.key.startsWith('pdf_studio.field.templates.collection.')), false);
	for (const key of ['template.mismatched_collection', 'template.missing_for_collection', 'template.ambiguous_for_collection', 'template.not_found_or_unreadable']) {
		assert.equal(key in enUS, false);
		assert.equal(key in esMX, false);
	}
	assert.deepEqual(Object.keys(enUS).sort(), Object.keys(esMX).sort());
});

test('S3/L11: en-US and es-MX catalogs carry exactly the same keys', () => {
	assert.deepEqual(Object.keys(enUS).sort(), Object.keys(esMX).sort());
});

test('S3: selector lists every readable template across pages with no collection filter', async () => {
	const calls = [];
	const pages = [
		{ data: [{ id: 4, name: 'A', collection: 'invoices' }, { id: 5, name: null }], meta: { filter_count: 3 } },
		{ data: [{ id: 8, name: 'B' }], meta: { filter_count: 3 } },
	];
	const rows = await fetchCollectionTemplates({ async get(url, config) { calls.push({ url, config }); return { data: pages[calls.length - 1] }; } }, 2);
	assert.deepEqual(calls.map((c) => c.url), ['/items/pdf_templates', '/items/pdf_templates']);
	for (const call of calls) {
		assert.equal('filter' in call.config.params, false);
		assert.deepEqual(call.config.params.fields, ['id', 'name']);
	}
	assert.deepEqual(rows, [{ id: 4, name: 'A' }, { id: 5, name: null }, { id: 8, name: 'B' }]);
});

test('S2: assignment is authoritative and fail-closed; legacy collection value and override are refused/ignored correctly', async () => {
	const template = { id: 7, collection: 'quotes', html: '<p>x</p>', css: null, header_html: null, footer_html: null, theme: 3 };
	const port = (assignment, reads = []) => ({
		async readSettings() { return null; },
		async readCollectionTemplate() { return assignment; },
		async readTemplateById(id) { reads.push(String(id)); return String(id) === '7' ? template : null; },
		async readThemeById() { return { id: 3, name: 'T', css: ':root{}' }; },
		async readRecords() { return []; },
	});
	const ok = await loadTemplate(port({ state: 'assigned', templateId: 7 }), { collection: 'invoices' });
	assert.equal(ok.id, 7);
	assert.equal('collection' in ok, false);
	await assert.rejects(() => loadTemplate(port({ state: 'unassigned' }), { collection: 'invoices' }), (e) => e.code === 'PDF_STUDIO_INVALID_CONFIGURATION');
	const reads = [];
	await assert.rejects(() => loadTemplate(port({ state: 'assigned', templateId: 7 }, reads), { collection: 'invoices', templateId: '9' }), (e) => e.code === 'PDF_STUDIO_REQUEST_INVALID' && !/\b7\b/.test(e.message));
	assert.deepEqual(reads, ['7'], 'the assigned template is read with the caller permissions before the restatement is compared');
});
