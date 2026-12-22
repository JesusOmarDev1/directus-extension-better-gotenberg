import test from 'node:test';
import assert from 'node:assert/strict';

import { loadTemplate, loadTheme } from '../../src/generate/template.ts';
import { describeFailure } from '../../src/endpoint/handler.ts';
import { fakeDataPort } from './support.js';

const TEMPLATE = { id: 7, html: '<h1>{{ $title }}</h1>', css: 'p{}', theme: null };

/** A collection whose `directus_collections.pdf_studio_template` names one template. */
const assigned = (templateId) => ({ collectionTemplate: { state: 'assigned', templateId } });

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

test('S2: the collection assignment selects the template without any query option', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: { 7: TEMPLATE }, templatesForCollection: [{ ...TEMPLATE, id: 9 }] });

	const template = await loadTemplate(data, { collection: 'invoices' });

	assert.equal(template.id, 7);
	assert.equal('collection' in template, false, 'the resolved template is not bound to a collection');
	assert.deepEqual(data.calls.collectionTemplates, ['invoices'], 'the assignment is read for the collection');
	assert.deepEqual(data.calls.templatesById, ['7'], 'only the assigned template is fetched');
	assert.deepEqual(data.calls.templatesForCollection, [], 'the collection never falls back to scanning templates');
});

test('S2: a collection without an assignment is refused even when exactly one template exists', async () => {
	const data = fakeDataPort({
		collectionTemplate: { state: 'unassigned' },
		templatesForCollection: [TEMPLATE],
		templatesById: { 7: TEMPLATE },
	});

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /Collection "invoices" has no PDF Studio template assigned/);
		assert.match(error.message, /collection configuration \(PDF Template\)/, 'the English message names the field in English');
		assert.doesNotMatch(error.message, /Plantilla PDF/, 'the Spanish field label never leaks into the English message');
		return true;
	});

	assert.deepEqual(data.calls.templatesById, [], 'no template is fetched without an assignment');
	assert.deepEqual(data.calls.templatesForCollection, [], 'a single template is never selected implicitly');
});

test('S2: an unreadable collection assignment fails closed and fetches no template', async () => {
	const data = fakeDataPort({ collectionTemplate: { state: 'unreadable' }, templatesById: { 7: TEMPLATE } });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /assignment of collection "invoices" could not be read/);
		assert.doesNotMatch(error.message, /permissions/, 'the assignment read is system-scoped, not a caller permission fault');
		return true;
	});

	assert.deepEqual(data.calls.templatesById, [], 'no template is read when the assignment cannot be read');
});

test('S2: a conflicting template query value is refused before the template is fetched even when it is readable', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: { 7: TEMPLATE, 9: { ...TEMPLATE, id: 9 } } });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices', templateId: '9' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_REQUEST_INVALID');
		assert.equal(describeFailure(error).status, 400);
		assert.match(error.message, /the template query parameter "9" is refused/, 'the rejected caller value stays visible');
		assert.doesNotMatch(error.message, /\b7\b/, 'the configured template id never leaves the server');
		return true;
	});

	assert.deepEqual(data.calls.templatesById, [], 'the conflicting template is never fetched');
});

test('S2: a template query value that matches the assignment is allowed', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: { 7: TEMPLATE } });

	const template = await loadTemplate(data, { collection: 'invoices', templateId: ' 7 ' });

	assert.equal(template.id, 7);
	assert.deepEqual(data.calls.templatesById, ['7']);
});

test('S2: an assigned template that was deleted or is unreadable fails closed', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: {} });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
		assert.match(error.message, /The PDF Studio template assigned to collection "invoices" was not found or is not readable/);
		assert.doesNotMatch(error.message, /\b7\b/, 'the configured template id never leaves the server');
		return true;
	});
});

test('S2: an assigned template ignores any legacy collection value', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: { 7: { ...TEMPLATE, collection: 'quotes' } } });

	const template = await loadTemplate(data, { collection: 'invoices' });

	assert.equal(template.id, 7);
	assert.equal('collection' in template, false, 'the resolved template is not bound to a collection');
	assert.deepEqual(data.calls.templatesById, ['7']);
});

