import test from 'node:test';
import assert from 'node:assert/strict';

import { createDataPort } from '../../src/generate/directus.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { emptyFonts, fakeDataPort, fakeHttp, partText } from './support.js';

const overview = {
	collections: {
		orders: { primary: 'id', fields: { status: {}, meta: {}, lines: {}, customer: {}, tags: {} } },
		lines: { primary: 'id', fields: { status: {}, order: {} } },
		customers: { primary: 'id', fields: { kind: {} } },
		orders_tags: { primary: 'id', fields: { tags_id: {} } },
		tags: { primary: 'id', fields: { color: {} } },
	},
	relations: [
		{ collection: 'lines', field: 'order', related_collection: 'orders', meta: { one_field: 'lines' } },
		{ collection: 'orders', field: 'customer', related_collection: 'customers', meta: null },
		{ collection: 'orders_tags', field: 'orders_id', related_collection: 'orders', meta: { one_field: 'tags' } },
		{ collection: 'orders_tags', field: 'tags_id', related_collection: 'tags', meta: null },
	],
};

const dropdown = (choices, extra = {}) => ({ meta: { interface: 'select-dropdown', options: { choices }, ...extra } });

function adapter({ fields = {}, translations = [], accountability = { user: 'u' }, translationError = null } = {}) {
	const reads = { fields: [], translations: [], warnings: [] };
	const port = createDataPort({
		accountability,
		database: {},
		getSchema: async () => overview,
		logger: { warn: (message) => reads.warnings.push(message) },
		services: {
			FieldsService: class {
				constructor(options) {
					this.options = options;
				}

				async readOne(collection, field) {
					reads.fields.push([`${collection}.${field}`, this.options.accountability]);

					const found = fields[`${collection}.${field}`];

					if (!found) throw Object.assign(new Error('no access'), { code: 'FORBIDDEN' });

					return found;
				}
			},
			ItemsService: class {
				constructor(collection, options) {
					assert.equal(collection, 'directus_translations');
					this.options = options;
				}

				async readByQuery(query) {
					reads.translations.push([query, this.options.accountability]);

					if (translationError) throw translationError;

					return translations;
				}
			},
		},
	});

	return { port, reads };
}

test('S14: each field is read once with the requester, through relations and junctions', async () => {
	const user = { user: 'u' };
	const { port, reads } = adapter({
		accountability: user,
		fields: {
			'orders.status': dropdown([{ text: 'Paid', value: 'paid', color: '#00ff00' }]),
			'lines.status': dropdown([{ text: 'One', value: 1 }]),
			'customers.kind': dropdown([{ text: 'Company', value: 'b2b' }]),
			'tags.color': dropdown([{ text: 'Red', value: 'r' }]),
		},
	});
	const choices = await port.readChoices(
		'orders',
		[['status'], ['status'], ['lines', 'status'], ['lines', '0', 'status'], ['customer', 'kind'], ['tags', 'tags_id', 'color']],
		'en-US',
	);

	assert.deepEqual(reads.fields.map(([name]) => name).sort(), ['customers.kind', 'lines.status', 'orders.status', 'tags.color']);
	assert.ok(reads.fields.every(([, accountability]) => accountability === user));
	assert.deepEqual(choices.get('status').get('paid'), { text: 'Paid', background: '#00ff00', foreground: null });
	assert.equal(choices.get('lines.status').get('1').text, 'One');
	assert.equal(choices.get('lines.0.status').get('1').text, 'One');
	assert.equal(choices.get('customer.kind').get('b2b').text, 'Company');
	assert.equal(choices.get('tags.tags_id.color').get('r').text, 'Red');
	assert.equal(reads.translations.length, 0);
});

test('S13: labels display colors win over the interface color; nested choices count', async () => {
	const { port } = adapter({
		fields: {
			'orders.status': dropdown(
				[{ text: 'Paid', value: 'paid', color: '#111111' }, { text: 'Group', value: 'g', children: [{ text: 'Leaf', value: 'leaf' }] }],
				{ display: 'labels', display_options: { choices: [{ value: 'paid', foreground: '#222222', background: '#333333' }, { value: 'x', text: 'Only display' }] } },
			),
		},
	});
	const choices = (await port.readChoices('orders', [['status']], ['en-US'])).get('status');

	assert.deepEqual(choices.get('paid'), { text: 'Paid', background: '#333333', foreground: '#222222' });
	assert.equal(choices.get('leaf').text, 'Leaf');
	assert.equal(choices.get('x').text, 'Only display');
});

