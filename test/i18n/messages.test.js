import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_LOCALE, enUS, esMX, resolveLocale, SUPPORTED_LOCALES, t } from '../../src/shared/i18n/index.ts';

/**
 * S11: the bundle-owned message catalog.
 *
 * The catalog is the reason an API-side diagnostic can follow the requester's locale:
 * the Directus app shares vue-i18n with app extensions, but the API process has no
 * extension-owned translation loading, so these messages travel with the bundle.
 */

test('S11: the bundle ships exactly es-MX and en-US, with en-US as the fallback', () => {
	assert.deepEqual(SUPPORTED_LOCALES, ['en-US', 'es-MX']);
	assert.equal(DEFAULT_LOCALE, 'en-US');
	assert.deepEqual(Object.keys(enUS).sort(), Object.keys(esMX).sort(), 'both locales carry every key');
});

test('S11: resolveLocale accepts a supported locale in any case and falls back for anything else', () => {
	assert.equal(resolveLocale('en-US'), 'en-US');
	assert.equal(resolveLocale('es-MX'), 'es-MX');
	assert.equal(resolveLocale(' es-mx '), 'es-MX');
	assert.equal(resolveLocale('es_mx'), 'es-MX');

	for (const unsupported of [null, undefined, '', '   ', 'fr-FR', 'es-ES', 'en', 7, {}, ['es-MX']]) {
		assert.equal(resolveLocale(unsupported), 'en-US', String(unsupported));
	}
});

test('S11: t renders the requested locale and interpolates named parameters', () => {
	const english = t('en-US', 'batch.too.large', { selected: 3, maximum: 2 });
	const spanish = t('es-MX', 'batch.too.large', { selected: 3, maximum: 2 });

	assert.match(english, /selected 3 records/);
	assert.match(english, /limit is 2/);
	assert.match(spanish, /3 registros/);
	assert.match(spanish, /límite es 2/);
	assert.doesNotMatch(english, /batch_size/, 'the message states the effective limit generically');
	assert.doesNotMatch(spanish, /batch_size/, 'the Spanish message states the effective limit generically');
	assert.doesNotMatch(spanish, /selected/, 'the Spanish message is not the English one');
	assert.notEqual(english, spanish, 'the same key renders differently per locale');
});

test('S11: an unknown locale renders the English message, and an unknown parameter is left visible', () => {
	assert.equal(t('fr-FR', 'no.records'), t('en-US', 'no.records'));
	assert.equal(t(null, 'no.records'), t('en-US', 'no.records'));

	const visible = t('en-US', 'theme.unavailable.unreadable', {});

	assert.match(visible, /\{id\}/, 'a missing parameter stays visible instead of printing undefined');
	assert.doesNotMatch(visible, /undefined/);
});

/**
 * S14: the diagnostics that used to ship fixed English text.
 *
 * Each one is catalogued under the same key set as the rest of the catalog, keeps its
 * named parameters, and is rendered in both locales. `collection.absent`, the
 * `pdf_settings.gotenberg_url` refusals, `settings.row_missing`, `font.conflict` and
 * `engine.failed` are the adjacent fixed-text diagnostics that were never catalogued.
 */
const S14_MESSAGES = [
	{
		key: 'template.missing_for_collection',
		params: { collection: 'invoices' },
		english: /^No PDF Studio template is configured for collection "invoices"\./,
		spanish: /^No hay ninguna plantilla de PDF Studio configurada para la colección "invoices"\./,
	},
	{
		key: 'template.ambiguous_for_collection',
		params: { collection: 'invoices', candidates: 3 },
		english: /^More than one PDF Studio template is configured for collection "invoices": 3 candidates were read/,
		spanish: /^Hay más de una plantilla de PDF Studio configurada para la colección "invoices": se leyeron 3 candidatas/,
	},
	{
		key: 'template.not_found_or_unreadable',
		params: { id: 7 },
		english: /^PDF Studio template "7" was not found or is not readable/,
		spanish: /^La plantilla de PDF Studio "7" no se encontró o no es legible/,
	},
	{
		key: 'template.mismatched_collection',
		params: { templateCollection: 'quotes', collection: 'invoices' },
		english: /^The selected PDF Studio template is bound to collection "quotes" but the records come from "invoices"\.$/,
		spanish: /^La plantilla de PDF Studio seleccionada está vinculada a la colección "quotes" pero los registros provienen de "invoices"\.$/,
	},
	{
		key: 'collection.absent',
		params: {},
		english: /^No collection was given: generation needs the collection the selected records belong to\.$/,
		spanish: /^No se indicó ninguna colección: la generación necesita la colección a la que pertenecen los registros seleccionados\.$/,
	},
	{
		key: 'settings.gotenberg_url_empty',
		params: {},
		english: /^pdf_settings\.gotenberg_url is empty\./,
		spanish: /^pdf_settings\.gotenberg_url está vacío\./,
	},
	{
		key: 'settings.gotenberg_url_invalid',
		params: { value: 'gotenberg:3000' },
		english: /^pdf_settings\.gotenberg_url is not an absolute URL: "gotenberg:3000"\.$/,
		spanish: /^pdf_settings\.gotenberg_url no es una URL absoluta: "gotenberg:3000"\.$/,
	},
	{
		key: 'settings.gotenberg_url_scheme',
		params: { scheme: 'ftp:' },
		english: /^pdf_settings\.gotenberg_url must use http or https, not "ftp:"\.$/,
		spanish: /^pdf_settings\.gotenberg_url debe usar http o https, no "ftp:"\.$/,
	},
	{
		key: 'settings.row_missing',
		params: {},
		english: /^pdf_settings has no row\. Create the singleton with the Gotenberg URL, the filename prefix and the batch settings\.$/,
		spanish: /^pdf_settings no tiene ninguna fila\. Crea el singleton con la URL de Gotenberg, el prefijo de los nombres de archivo y la configuración del lote\.$/,
	},
	{
		key: 'font.conflict',
		params: { name: 'regular.ttf', first: 'fonts/lato/regular.ttf', second: 'fonts/poppins/regular.ttf' },
		english: /^Two font files are named "regular\.ttf": fonts\/lato\/regular\.ttf and fonts\/poppins\/regular\.ttf\./,
		spanish: /^Dos archivos de fuente se llaman "regular\.ttf": fonts\/lato\/regular\.ttf y fonts\/poppins\/regular\.ttf\./,
	},
	{
		key: 'engine.failed',
		params: { detail: 'Gotenberg rejected record 1: status 422.' },
		english: /^Gotenberg rejected record 1: status 422\.$/,
		spanish: /^PDF Studio no pudo completar la conversión: Gotenberg rejected record 1: status 422\.$/,
	},
];

