import test from 'node:test';
import assert from 'node:assert/strict';

import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { createDataPort } from '../../src/generate/directus.ts';
import { describeFailure } from '../../src/endpoint/handler.ts';
import { emptyFonts, fakeDataPort, fakeHttp, partText, pdfBytes, settings } from './support.js';

/** S8: the fixed password of a template, stored with the host's reversible `encrypt` special. */

const TEMPLATE = { id: 7, html: '<p>{{ $number }}</p>', css: '', theme: 3, pdf_password: 'fixed-s3cret' };
const THEME = { 3: { id: 3, name: 'Test', css: '' } };
const RECORDS = [{ id: 'r1', number: 'A-1', pin: 'first-s3cret' }, { id: 'r2', number: 'A-2', pin: 'second-s3cret' }];
const MASK = '**********';

function setup({ template = {}, records = RECORDS, respond } = {}) {
	const data = fakeDataPort({ themesById: THEME, templatesForCollection: [{ ...TEMPLATE, ...template }], records });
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

test('S8: one PDF is encrypted last with the fixed password, which appears nowhere else', async () => {
	const { dependencies, calls } = setup({ template: { pdf_watermark: 'COPY' } });
	const result = await run(dependencies, ['r1']);

	assert.deepEqual(stages(calls[0]).at(-1), { op: 'encrypt', userPassword: 'fixed-s3cret' });
	assert.equal(result.protected, true);
	assert.doesNotMatch(`${result.filename} ${stages(calls[0]).find((stage) => stage.op === 'set-metadata').title}`, /s3cret/);

	for (const part of calls[0].parts.filter((part) => part.name !== 'stages')) assert.doesNotMatch(partText(part), /s3cret/);
});

test('S8: every ZIP entry is encrypted with the fixed password', async () => {
	const { dependencies, calls } = setup();
	const result = await run(dependencies, ['r1', 'r2']);

	assert.equal(result.contentType, 'application/zip');
	assert.equal(result.protected, true);
	assert.deepEqual(calls.map((call) => stages(call).at(-1).userPassword), ['fixed-s3cret', 'fixed-s3cret']);
});

test('S8: a merged PDF of several records is encrypted as a whole, not per part', async () => {
	const { dependencies, calls } = setup();
	const result = await run(dependencies, ['r1', 'r2'], 'merged');
	const [first, second, merge] = calls;

	for (const call of [first, second]) assert.deepEqual(stages(call).map((stage) => stage.op), ['set-metadata']);

	assert.match(merge.url, /\/forms\/pdf\/pipe$/);
	assert.deepEqual(stages(merge).map((stage) => stage.op), ['merge', 'set-metadata', 'encrypt']);
	assert.equal(stages(merge).at(-1).userPassword, 'fixed-s3cret');
	assert.equal(result.protected, true);

	const one = setup();
	await run(one.dependencies, ['r1'], 'merged');

	assert.equal(stages(one.calls[0]).at(-1).op, 'encrypt');
});

test('S8: an engine answer to the merge that repeats the password never reaches the error', async () => {
	for (const answer of [
		{ status: 400, ok: false, bytes: pdfBytes(), message: 'invalid userPassword "fixed-s3cret"' },
		new Error('socket closed near fixed-s3cret'),
	]) {
		const { dependencies } = setup({ respond: (call) => (call.url.endsWith('/pipe') ? answer : undefined) });
		const error = await failure(run(dependencies, ['r1', 'r2'], 'merged'));

		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.doesNotMatch(`${error.message} ${error.messageFor('es-MX')}`, /s3cret/);
	}
});

test('S8: the preview is unencrypted and marked protected; the HTML preview never carries the password', async () => {
	const { dependencies, calls } = setup();
	const result = await run(dependencies, ['r1'], 'preview');

	assert.deepEqual(stages(calls[0]).map((stage) => stage.op), ['set-metadata']);
	assert.equal(result.protected, true);
	assert.doesNotMatch(await previewHtml({ collection: 'invoices', id: 'r1' }, setup().data), /s3cret/);
});

test('S8: a record password field wins and keeps its errors; the fixed password is never a fallback', async () => {
	// Even a fixed password that cannot be decrypted is irrelevant then.
	for (const fixed of [{}, { pdf_password: null, pdf_password_unreadable: true }]) {
		const template = { pdf_password_field: 'pin', ...fixed };
		const ok = setup({ template });

		await run(ok.dependencies, ['r1']);
		assert.equal(stages(ok.calls[0]).at(-1).userPassword, 'first-s3cret');

		for (const [pin, code] of [['', 'PDF_STUDIO_PASSWORD_EMPTY'], [undefined, 'PDF_STUDIO_RECORD_UNREADABLE'], [MASK, 'PDF_STUDIO_RECORD_UNREADABLE']]) {
			const { dependencies, calls } = setup({ template, records: [{ id: 'r1', number: 'A-1', ...(pin !== undefined && { pin }) }] });
			const error = await failure(run(dependencies, ['r1']));

			assert.equal(error.code, code, String(pin));
			assert.equal(calls.length, 0);
		}

		const merged = setup({ template });
		const error = await failure(run(merged.dependencies, ['r1', 'r2'], 'merged'));

		assert.match(error.message, /one file cannot have several passwords/);
		assert.equal(merged.calls.length, 0);
	}
});

test('S8: a stored password that cannot be decrypted, or is the mask, refuses every output', async () => {
	for (const template of [{ pdf_password: null, pdf_password_unreadable: true }, { pdf_password: MASK }]) {
		const attempts = [
			(dependencies) => run(dependencies, ['r1']),
			(dependencies) => run(dependencies, ['r1'], 'preview'),
			(dependencies) => run(dependencies, ['r1', 'r2']),
			(dependencies) => run(dependencies, ['r1', 'r2'], 'merged'),
			(dependencies) => previewHtml({ collection: 'invoices', id: 'r1' }, dependencies.data),
		];

		for (const attempt of attempts) {
			const { dependencies, calls, data } = setup({ template });
			const error = await failure(attempt(dependencies));

			assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
			assert.equal(describeFailure(error).status, 500);
			assert.match(error.message, /pdf_templates 7.*cannot be decrypted.*again/);
			assert.match(error.messageFor('es-MX'), /pdf_templates 7.*no se puede descifrar.*de nuevo/);
			assert.doesNotMatch(`${error.message} ${error.messageFor('es-MX')}`, /\*{10}/);
			assert.equal(calls.length, 0);
			assert.equal(data.calls.records.length, 0);
		}
	}
});

test('S8: with neither option the PDF is not protected', async () => {
	for (const pdf_password of [null, '', undefined]) {
		for (const [ids, output] of [[['r1'], null], [['r1', 'r2'], 'merged']]) {
			const { dependencies, calls } = setup({ template: { pdf_password } });
			const result = await run(dependencies, ids, output);

			assert.equal(result.protected, undefined);

			for (const call of calls) assert.ok(!stages(call).some((stage) => stage.op === 'encrypt'));
		}
	}
});

/**
 * The host as Directus 12 answers an `encrypt` field: the mask to any identity, the plain
 * text only without accountability, and `null` there when decryption fails.
 */
function host({ stored, decrypts = true, field = null }) {
	const system = [];

	class ItemsService {
		constructor(collection, options) { this.collection = collection; this.asSystem = options.accountability === null; }
		async readByQuery(query) {
			if (this.collection === 'pdf_settings') return [settings()];
			if (this.collection === 'pdf_themes') return [];
			if (query.filter) {
				system.push(['presence', this.asSystem, query]);

				return stored === null ? [] : [{ id: 7 }];
			}

			return [{ id: 7, name: 'Invoice', pdf_password: stored ? MASK : stored }];
		}
		async readOne(key, query) {
			if (this.collection === 'pdf_themes') return { id: 3, css: '' };

			const row = { id: 7, html: '<p>x</p>', css: '', theme: 3 };

			if (!this.asSystem) return { ...row, pdf_password: stored ? MASK : stored };

			system.push(['settings', this.asSystem, query]);

			return { pdf_password_field: field, pdf_watermark: null, pdf_password: stored && !decrypts ? null : stored };
		}
		async readMany(keys) { return keys.map((id) => ({ id, pin: 'first-s3cret' })); }
	}
	class CollectionsService {
		async readOne() { return { meta: { pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } } }; }
	}
	const data = createDataPort({ services: { ItemsService, CollectionsService }, database: {}, accountability: { user: 'u' }, getSchema: async () => ({ collections: {} }) });

	return { data, system };
}

