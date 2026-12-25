import test from 'node:test';
import assert from 'node:assert/strict';

import { createDataPort } from '../../src/generate/directus.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { runLanguage } from '../../src/generate/translations.ts';
import { emptyFonts, fakeDataPort, fakeHttp, partText } from './support.js';

// The junction field and the language key are deliberately not `languages_code` / `code`.
const translations = { special: ['translations'] };
const overview = {
	collections: {
		products: { primary: 'id', fields: { sku: {}, translations, variant: {} } },
		products_tr: { primary: 'id', fields: { idioma: {}, name: {}, price: {}, status: {}, note: {}, length: {} } },
		orders: { primary: 'id', fields: { lines: {} } },
		lines: { primary: 'id', fields: { order: {}, product: {} } },
		idiomas: { primary: 'tag', fields: { tag: {} } },
	},
	relations: [
		{ collection: 'quotes', field: 'variant', related_collection: 'products', meta: null },
		{ collection: 'products_tr', field: 'products_id', related_collection: 'products', meta: { one_field: 'translations', junction_field: 'idioma' } },
		{ collection: 'products_tr', field: 'idioma', related_collection: 'idiomas', meta: { one_field: null, junction_field: 'products_id' } },
		{ collection: 'lines', field: 'order', related_collection: 'orders', meta: { one_field: 'lines' } },
		{ collection: 'lines', field: 'product', related_collection: 'products', meta: null },
	],
};

const row = (idioma, name, extra = {}) => ({ idioma, name, price: '1.5', note: null, ...extra });
const chair = () => ({ id: 1, sku: 'A1', translations: [row('es-MX', 'Silla'), row('en-US', 'Chair')] });

