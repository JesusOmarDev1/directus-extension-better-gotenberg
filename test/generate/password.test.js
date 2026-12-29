import test from 'node:test';
import assert from 'node:assert/strict';

import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { createDataPort } from '../../src/generate/directus.ts';
import { describeFailure } from '../../src/endpoint/handler.ts';
import { emptyFonts, fakeDataPort, fakeHttp, partText, pdfBytes, settings } from './support.js';

const TEMPLATE = { id: 7, html: '<p>{{ $number }}</p>', css: '', theme: 3, pdf_password_field: 'pin' };
const THEME = { 3: { id: 3, name: 'Test', css: '' } };
const RECORDS = [{ id: 'r1', number: 'A-1', pin: 'first-s3cret' }, { id: 'r2', number: 'A-2', pin: 'second-s3cret' }];

function setup({ template = {}, records = RECORDS, respond, row } = {}) {
	const data = fakeDataPort({
		themesById: THEME,
		templatesForCollection: [{ ...TEMPLATE, ...template }],
		records,
		...(row && { settings: settings(row) }),
	});
	const transport = fakeHttp(respond);

	return { dependencies: { data, http: transport.http, fonts: emptyFonts() }, calls: transport.calls, data };
}

const stages = (call) => JSON.parse(partText(call.parts.find((part) => part.name === 'stages')));
const run = (dependencies, ids, output) => generate({ collection: 'invoices', ids, output }, dependencies);
const failure = async (promise) => {
	try {
		await promise;
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
};

test('S4: encryption is the last stage, with the record field value as password', async () => {
	const { dependencies, calls } = setup({ template: { pdf_watermark: 'COPY' }, row: { color_mode: 'gray', optimize: true } });
	const result = await run(dependencies, ['r1']);
	const list = stages(calls[0]);

	assert.deepEqual(list.map((stage) => stage.op), ['convert-colors', 'optimize', 'set-metadata', 'stamp-text', 'encrypt']);
	assert.deepEqual(list.at(-1), { op: 'encrypt', userPassword: 'first-s3cret' });
	assert.equal(result.protected, true);
	// Nowhere else in the request.
	for (const part of calls[0].parts.filter((part) => part.name !== 'stages')) assert.doesNotMatch(partText(part), /s3cret/);
});

test('S4: every ZIP entry has its own password, and a number is a password too', async () => {
	const { dependencies, calls } = setup({ records: [RECORDS[0], { id: 'r2', number: 'A-2', pin: 4821 }] });
	const result = await run(dependencies, ['r1', 'r2']);

	assert.equal(result.contentType, 'application/zip');
	assert.deepEqual(calls.map((call) => stages(call).at(-1).userPassword).sort(), ['4821', 'first-s3cret']);
});

test('S4: the password field never names a file or a title', async () => {
	for (const field of ['title', 'description']) {
		const { dependencies, calls } = setup({
			template: { html: '<p>x</p>', pdf_password_field: field },
			records: [{ id: 'r1', [field]: 'n4med-s3cret' }],
		});
		const result = await run(dependencies, ['r1']);

		assert.equal(result.filename, 'acme-r1.pdf', field);
		assert.equal(stages(calls[0])[0].title, 'acme-r1', field);
	}
});

test('S4: merging a protected template is refused before any record is read; one record still downloads', async () => {
	const many = setup();
	const error = await failure(run(many.dependencies, ['r1', 'r2'], 'merged'));

	assert.equal(error.code, 'PDF_STUDIO_REQUEST_INVALID');
	assert.match(error.message, /one file cannot have several passwords/);
	assert.match(error.messageFor('es-MX'), /un solo archivo no puede tener varias contraseñas/);
	assert.equal(many.calls.length, 0);
	assert.equal(many.data.calls.records.length, 0);

	const one = setup();
	await run(one.dependencies, ['r1'], 'merged');

	assert.equal(stages(one.calls[0]).at(-1).op, 'encrypt');
});

test('S4: an empty or unusable password fails closed for the whole run', async () => {
	for (const pin of ['', '   ', null, true, {}, ['x']]) {
		const { dependencies, calls } = setup({ records: [RECORDS[0], { id: 'r2', number: 'A-2', pin }] });
		const error = await failure(run(dependencies, ['r1', 'r2']));

		assert.equal(error.code, 'PDF_STUDIO_PASSWORD_EMPTY', JSON.stringify(pin));
		assert.equal(describeFailure(error).status, 422);
		assert.match(error.message, /record r2.*"pin"/);
		assert.match(error.messageFor('es-MX'), /registro r2.*"pin"/);
		assert.equal(calls.length, 0);
	}
});

test('S4: a field the requester cannot read, or that Directus conceals, answers 403', async () => {
	for (const record of [{ id: 'r1', number: 'A-1' }, { id: 'r1', number: 'A-1', pin: '**********' }]) {
		for (const output of [null, 'preview']) {
			const { dependencies, calls } = setup({ records: [record] });
			const error = await failure(run(dependencies, ['r1'], output));

			assert.equal(error.code, 'PDF_STUDIO_RECORD_UNREADABLE');
			assert.equal(describeFailure(error).status, 403);
			assert.deepEqual(error.records, ['r1']);
			assert.match(error.message, /"pin"/);
			assert.match(error.messageFor('es-MX'), /"pin"/);
			assert.equal(calls.length, 0);
		}
	}
});

test('S4: a preview is not encrypted but is marked protected', async () => {
	const { dependencies, calls } = setup();
	const result = await run(dependencies, ['r1'], 'preview');

	assert.deepEqual(stages(calls[0]).map((stage) => stage.op), ['set-metadata']);
	assert.equal(result.protected, true);

	const open = setup({ template: { pdf_password_field: null } });

	assert.equal((await run(open.dependencies, ['r1'], 'preview')).protected, undefined);

	const html = await previewHtml({ collection: 'invoices', id: 'r1' }, setup().data);

	assert.doesNotMatch(html, /s3cret/);
});

test('S4: an engine answer that repeats the password never reaches the error', async () => {
	for (const respond of [
		() => ({ status: 400, ok: false, bytes: pdfBytes(), message: 'invalid userPassword "first-s3cret"' }),
		() => new Error('socket closed near first-s3cret'),
	]) {
		const { dependencies } = setup({ respond });
		const error = await failure(run(dependencies, ['r1']));

		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.doesNotMatch(`${error.name} ${error.message} ${error.messageFor('es-MX')}`, /s3cret/);
	}
});

test('S4: without a password field nothing is encrypted and the engine text is still quoted', async () => {
	const { dependencies } = setup({
		template: { pdf_password_field: '  ' },
		respond: () => ({ status: 400, ok: false, bytes: pdfBytes(), message: 'bad form' }),
	});

	await assert.rejects(run(dependencies, ['r1']), { message: /bad form/ });
});

test('S4: the password and watermark settings are read in system scope, so no role needs those field permissions', async () => {
	const visible = { id: 7, html: '<p>x</p>', css: '', theme: 3 };
	const stored = { ...visible, pdf_password_field: null, pdf_watermark: null };
	const system = [];
	class ItemsService {
		constructor(collection, options) { this.collection = collection; this.accountability = options.accountability; }
		async readByQuery() { return [settings()]; }
		async readOne(key, query) {
			if (this.collection === 'pdf_themes') return { id: 3, css: '' };
			// The role's field permissions omit both settings.
			if (this.accountability !== null) return visible;

			system.push([this.collection, key, query]);

			return { pdf_password_field: stored.pdf_password_field, pdf_watermark: stored.pdf_watermark };
		}
		async readMany(keys) { return keys.map((id) => ({ id, ...(id === 'readable' && { pin: 'first-s3cret' }) })); }
	}
	class CollectionsService {
		async readOne() { return { meta: { pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } } }; }
	}
	const data = createDataPort({ services: { ItemsService, CollectionsService }, database: {}, accountability: { user: 'u' }, getSchema: async () => ({ collections: {} }) });
	const transport = fakeHttp();
	const dependencies = { data, http: transport.http, fonts: emptyFonts() };

	// An unprotected template needs no extra permission.
	assert.equal((await run(dependencies, ['r1'])).protected, undefined);
	assert.deepEqual(system, [['pdf_templates', 7, { fields: ['pdf_password_field', 'pdf_watermark', 'pdf_password'] }]]);

	stored.pdf_password_field = 'pin';
	stored.pdf_watermark = 'COPY';
	await run(dependencies, ['readable']);

	assert.deepEqual(stages(transport.calls.at(-1)).map((stage) => stage.op), ['set-metadata', 'stamp-text', 'encrypt']);

	// The value itself stays under the requester's permissions.
	const sent = transport.calls.length;

	for (const [ids, output] of [[['r1'], 'preview'], [['r1'], null], [['readable', 'r2'], null]]) {
		const error = await failure(run(dependencies, ids, output));

		assert.equal(describeFailure(error).status, 403);
	}

	assert.equal(transport.calls.length, sent);
});