test('S14: the four template-resolution diagnostics follow the requester locale', async () => {
	// S11 states that every requester-facing diagnostic is rendered in the requester's
	// locale; these are the ones the collection assignment added and kept.
	const cases = [
		{
			label: 'unassigned',
			code: 'PDF_STUDIO_INVALID_CONFIGURATION',
			data: () => fakeDataPort({ collectionTemplate: { state: 'unassigned' }, templatesForCollection: [TEMPLATE] }),
			input: { collection: 'invoices' },
			english: /Collection "invoices" has no PDF Studio template assigned\. An administrator must choose a template in the collection configuration \(PDF Template\)/,
			spanish: /La colección "invoices" no tiene ninguna plantilla de PDF Studio asignada\. Un administrador debe elegir una plantilla en la configuración de la colección \(Plantilla PDF\)/,
		},
		{
			label: 'unreadable assignment',
			code: 'PDF_STUDIO_INVALID_CONFIGURATION',
			data: () => fakeDataPort({ collectionTemplate: { state: 'unreadable' } }),
			input: { collection: 'invoices' },
			english: /The PDF Studio template assignment of collection "invoices" could not be read/,
			spanish: /No se pudo leer la asignación de plantilla de PDF Studio de la colección "invoices"/,
			forbidden: /permissions|permisos/i,
		},
		{
			label: 'stale assignment',
			code: 'PDF_STUDIO_INVALID_CONFIGURATION',
			data: () => fakeDataPort({ ...assigned(7), templatesById: {} }),
			input: { collection: 'invoices' },
			english: /The PDF Studio template assigned to collection "invoices" was not found or is not readable/,
			spanish: /La plantilla de PDF Studio asignada a la colección "invoices" no se encontró o no es legible/,
			forbidden: /\b7\b/,
		},
		{
			label: 'refused override',
			code: 'PDF_STUDIO_REQUEST_INVALID',
			data: () => fakeDataPort({ ...assigned(7), templatesById: { 7: TEMPLATE, 9: { ...TEMPLATE, id: 9 } } }),
			input: { collection: 'invoices', templateId: '9' },
			english: /the template query parameter "9" is refused/,
			spanish: /se rechaza el parámetro template "9"/,
			forbidden: /\b7\b/,
		},
	];

	for (const { label, code, data, input, english, spanish, forbidden } of cases) {
		const plain = await rejection(() => loadTemplate(data(), input));
		const mexican = await rejection(() => loadTemplate(data(), { ...input, locale: 'es-MX' }));
		const unknown = await rejection(() => loadTemplate(data(), { ...input, locale: 'de-DE' }));

		assert.equal(plain.code, code, label);
		assert.match(plain.message, english, label);
		assert.equal(mexican.code, plain.code, `${label}: the diagnostic code never changes`);
		assert.match(mexican.message, spanish, label);
		assert.doesNotMatch(mexican.message, english, `${label}: the Spanish message is not the English one`);
		assert.equal(unknown.message, plain.message, `${label}: an unsupported locale falls back to en-US`);

		if (forbidden !== undefined) {
			assert.doesNotMatch(plain.message, forbidden, `${label}: the English diagnostic hides it`);
			assert.doesNotMatch(mexican.message, forbidden, `${label}: the Spanish diagnostic hides it`);
		}
	}
});

test('S2: an unusable template is refused before any record is read', async () => {
	const empty = fakeDataPort({ ...assigned(7), templatesById: { 7: { ...TEMPLATE, html: '   ' } } });

	await assert.rejects(() => loadTemplate(empty, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /html/);
		return true;
	});

	const broken = fakeDataPort({ ...assigned(7), templatesById: { 7: { ...TEMPLATE, html: '{{#if $notes}}sin cierre' } } });

	await assert.rejects(() => loadTemplate(broken, { collection: 'invoices' }), (error) => {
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
		...assigned(7),
		templatesById: {
			7: { ...TEMPLATE, header_html: '<p>{{ $title }}</p>', footer_html: '   ' },
		},
	});

	const template = await loadTemplate(data, { collection: 'invoices' });

	assert.equal(template.headerHtml, '<p>{{ $title }}</p>');
	assert.equal(template.footerHtml, null, 'a blank footer means no footer');
});

test('S10: a header that needs @item outside a loop is refused with the existing diagnostic', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: { 7: { ...TEMPLATE, header_html: '<p>{{ @item.name }}</p>' } } });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /header_html/);
		assert.match(error.message, /@item outside a loop/, 'the renderer diagnostic is reused, naming the field');
		return true;
	});
});

test('S10: a footer with a structural mistake is refused with the existing diagnostic', async () => {
	const data = fakeDataPort({ ...assigned(7), templatesById: { 7: { ...TEMPLATE, footer_html: '{{#each $lines}}<p>{{ @item.n }}</p>' } } });

	await assert.rejects(() => loadTemplate(data, { collection: 'invoices' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
		assert.match(error.message, /footer_html/);
		return true;
	});
});