/** A real adapter over fake host services, so the schema derivation is what runs. */
function port(record, { template = {}, html } = {}) {
	const queries = [];
	const source = { id: 7, html, css: '', theme: 3, ...template };

	class ItemsService {
		constructor(collection) {
			this.collection = collection;
		}

		async readOne() {
			return this.collection === 'pdf_themes' ? { id: 3, name: 'T', css: '' } : source;
		}

		async readByQuery() {
			return [{ gotenberg_url: 'http://g:3000' }];
		}

		async readMany(keys, query) {
			queries.push(query);

			return [structuredClone(record)];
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

	return { data, queries };
}

async function preview(html, { record = chair(), lang, template, collection = 'products' } = {}) {
	const { data } = port(record, { html, template });

	return previewHtml({ collection, id: '1', language: lang }, data);
}

const body = async (html, options) => /<p>([\s\S]*?)<\/p>/.exec(await preview(`<p>${html}</p>`, options))[1];

test('S15/S16: a translated field prints the row of the active language', async () => {
	assert.equal(await body('{{ $translations.name }}', { lang: 'es-MX' }), 'Silla');
	assert.equal(await body('{{ $translations.name }}', {}), 'Chair', 'else en-US');
	assert.equal(await body('{{ $translations.name }}', { template: { pdf_language: 'es-MX' } }), 'Silla');
	assert.equal(await body('{{ $translations.name }}', { lang: 'en-US', template: { pdf_language: 'es-MX' } }), 'Chair');
	assert.equal(await body('{{ $translations.idioma }}', { lang: 'es-MX' }), 'es-MX');
	assert.equal(await body('[{{ $translations.note }}]', {}), '[]', 'a null field prints nothing');
});

test('S16: exact code, then base language, then the template language, then an error', async () => {
	const rows = (...codes) => ({ id: 1, translations: codes.map((code) => row(code, code)) });
	const pick = (lang, codes, pdf_language) =>
		body('{{ $translations.name }}', { record: rows(...codes), lang, template: { pdf_language } });

	assert.equal(await pick('ES-mx', ['es-AR', 'es-MX']), 'es-MX');
	assert.equal(await pick('es_MX', ['es-MX']), 'es-MX');
	assert.equal(await pick('es-MX', ['es']), 'es');
	assert.equal(await pick('es', ['es-MX', 'es-AR']), 'es-AR', 'the first code in order');
	assert.equal(await pick('es-CO', ['es-MX', 'es']), 'es', 'the bare base wins');
	assert.equal(await pick('fr', ['es-MX', 'en-US'], 'es-MX'), 'es-MX');
	assert.equal(await pick('spanish', ['spanish', 'english']), 'spanish');

	for (const [lang, codes] of [['fr', ['es-MX', 'en-US']], [undefined, ['es-MX']], ['es', []]]) {
		await assert.rejects(pick(lang, codes), {
			code: 'PDF_STUDIO_FIELD_UNAVAILABLE',
			message: new RegExp(`no translation of "translations" for the language ${lang ?? 'en-US'}`),
		});
	}
});

test('S15: helpers, conditions, calculations, totals, loops and relations read the active row', async () => {
	const options = { lang: 'es-MX' };

	assert.equal(await body('{{number $translations.price 2}}', options), '1,50'.replace(',', '.'));
	assert.equal(await body('{{#if $translations.name == "Silla"}}si{{/if}}', options), 'si');
	assert.equal(await body('{{ ($translations.price * 2) }}', options), '3');

	const order = { id: 1, lines: [{ product: chair() }, { product: { translations: [row('es-MX', 'Banco', { price: '3' })] } }] };
	const on = { ...options, record: order, collection: 'orders' };

	assert.equal(await body('{{#each $lines}}{{ @item.product.translations.name }};{{/each}}', on), 'Silla;Banco;');
	assert.equal(await body('{{sum($lines, product.translations.price)}}', on), '4.5');
	assert.equal(
		await body('{{#each $lines where(product.translations.name != "x") sort(product.translations.name)}}{{ @item.product.translations.name }};{{/each}}', on),
		'Banco;Silla;',
	);
	assert.equal(await body('{{ $lines.0.product.translations.name }}', on), 'Silla');
});

test('S15: the forms over every language render as before', async () => {
	const html = '{{#each $translations}}{{ @item.name }};{{/each}}{{#if $translations}}y{{/if}} {{count $translations}} {{ $translations.0.name }} {{ $translations.length }}';

	for (const lang of [undefined, 'fr']) assert.equal(await body(html, { lang }), 'Silla;Chair;y 2 Silla 2');
});

test('S16: the requested language sets the document, the formats and the PDF', async () => {
	const html = async (lang, pdf_language) =>
		preview('<p>{{number $sku 1}}</p>', { record: { id: 1, sku: '1234.5' }, lang, template: { pdf_language } });

	assert.match(await html('de-de', 'es-MX'), /<html lang="de-DE">[\s\S]*<p>1\.234,5<\/p>/);
	assert.match(await html(undefined, 'de-DE'), /<html lang="de-DE">/);
	assert.doesNotMatch(await html(undefined, null), /<html lang=/);
	// A code that is no language tag only chooses the translation.
	assert.match(await html('spanish', 'de-DE'), /<html lang="de-DE">/);
	// Labels look for the code as asked, then the template's language.
	assert.deepEqual(runLanguage('spanish', 'de-DE').labels, ['spanish', 'de-DE']);
	assert.deepEqual(runLanguage('es_mx', 'de-DE').labels, ['es_mx', 'es-MX', 'de-DE']);
	assert.deepEqual(runLanguage(null, 'de-DE').labels, ['de-DE']);
	assert.deepEqual(runLanguage(null, null).labels, ['en-US']);

	const { data } = port(chair(), { html: '<p>{{ $translations.name }}</p>' });
	const engine = fakeHttp();

	await generate({ collection: 'products', ids: ['1'], language: 'es-MX' }, { data, http: engine.http, fonts: emptyFonts() });

	const index = partText(engine.calls[0].parts.find((part) => part.filename === 'index.html'));

	assert.match(index, /<html lang="es-MX">[\s\S]*<p>Silla<\/p>/);
});

test('S15: the query reads every translation row, through relations too', async () => {
	const order = { id: 1, lines: [{ product: chair() }] };
	const { data, queries } = port(order, { html: '{{#each $lines}}{{ @item.product.translations.name }}{{ @item.product.translations.idioma.tag }}{{/each}}' });

	await previewHtml({ collection: 'orders', id: '1' }, data).catch(() => {});

	assert.ok(queries[0].fields.includes('lines.product.translations.*'));
	assert.ok(queries[0].fields.includes('lines.product.translations.idioma.tag'));
	assert.equal(queries[0].deep.lines.product.translations._limit, -1);
});

test('S16/S17: the schema names the languages collection and field of a translations field', async () => {
	const { data } = port(chair(), { html: '' });

	assert.deepEqual(await data.readTranslations('orders', [['lines', 'product', 'translations', 'name']]), [
		{ path: ['lines', 'product', 'translations'], field: 'idioma', collection: 'idiomas', key: 'tag' },
	]);
	assert.deepEqual(await data.readTranslations('products', [['translations'], ['translations', 'length'], ['translations', '0', 'name']]), []);
});

test('S15: a many-to-one relation and the money helper read the active row', async () => {
	const record = { id: 1, variant: chair() };

	assert.equal(await body('{{ $variant.translations.name }}', { record, lang: 'es-MX', collection: 'quotes' }), 'Silla');
	assert.equal(await body('{{money $translations.price "MXN"}}', { lang: 'es-MX' }), '$1.50');
});