test('S4: the HTML preview requires reading the password field, before translations and images', async () => {
	const cases = [
		{ id: 'r1', number: 'A-1' },
		{ id: 'r1', number: 'A-1', pin: '**********' },
		{ id: 'r1', number: 'A-1', pin: '  ' },
	];

	for (const record of cases) {
		const { dependencies } = setup({ records: [record] });
		const later = [];
		dependencies.data.readTranslations = async () => { later.push('translations'); return []; };
		const expected = await failure(run(setup({ records: [record] }).dependencies, ['r1']));
		const error = await failure(previewHtml({ collection: 'invoices', id: 'r1' }, dependencies.data));

		assert.deepEqual([error.code, error.message], [expected.code, expected.message]);
		assert.match(error.message, /pin/);
		assert.deepEqual(later, [], 'nothing else is read');
	}
});

test('S4: a readable password previews without printing it, and a template without one is unchanged', async () => {
	for (const template of [{}, { pdf_password_field: null }]) {
		const { dependencies, calls } = setup({ template });
		const html = await previewHtml({ collection: 'invoices', id: 'r1' }, dependencies.data);

		assert.match(html, /<p>A-1<\/p>/);
		assert.doesNotMatch(html, /s3cret/);
		assert.equal(calls.length, 0);
	}

	const open = setup({ template: { pdf_password_field: null }, records: [{ id: 'r1', number: 'A-1' }] });

	assert.match(await previewHtml({ collection: 'invoices', id: 'r1' }, open.dependencies.data), /<p>A-1<\/p>/);
});
