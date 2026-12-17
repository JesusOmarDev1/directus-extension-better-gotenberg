import test from 'node:test';
import assert from 'node:assert/strict';

import { loadTemplate, loadTheme } from '../../src/generate/template.ts';
import { fakeDataPort } from './support.js';

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: 'p{}', theme: null };

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

test('S4: the option value wins over the collection and is read by id', async () => {
	const data = fakeDataPort({ templatesById: { 7: TEMPLATE }, templatesForCollection: [{ ...TEMPLATE, id: 9 }] });

	const template = await loadTemplate(data, { collection: 'invoices', templateId: '7' });

	assert.equal(template.id, 7);
	assert.deepEqual(data.calls.templatesById, ['7']);
	assert.deepEqual(data.calls.templatesForCollection, [], 'the collection is not queried when the option names a template');
});

test('S4: without an option the template is resolved from the record collection', async () => {
	const data = fakeDataPort({ templatesForCollection: [TEMPLATE] });

	const template = await loadTemplate(data, { collection: 'invoices' });

	assert.equal(template.id, 7);
	assert.deepEqual(data.calls.templatesForCollection, ['invoices']);
	assert.deepEqual(data.calls.templatesById, []);
});

test('S4: zero candidates report a neutral error naming the collection and the collection to fill', async () => {
	const data = fakeDataPort({ templatesForCollection: [] });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /No PDF Studio template is configured for collection "invoices"/);
		assert.match(error.message, /pdf_templates/);
		return true;
	});
});

test('S4: more than one candidate reports how many and how to disambiguate', async () => {
	const data = fakeDataPort({ templatesForCollection: [TEMPLATE, { ...TEMPLATE, id: 8 }, { ...TEMPLATE, id: 9 }] });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /more than one PDF Studio template/i);
		assert.match(error.message, /3 candidates/);
		assert.match(error.message, /collection "invoices"/);
		assert.match(error.message, /template parameter/);
		return true;
	});
});

test('S4: an option value that is not readable is reported as not found', async () => {
	const data = fakeDataPort({ templatesById: {} });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices', templateId: '7' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /template "7" was not found or is not readable/);
		return true;
	});
});

test('S4: a template bound to another collection is refused', async () => {
	const data = fakeDataPort({ templatesById: { 7: { ...TEMPLATE, collection: 'quotes' } } });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices', templateId: '7' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /bound to collection "quotes"/);
		assert.match(error.message, /"invoices"/);
		return true;
	});
});

test('S14: the four template-resolution diagnostics follow the requester locale', async () => {
	// S11 states that every requester-facing diagnostic is rendered in the requester's
	// locale; these four were the ones still shipping fixed English text.
	const cases = [
		{
			label: 'no candidate',
			data: () => fakeDataPort({ templatesForCollection: [] }),
			input: { collection: 'invoices' },
			english: /No PDF Studio template is configured for collection "invoices"/,
			spanish: /No hay ninguna plantilla de PDF Studio configurada para la colección "invoices"/,
		},
		{
			label: 'several candidates',
			data: () => fakeDataPort({ templatesForCollection: [TEMPLATE, { ...TEMPLATE, id: 8 }] }),
			input: { collection: 'invoices' },
			english: /More than one PDF Studio template is configured for collection "invoices": 2 candidates/,
			spanish: /Hay más de una plantilla de PDF Studio configurada para la colección "invoices": se leyeron 2 candidatas/,
		},
		{
			label: 'unreadable option',
			data: () => fakeDataPort({ templatesById: {} }),
			input: { collection: 'invoices', templateId: '7' },
			english: /PDF Studio template "7" was not found or is not readable/,
			spanish: /La plantilla de PDF Studio "7" no se encontró o no es legible/,
		},
		{
			label: 'another collection',
			data: () => fakeDataPort({ templatesById: { 7: { ...TEMPLATE, collection: 'quotes' } } }),
			input: { collection: 'invoices', templateId: '7' },
			english: /The selected PDF Studio template is bound to collection "quotes" but the records come from "invoices"/,
			spanish: /está vinculada a la colección "quotes" pero los registros provienen de "invoices"/,
		},
	];

	for (const { label, data, input, english, spanish } of cases) {
		const plain = await rejection(() => loadTemplate(data(), input));
		const mexican = await rejection(() => loadTemplate(data(), { ...input, locale: 'es-MX' }));
		const unknown = await rejection(() => loadTemplate(data(), { ...input, locale: 'de-DE' }));

		assert.equal(plain.code, 'PDF_STUDIO_INVALID_CONFIGURATION', label);
		assert.match(plain.message, english, label);
		assert.equal(mexican.code, plain.code, `${label}: the diagnostic code never changes`);
		assert.match(mexican.message, spanish, label);
		assert.doesNotMatch(mexican.message, english, `${label}: the Spanish message is not the English one`);
		assert.equal(unknown.message, plain.message, `${label}: an unsupported locale falls back to en-US`);
	}
});

test('S2: an unusable template is refused before any record is read', async () => {
	const empty = fakeDataPort({ templatesById: { 7: { ...TEMPLATE, html: '   ' } } });

	await assert.rejects(() => loadTemplate(empty, { collection: 'invoices', templateId: '7' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /html/);
		return true;
	});

	const broken = fakeDataPort({ templatesById: { 7: { ...TEMPLATE, html: '{{#if $notes}}sin cierre' } } });

	await assert.rejects(() => loadTemplate(broken, { collection: 'invoices', templateId: '7' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /template/i);
		return true;
	});
});

test('S7: a theme the user cannot read is a diagnostic, not an empty stylesheet', async () => {
	const data = fakeDataPort({ templatesById: { 7: { ...TEMPLATE, theme: 3 } }, themesById: {} });

	await assert.rejects(() => loadTheme(data, 3), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_THEME_UNAVAILABLE');
		assert.match(error.message, /theme 3/);
		assert.match(error.message, /permissions/);
		return true;
	});

	const readable = fakeDataPort({ themesById: { 3: { id: 3, name: 'Professional', css: ':root{}' } } });
	const theme = await loadTheme(readable, 3);

	assert.equal(theme.css, ':root{}');
});

test('S2: a template without a theme is refused before generation', async () => {
	const data = fakeDataPort({ templatesById: { 7: TEMPLATE } });

	await assert.rejects(() => loadTheme(data, null), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_THEME_UNAVAILABLE');
		assert.match(error.message, /theme/);
		return true;
	});
	assert.deepEqual(data.calls.themesById, []);
});

test('S10: header_html and footer_html are loaded with the template and stay optional', async () => {
	const data = fakeDataPort({
		templatesForCollection: [
			{ ...TEMPLATE, header_html: '<p>{{ $title }}</p>', footer_html: '   ' },
		],
	});

	const template = await loadTemplate(data, { collection: 'invoices' });

	assert.equal(template.headerHtml, '<p>{{ $title }}</p>');
	assert.equal(template.footerHtml, null, 'a blank footer means no footer');
});

test('S10: a header that needs @item outside a loop is refused with the existing diagnostic', async () => {
	const data = fakeDataPort({ templatesForCollection: [{ ...TEMPLATE, header_html: '<p>{{ @item.name }}</p>' }] });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /header_html/);
		assert.match(error.message, /@item outside a loop/, 'the renderer diagnostic is reused, naming the field');
		return true;
	});
});

test('S10: a footer with a structural mistake is refused with the existing diagnostic', async () => {
	const data = fakeDataPort({ templatesForCollection: [{ ...TEMPLATE, footer_html: '{{#each $lines}}<p>{{ @item.n }}</p>' }] });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /footer_html/);
		return true;
	});
});