test('S13: $t: texts resolve in the document language, then en-US, then the raw value', async () => {
	const user = { user: 'u' };
	const { port, reads } = adapter({
		accountability: user,
		fields: { 'orders.status': dropdown([{ text: '$t:paid', value: 'paid' }, { text: '$t:due', value: 'due' }, { text: '$t:gone', value: 'gone' }]) },
		translations: [
			{ key: 'paid', language: 'en-US', value: 'Paid' },
			{ key: 'paid', language: 'es-MX', value: 'Pagado' },
			{ key: 'due', language: 'en-US', value: 'Due' },
		],
	});
	const choices = (await port.readChoices('orders', [['status']], ['es-MX'])).get('status');

	assert.deepEqual([...choices.values()].map((choice) => choice.text), ['Pagado', 'Due', null]);
	assert.equal(reads.translations[0][1], user);

	const asked = (await port.readChoices('orders', [['status']], ['spanish', 'es-MX'])).get('status');

	assert.deepEqual([...asked.values()].map((choice) => choice.text), ['Pagado', 'Due', null], 'each language in order');
});

test('S14: unreadable metadata or translations fall back to the raw value and are logged', async () => {
	const hidden = adapter();

	assert.equal((await hidden.port.readChoices('orders', [['status']], ['en-US'])).size, 0);
	assert.match(hidden.reads.warnings[0], /orders\.status.*no access/);

	const untranslated = adapter({
		fields: { 'orders.status': dropdown([{ text: '$t:paid', value: 'paid' }]) },
		translationError: new Error('translations refused'),
	});

	assert.equal((await untranslated.port.readChoices('orders', [['status']], ['en-US'])).get('status').get('paid').text, null);
	assert.match(untranslated.reads.warnings[0], /translations refused/);
});

test('S14: a path that is not a schema field, and a missing identity, read no metadata', async () => {
	const { port, reads } = adapter();

	await port.readChoices('orders', [['nope'], ['meta', 'status'], ['customer', 'nope']], ['en-US']);
	const anonymous = adapter({ accountability: null });
	await anonymous.port.readChoices('orders', [['status']], ['en-US']);

	assert.deepEqual(reads.fields, []);
	assert.deepEqual(anonymous.reads.fields, []);
});

function setup({ html, css = '', language = '', record = { id: 'r1', status: 'paid' } }) {
	const calls = [];
	const data = fakeDataPort({
		collectionTemplate: { state: 'assigned', templateId: 7 },
		templatesById: { 7: { id: 7, html, theme: 3, css, pdf_language: language } },
		themesById: { 3: { id: 3, name: 'T', css: '' } },
		records: [record, { ...record, id: 'r2' }],
	});

	data.readChoices = async (...args) => {
		calls.push(args);

		return new Map([['status', new Map([['paid', { text: 'Pagado', background: '#2e7d32', foreground: null }]])]]);
	};

	const transport = fakeHttp();

	return {
		calls,
		preview: () => previewHtml({ collection: 'orders', id: 'r1' }, data),
		async run(ids = ['r1', 'r2']) {
			await generate({ collection: 'orders', ids }, { data, http: transport.http, fonts: emptyFonts() });

			const part = (name) => partText(transport.calls[0].parts.find((one) => one.filename === name));

			return { html: part('index.html'), global: part('global.css') };
		},
	};
}

test('S13, S14: preview and PDF print the badge from one metadata read per run', async () => {
	const badge = '<span class="pdf-badge pdf-badge--paid" style="--pdf-badge-bg:#2e7d32;--pdf-badge-fg:#ffffff">Pagado</span>';
	const studio = setup({ html: '<p>{{badge $status}}</p>', language: 'es-MX' });
	const { html, global } = await studio.run();

	assert.ok(html.includes(badge), html);
	assert.deepEqual(studio.calls, [['orders', [['status']], ['es-MX']]]);
	assert.match(global, /\.pdf-badge \{[^}]*print-color-adjust: exact/);

	const preview = await studio.preview();

	assert.ok(preview.includes(badge));
	assert.match(preview, /\.pdf-badge \{/);
});

test('S14: a template without label or badge reads no metadata and keeps global.css', async () => {
	const studio = setup({ html: '<p>{{ $status }}</p>' });
	const { global } = await studio.run();

	await studio.preview();
	assert.deepEqual(studio.calls, []);
	assert.doesNotMatch(global, /pdf-badge/);
});

test('S13: a label alone adds no badge style, and the default language is en-US', async () => {
	const studio = setup({ html: '<p>{{label $status}}</p>' });
	const { html, global } = await studio.run();

	assert.match(html, /<p>Pagado<\/p>/);
	assert.deepEqual(studio.calls[0][2], ['en-US']);
	assert.doesNotMatch(global, /pdf-badge/);
});