test('S8: the password is read in system scope; no stored value and an empty one mean no password', async () => {
	const set = host({ stored: 'fixed-s3cret' });
	const template = await set.data.readTemplateById(7);

	assert.equal(template.pdf_password, 'fixed-s3cret');
	assert.equal(template.pdf_password_unreadable, undefined);
	assert.deepEqual(set.system.map(([kind]) => kind), ['settings']);

	for (const stored of [null, '']) {
		const open = await host({ stored }).data.readTemplateById(7);

		assert.ok(!open.pdf_password, JSON.stringify(stored));
		assert.equal(open.pdf_password_unreadable, undefined, JSON.stringify(stored));
	}
});

test('S8: null for a stored password is a failed decryption and generates nothing', async () => {
	const broken = host({ stored: 'fixed-s3cret', decrypts: false });
	const template = await broken.data.readTemplateById(7);

	assert.equal(template.pdf_password_unreadable, true);
	assert.ok(!template.pdf_password);
	assert.deepEqual(broken.system.at(-1), ['presence', true, {
		filter: { _and: [{ id: { _eq: 7 } }, { pdf_password: { _nnull: true } }] }, fields: ['id'], limit: 1,
	}]);

	const transport = fakeHttp();
	const error = await failure(run({ data: broken.data, http: transport.http, fonts: emptyFonts() }, ['r1']));

	assert.equal(error.code, 'PDF_STUDIO_TEMPLATE_INVALID');
	assert.equal(transport.calls.length, 0);
});

test('S8: with a record field the fixed password is not looked at', async () => {
	const broken = host({ stored: 'fixed-s3cret', decrypts: false, field: 'pin' });

	assert.equal((await broken.data.readTemplateById(7)).pdf_password_unreadable, undefined);
	assert.deepEqual(broken.system.map(([kind]) => kind), ['settings']);
});

test('S8: the template listing, which MCP answers, carries no password', async () => {
	const listing = await host({ stored: 'fixed-s3cret' }).data.listTemplates();

	assert.equal(listing.templates.length, 1);
	assert.doesNotMatch(JSON.stringify(listing), /pdf_password|s3cret|\*{10}/);
});
