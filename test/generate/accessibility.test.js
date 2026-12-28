import assert from 'node:assert/strict';
import { test } from 'node:test';

import { previewRecord } from '../../src/endpoint/handler.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { markReady } from '../../src/shared/readiness.ts';
import { PDF_STUDIO_SCHEMA } from '../../src/shared/schema/definition.ts';
import { planSchema } from '../../src/shared/schema/plan.ts';
import { decoder, fakeDataPort, pdfBytes } from './support.js';

const TEMPLATE = { id: 7, html: '<h1>{{ $title }}</h1>', header_html: null, footer_html: null, css: '', theme: 1, logo: null };

function setup(extra = {}) {
	const data = fakeDataPort({
		collectionTemplate: { state: 'assigned', templateId: 7 },
		templatesById: { 7: { ...TEMPLATE, ...extra } },
		themesById: { 1: { id: 1, name: 't', css: '' } },
		records: [{ id: 'r1', title: 'Uno' }],
	});
	const forms = [];
	const http = async ({ form }) => {
		forms.push(form);

		return { status: 200, ok: true, traceId: null, bytes: pdfBytes(), message: '' };
	};

	return { data, forms, http };
}

async function convert(extra) {
	const { data, forms, http } = setup(extra);

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	const form = forms[0];
	const index = form.getAll('files').find((file) => file.name === 'index.html');

	return { fields: [...form.keys()].filter((key) => key !== 'files'), form, html: await index.text() };
}

test('S29: templates without the settings send exactly the previous request', async () => {
	const before = await convert({});
	const off = await convert({ pdf_tagged: false, pdf_bookmarks: false, pdf_language: '  ' });

	for (const result of [before, off]) {
		assert.deepEqual(result.fields, ['preferCssPageSize', 'stages']);
		assert.ok(result.html.startsWith('<!DOCTYPE html>\n<html>\n<head>\n'));
	}
	assert.equal(before.html, off.html);
});

test('S29: a tagged template sends nativeTaggedPdf only', async () => {
	const { fields, form } = await convert({ pdf_tagged: true });

	assert.deepEqual(fields, ['preferCssPageSize', 'nativeTaggedPdf', 'stages']);
	assert.equal(form.get('nativeTaggedPdf'), 'true');
});

test('S29: bookmarks imply tagging', async () => {
	const { fields, form } = await convert({ pdf_tagged: false, pdf_bookmarks: true });

	assert.deepEqual(fields, ['preferCssPageSize', 'nativeTaggedPdf', 'nativeBookmarks', 'stages']);
	assert.equal(form.get('nativeBookmarks'), 'true');
});

test('S29: the language becomes the lang attribute of <html> and no form field', async () => {
	const { fields, html } = await convert({ pdf_language: ' es-MX ' });

	assert.ok(html.startsWith('<!DOCTYPE html>\n<html lang="es-MX">\n<head>\n'));
	assert.deepEqual(fields, ['preferCssPageSize', 'stages']);
});

test('S29: the preview carries the same lang', async () => {
	markReady();
	const { data } = setup({ pdf_language: 'pt-BR' });
	const { html } = await previewRecord({ collection: 'invoices', id: 'r1' }, data);

	assert.match(String(typeof html === 'string' ? html : decoder.decode(html)), /<html lang="pt-BR">/);
});

test('S29: an invalid language tag is refused before the engine, without quoting it', async () => {
	for (const value of ['español', 'es_MX', 'e', 'es-', 'es"><script>']) {
		const { data, forms, http } = setup({ pdf_language: value });

		await assert.rejects(generate({ collection: 'invoices', ids: ['r1'] }, { data, http }), (error) => {
			assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
			assert.match(error.message, /pdf_language/);
			assert.ok(!error.message.includes('script'));

			return true;
		});
		assert.equal(forms.length, 0);
	}
});

test('S29: the schema adds the accessibility fields, off by default and in en-US', () => {
	const fields = PDF_STUDIO_SCHEMA.find((entry) => entry.collection === 'pdf_templates').fields;
	const field = (name) => fields.find((entry) => entry.field === name);

	for (const name of ['pdf_tagged', 'pdf_bookmarks']) {
		assert.equal(field(name).type, 'boolean');
		assert.equal(field(name).defaultValue, false);
		assert.equal(field(name).group, 'pdf_accessibility');
	}
	assert.equal(field('pdf_language').type, 'string');
	assert.ok(
		!field('pdf_language').conditions.some((condition) => condition.hidden),
		'the language also sets the format locale, so it shows without tagging',
	);
	assert.equal(field('pdf_language').defaultValue, 'en-US');
	assert.equal(field('pdf_language').options.allowOther, false);

	const pattern = new RegExp(field('pdf_language').validation._and[0]._or[1].pdf_language._regex);

	for (const valid of ['es', 'es-MX', 'en-US', 'zh-Hant-TW', 'es-419']) assert.match(valid, pattern);
	for (const invalid of ['español', 'es_MX', 'e', 'es-']) assert.doesNotMatch(invalid, pattern);
});

test('S29: an existing installation gains the fields once', async () => {
	const templates = PDF_STUDIO_SCHEMA.find((entry) => entry.collection === 'pdf_templates');
	const added = templates.fields.filter((field) => field.field.startsWith('pdf_'));
	const snapshotOf = (fields) => ({
		relations: [],
		collections: {
			pdf_templates: {
				singleton: false,
				hasItems: true,
				fields: Object.fromEntries(fields.map((field) => [field.field, {
					...field,
					interface: field.interface ?? null,
					special: field.special ?? [],
					nullable: field.nullable ?? true,
				}])),
			},
		},
	});
	const plan = (fields) => planSchema(snapshotOf(fields), [templates]);
	const first = plan(templates.fields.filter((field) => !added.includes(field)));

	assert.deepEqual(first.conflicts, []);
	// The Accessibility group is created here, so it and its fields are placed in the declared order.
	const placed = added.map((field) => field.field === 'pdf_accessibility' || field.group === 'pdf_accessibility'
		? { ...field, sort: templates.fields.indexOf(field) }
		: field);

	assert.deepEqual(first.addFields.map((entry) => entry.definition), placed);
	assert.deepEqual(plan(templates.fields).addFields, []);
});
