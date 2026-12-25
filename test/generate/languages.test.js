import test from 'node:test';
import assert from 'node:assert/strict';

import { createDataPort } from '../../src/generate/directus.ts';
import { templateLanguages } from '../../src/generate/record.ts';

const translations = { special: ['translations'] };
const overview = {
	collections: {
		products: { primary: 'id', fields: { sku: {}, translations } },
		products_tr: { primary: 'id', fields: { idioma: {}, name: {} } },
		lines: { primary: 'id', fields: { order: {}, product: {} } },
		orders: { primary: 'id', fields: { lines: {} } },
		idiomas: { primary: 'tag', fields: { tag: {}, name: {} } },
	},
	relations: [
		{ collection: 'products_tr', field: 'products_id', related_collection: 'products', meta: { one_field: 'translations', junction_field: 'idioma' } },
		{ collection: 'products_tr', field: 'idioma', related_collection: 'idiomas', meta: { one_field: null, junction_field: 'products_id' } },
		{ collection: 'lines', field: 'order', related_collection: 'orders', meta: { one_field: 'lines' } },
		{ collection: 'lines', field: 'product', related_collection: 'products', meta: null },
	],
};

const ROWS = [{ tag: 'es-MX', name: 'Español' }, { tag: 'en-US', name: 'English' }, { tag: 'de' }, { tag: 'bad code!', name: 'No' }];

/** A real adapter over fake host services; `refused` makes the languages collection unreadable. */
function port(html, { collection = 'products', refused = false, template = {} } = {}) {
	const reads = [];
	const source = { id: 7, html, css: '', theme: 3, ...template };

	class ItemsService {
		constructor(name, options) {
			this.name = name;
			this.options = options;
		}

		async readOne() {
			return source;
		}

		async readByQuery(query) {
			reads.push({ collection: this.name, accountability: this.options.accountability, query });
			if (refused) throw Object.assign(new Error('no'), { code: 'FORBIDDEN' });

			return ROWS;
		}
	}

	class CollectionsService {
		async readOne() {
			return { meta: { pdf_studio_template_ref: { key: 7, collection: 'pdf_templates' } } };
		}
	}

	const data = createDataPort({
		services: { ItemsService, CollectionsService },
		database: {},
		accountability: { user: 'u' },
		getSchema: async () => overview,
	});

	return { run: (templateId) => templateLanguages({ collection, templateId }, data), reads };
}

const ALL = [{ code: 'de', name: null }, { code: 'en-US', name: 'English' }, { code: 'es-MX', name: 'Español' }];

test('S17: a translated field offers the readable languages, by name, read for the requester', async () => {
	const { run, reads } = port('<p>{{ $translations.name }}</p>');

	assert.deepEqual(await run(), ALL);
	assert.deepEqual(reads, [{ collection: 'idiomas', accountability: { user: 'u' }, query: { fields: ['*'], limit: -1 } }]);
});

test('S17: a translated field through a loop, a condition, a total, the header or the watermark counts', async () => {
	const cases = [
		['{{#each $lines}}{{ @item.product.translations.name }}{{/each}}', {}],
		['{{#if $translations.name}}x{{/if}}', {}],
		['{{ count($lines where(product.translations.name == "a")) }}', {}],
		['<p>x</p>', { header_html: '{{ $translations.name }}' }],
		['<p>x</p>', { pdf_watermark: '{{ $translations.name }}' }],
	];

	for (const [html, template] of cases) {
		const collection = html.includes('$lines') ? 'orders' : 'products';

		assert.deepEqual(await port(html, { collection, template }).run(), ALL, `${html} ${JSON.stringify(template)}`);
	}
});

test('S17: a template that reads no translated field offers nothing and reads no language', async () => {
	for (const html of [
		'<p>{{ $sku }}</p>',
		'{{#each $translations}}{{ @item.name }} {{ @item.idioma.name }}{{/each}}',
		'{{#each $translations where(name == "a") sort(name)}}{{ @item.name }}{{/each}}',
		'{{ count($translations) }} {{ $translations.0.name }}',
	]) {
		const { run, reads } = port(html);

		assert.deepEqual(await run(), [], html);
		assert.deepEqual(reads, [], html);
	}
});

test('S17: unreadable languages answer an empty list; the template is resolved as for generation', async () => {
	assert.deepEqual(await port('{{ $translations.name }}', { refused: true }).run(), []);
	await assert.rejects(port('{{ $translations.name }}').run('9'), { code: 'PDF_STUDIO_REQUEST_INVALID' });
});