test('S14: the newly catalogued diagnostics render in both locales with their parameters', () => {
	for (const { key, params, english, spanish } of S14_MESSAGES) {
		const renderedEnglish = t('en-US', key, params);
		const renderedSpanish = t('es-MX', key, params);

		assert.match(renderedEnglish, english, key);
		assert.match(renderedSpanish, spanish, key);
		assert.notEqual(renderedSpanish, renderedEnglish, `${key} is translated`);
		assert.equal(t('fr-FR', key, params), renderedEnglish, `${key} falls back to en-US`);
		assert.equal(t(null, key, params), renderedEnglish, `${key} falls back to en-US without a locale`);
	}
});

test('S14: every newly catalogued key is present in both catalogs', () => {
	for (const { key } of S14_MESSAGES) {
		assert.ok(key in enUS, `${key} is in the English catalog`);
		assert.ok(key in esMX, `${key} is in the Spanish catalog`);
	}
});

test('S17: item-action copy is catalogued in both locales and the Spanish labels are natural for es-MX', () => {
	const interfaceKeys = [
		'interface.preview',
		'interface.download',
		'interface.save_first',
		'interface.loading_templates',
		'interface.loading_preview',
		'interface.generating_pdf',
		'interface.dialog_preview_title',
		'interface.close_preview',
		'interface.open_new_tab',
		'interface.template_label',
		'interface.choose_template',
		'interface.template_option',
		'interface.default_template_hint',
		'interface.no_templates',
		'interface.list_incomplete',
		'interface.list_failed',
		'interface.preview_failed',
		'interface.download_failed',
		'interface.generic_failed',
		'interface.refresh_advisory',
	];

	for (const key of interfaceKeys) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		assert.notEqual(t('es-MX', key), t('en-US', key), `${key} has a Spanish translation`);
	}

	assert.equal(t('es-MX', 'interface.preview'), 'Vista previa');
	assert.equal(t('es-MX', 'interface.download'), 'Descargar PDF');
	assert.equal(t('es-MX', 'interface.open_new_tab'), 'Abrir en otra pestaña');
	assert.equal(t('es-MX', 'interface.template_option', { id: 7 }), 'Plantilla 7');

	for (const removed of ['interface.regenerate', 'interface.dialog_regenerated_title', 'interface.regenerate_failed', 'interface.regenerate_hint']) {
		assert.equal(removed in enUS, false, `${removed} is removed from en-US`);
		assert.equal(removed in esMX, false, `${removed} is removed from es-MX`);
	}
	assert.equal('upload.failed' in enUS, false, 'upload copy is removed from en-US');
	assert.equal('upload.failed' in esMX, false, 'upload copy is removed from es-MX');
});

test('S18: collection sidebar copy is catalogued in es-MX and en-US', () => {
	const keys = [
		'layout.pdf.title',
		'layout.pdf.hint',
		'layout.pdf.selected',
		'layout.pdf.merge',
		'layout.pdf.zip',
		'layout.pdf.zip_hint',
		'layout.pdf.failed',
		'layout.pdf.loading_templates',
		'layout.pdf.no_templates',
		'layout.pdf.template_list_failed',
		'layout.pdf.template_label',
		'layout.pdf.choose_template',
		'layout.pdf.output_single',
		'layout.pdf.output_merged',
		'layout.pdf.output_zip',
		'layout.pdf.batch_too_large',
	];

	for (const key of keys) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		if (key !== 'layout.pdf.title') assert.notEqual(t('es-MX', key), t('en-US', key), `${key} has a Spanish translation`);
	}

	assert.equal(t('es-MX', 'layout.pdf.title'), 'Configuración PDF');
	assert.equal(t('es-MX', 'layout.pdf.merge'), 'Combinar y descargar PDF');
	assert.equal(t('es-MX', 'layout.pdf.zip'), 'Descargar ZIP');
	assert.match(t('en-US', 'layout.pdf.output_zip', { count: 4 }), /4 documents/);
	assert.match(t('es-MX', 'layout.pdf.batch_too_large', { count: 101, maximum: 100 }), /101.*100/);
});
