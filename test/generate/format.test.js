import assert from 'node:assert/strict';
import { test } from 'node:test';

import { previewRecord } from '../../src/endpoint/handler.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { markReady } from '../../src/shared/readiness.ts';
import { PDF_STUDIO_SCHEMA, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { decoder, fakeDataPort, pdfBytes } from './support.js';

const TEMPLATE = {
	id: 7,
	html: '<p>{{datetime $at}}|{{number $qty 1}}</p>',
	header_html: '<p>{{date $at long}}</p>',
	footer_html: null,
	pdf_watermark: '{{date $at short}}',
	css: '',
	theme: 1,
	logo: null,
};

function setup(extra = {}) {
	const data = fakeDataPort({
		collectionTemplate: { state: 'assigned', templateId: 7 },
		templatesById: { 7: { ...TEMPLATE, ...extra } },
		themesById: { 1: { id: 1, name: 't', css: '' } },
		records: [{ id: 'r1', at: '2026-03-05T00:00:00.000Z', qty: '1234.5' }],
	});
	const forms = [];
	const http = async ({ form }) => {
		forms.push(form);

		return { status: 200, ok: true, traceId: null, bytes: pdfBytes(), message: '' };
	};

	return { data, forms, http };
}

const plain = (text) => text.replace(/[\u00a0\u202f]/g, ' ');

async function documents(extra) {
	markReady();

	const { data, forms, http } = setup(extra);

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http });

	const index = forms[0].getAll('files').find((file) => file.name === 'index.html');
	const { html } = await previewRecord({ collection: 'invoices', id: 'r1' }, setup(extra).data);

	return {
		pdf: plain(await index.text()),
		stages: plain(forms[0].get('stages')),
		preview: plain(String(typeof html === 'string' ? html : decoder.decode(html))),
	};
}

test('S7/S8: the PDF, its watermark and the preview use the template language and time zone', async () => {
	const { pdf, preview, stages } = await documents({ pdf_language: 'es-MX', pdf_timezone: ' America/Mexico_City ' });

	for (const html of [pdf, preview]) {
		assert.match(html, /<p>4 mar 2026, 6:00 p\.m\.\|1,234\.5<\/p>/);
		assert.match(html, /<p>4 de marzo de 2026<\/p>/);
	}
	assert.match(stages, /"text":"04\/03\/26"/);
});

test('S8: without the settings the helpers use en-US and UTC', async () => {
	for (const extra of [{}, { pdf_timezone: null }, { pdf_timezone: '  ' }]) {
		const { pdf, preview } = await documents(extra);

		for (const html of [pdf, preview]) assert.match(html, /<p>Mar 5, 2026, 12:00 AM\|1,234\.5<\/p>/);
	}
});

test('T6 S11: rows stored before the defaults, with no language or with pt-BR, keep generating', async () => {
	const stored = [
		[{ pdf_language: null }, /<p>Mar 5, 2026, 12:00 AM\|1,234\.5<\/p>/],
		[{ pdf_language: 'pt-BR' }, /<p>5 de mar\. de 2026, 00:00\|1\.234,5<\/p>/],
	];

	for (const [extra, printed] of stored) {
		const { pdf, preview } = await documents(extra);

		for (const html of [pdf, preview]) assert.match(html, printed);
	}
});

test('S8: an invalid time zone is an invalid template, refused before the engine without quoting it', async () => {
	for (const value of ['CDMX', 'America/Nowhere', '+05:00', '"><script>']) {
		const { data, forms, http } = setup({ pdf_timezone: value });

		await assert.rejects(generate({ collection: 'invoices', ids: ['r1'] }, { data, http }), (error) => {
			assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
			assert.match(error.message, /pdf_templates\.7\.pdf_timezone/);
			assert.ok(!error.message.includes(value));
			return true;
		});
		assert.equal(forms.length, 0);
	}
});

test('S8: pdf_timezone is an optional native dropdown that accepts other IANA names', () => {
	const field = PDF_STUDIO_SCHEMA.find((entry) => entry.collection === 'pdf_templates').fields
		.find((entry) => entry.field === 'pdf_timezone');

	assert.equal(field.type, 'string');
	assert.equal(field.interface, 'select-dropdown');
	assert.equal(field.options.allowOther, true);
	assert.equal(field.options.allowNone, true);
	assert.equal(field.nullable, true);
	assert.equal(field.defaultValue, 'UTC');
	assert.notEqual(field.required, true);
	assert.deepEqual(field.translations.map((entry) => entry.translation), ['Zona horaria', 'Time zone']);

	for (const choice of field.options.choices) {
		assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: choice.value }), choice.value);
	}

	const notes = TRANSLATION_STRINGS.filter((entry) => entry.key === 'pdf_studio.field.templates.pdf_timezone.note');

	assert.deepEqual(notes.map((entry) => entry.language).sort(), ['en-US', 'es-MX']);
});

test('S8: no seeded translation string holds characters the Studio translator reads as syntax', () => {
	// Studio compiles a `$t:` string as a vue-i18n message: nested braces break the whole form.
	for (const entry of TRANSLATION_STRINGS) {
		// `{'{'}` is its escape for a literal brace.
		assert.doesNotMatch(entry.value.replace(/\{'[{}]'\}/g, ''), /[{}]/, `${entry.key} ${entry.language}`);
	}
});
