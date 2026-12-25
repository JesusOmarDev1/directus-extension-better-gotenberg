import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
 * S14/S2: the diagnostics that used to ship fixed English text, plus the ones the
 * collection template assignment introduced.
 *
 * Each one is catalogued under the same key set as the rest of the catalog, keeps its
 * named parameters, and is rendered in both locales. `collection.absent`, the
 * `pdf_settings.gotenberg_url` refusals, `settings.row_missing`, `font.conflict` and
 * `engine.failed` are the adjacent fixed-text diagnostics that were never catalogued.
 */
const S14_MESSAGES = [
	{
		key: 'template.assignment_unavailable',
		params: { collection: 'invoices' },
		english: /^Collection "invoices" has no readable PDF Studio template assigned\. An administrator must assign a readable template in the collection configuration \(PDF Template\)/,
		spanish: /^La colección "invoices" no tiene ninguna plantilla de PDF Studio legible asignada\. Un administrador debe asignar una plantilla legible en la configuración de la colección \(Plantilla PDF\)/,
	},
	{
		key: 'template.override_refused',
		params: { requested: '9', collection: 'invoices' },
		english: /^PDF Studio uses the template assigned to collection "invoices"; the template query parameter "9" is refused\./,
		spanish: /^PDF Studio usa la plantilla asignada a la colección "invoices"; se rechaza el parámetro template "9"\./,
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
		english: /^pdf_settings has no row\. Open PDF Settings in the content module, enter the Gotenberg URL and save; no restart is needed\.$/,
		spanish: /^pdf_settings no tiene ninguna fila\. Abre Ajustes de PDF en el módulo de contenido, escribe la URL de Gotenberg y guarda; no hace falta reiniciar\.$/,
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

test('S2: the implicit template-selection copy is removed from both catalogs', () => {
	for (const removed of ['template.missing_for_collection', 'template.ambiguous_for_collection', 'template.not_found_or_unreadable']) {
		assert.equal(removed in enUS, false, `${removed} is removed from en-US`);
		assert.equal(removed in esMX, false, `${removed} is removed from es-MX`);
	}
});

test('S2: the removed collection-mismatch diagnostic is gone from both catalogs', () => {
	for (const catalog of [enUS, esMX]) {
		assert.equal('template.mismatched_collection' in catalog, false, 'no collection-mismatch diagnostic is shipped');
	}
});

test('S2: the assignment diagnostics never carry the configured template id and name the configuration in the caller language', () => {
	const overrideEnglish = t('en-US', 'template.override_refused', { requested: '9', collection: 'invoices' });
	const overrideSpanish = t('es-MX', 'template.override_refused', { requested: '9', collection: 'invoices' });

	for (const message of [overrideEnglish, overrideSpanish]) {
		assert.match(message, /"9"/, 'the rejected caller-supplied id stays visible');
		assert.match(message, /invoices/);
		assert.doesNotMatch(message, /\{assigned\}/, 'no configured-id parameter is expected');
		assert.doesNotMatch(message, /template 7|plantilla 7/, 'no configured template id is interpolated');
	}

	const unavailableEnglish = t('en-US', 'template.assignment_unavailable', { collection: 'invoices' });
	const unavailableSpanish = t('es-MX', 'template.assignment_unavailable', { collection: 'invoices' });

	assert.match(unavailableEnglish, /\(PDF Template\)/, 'the English message names the field in English');
	assert.doesNotMatch(unavailableEnglish, /Plantilla PDF/, 'the Spanish field label never leaks into the English message');
	assert.match(unavailableSpanish, /\(Plantilla PDF\)/);

	for (const locale of ['en-US', 'es-MX']) {
		const unavailable = t(locale, 'template.assignment_unavailable', { collection: 'invoices' });

		assert.match(unavailable, /invoices/, locale);
		assert.doesNotMatch(unavailable, /\{id\}/, `${locale}: the configured template id is never interpolated`);
		assert.doesNotMatch(unavailable, /\b7\b/, `${locale}: no assigned id appears`);
		assert.match(unavailable, /permissions|permisos/i, `${locale}: the guidance covers inaccessible templates too`);
	}

	for (const removed of ['template.unassigned_for_collection', 'template.assignment_unreadable', 'template.assigned_unreadable']) {
		assert.equal(removed in enUS, false, `${removed} is removed from en-US`);
		assert.equal(removed in esMX, false, `${removed} is removed from es-MX`);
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
		'interface.choose_template',
		'interface.template_option',
		'interface.no_templates',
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

	for (const removed of [
		'interface.regenerate',
		'interface.dialog_regenerated_title',
		'interface.regenerate_failed',
		'interface.regenerate_hint',
		'interface.template_label',
		'interface.default_template_hint',
		'interface.list_incomplete',
		'interface.metadata.option_default_template_name',
		'interface.metadata.option_default_template_placeholder',
		'interface.metadata.option_default_template_note',
	]) {
		assert.equal(removed in enUS, false, `${removed} is removed from en-US`);
		assert.equal(removed in esMX, false, `${removed} is removed from es-MX`);
	}
	assert.equal('upload.failed' in enUS, false, 'upload copy is removed from en-US');
	assert.equal('upload.failed' in esMX, false, 'upload copy is removed from es-MX');
});

test('S51: PDF.js preview toolbar copy is catalogued in both locales and keeps the existing zoom and close labels', () => {
	const keys = [
		'interface.preview_pages',
		'interface.preview_view',
		'interface.page_prev',
		'interface.page_next',
		'interface.page_label',
		'interface.fit_width',
		'interface.rotate_page',
		'interface.preview_render_failed',
	];

	for (const key of keys) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		assert.notEqual(t('es-MX', key), t('en-US', key), `${key} has a Spanish translation`);
	}

	assert.equal(t('en-US', 'interface.fit_width'), 'Fit width');
	assert.equal(t('es-MX', 'interface.fit_width'), 'Ajustar al ancho');
	assert.equal(t('en-US', 'interface.rotate_page'), 'Rotate 90°');
	assert.equal(t('es-MX', 'interface.rotate_page'), 'Rotar 90°');
	assert.equal(t('en-US', 'interface.page_prev'), 'Previous page');
	assert.equal(t('es-MX', 'interface.page_prev'), 'Página anterior');
	assert.equal(t('en-US', 'interface.page_next'), 'Next page');
	assert.equal(t('es-MX', 'interface.page_next'), 'Página siguiente');
	assert.equal(t('en-US', 'interface.page_label', { page: 2, count: 5 }), 'Page 2 of 5');
	assert.equal(t('es-MX', 'interface.page_label', { page: 2, count: 5 }), 'Página 2 de 5');

	assert.equal(t('en-US', 'interface.fit_page'), 'Fit page');
	assert.equal(t('es-MX', 'interface.fit_page'), 'Ajustar a la página');
	assert.equal(t('en-US', 'interface.zoom_in'), 'Zoom in');
	assert.equal(t('es-MX', 'interface.zoom_in'), 'Acercar');
	assert.equal(t('en-US', 'interface.zoom_out'), 'Zoom out');
	assert.equal(t('es-MX', 'interface.zoom_out'), 'Alejar');
	assert.equal(t('en-US', 'interface.close_preview'), 'Close preview');
	assert.equal(t('es-MX', 'interface.close_preview'), 'Cerrar vista previa');
	assert.equal(t('en-US', 'interface.download'), 'Download PDF');
	assert.equal(t('es-MX', 'interface.download'), 'Descargar PDF');
});

test('S52: the mobile preview sidebar copy is catalogued in both locales and keeps the existing action labels', () => {
	assert.ok('interface.more_actions' in enUS, 'interface.more_actions exists in en-US');
	assert.ok('interface.more_actions' in esMX, 'interface.more_actions exists in es-MX');
	assert.equal(t('en-US', 'interface.more_actions'), 'More actions');
	assert.equal(t('es-MX', 'interface.more_actions'), 'Más acciones');
	assert.notEqual(t('es-MX', 'interface.more_actions'), t('en-US', 'interface.more_actions'));

	// The controls that stay outside the mobile sidebar keep their exact labels.
	assert.equal(t('en-US', 'interface.page_prev'), 'Previous page');
	assert.equal(t('es-MX', 'interface.page_prev'), 'Página anterior');
	assert.equal(t('en-US', 'interface.page_next'), 'Next page');
	assert.equal(t('es-MX', 'interface.page_next'), 'Página siguiente');
	assert.equal(t('en-US', 'interface.zoom_out'), 'Zoom out');
	assert.equal(t('es-MX', 'interface.zoom_out'), 'Alejar');
	assert.equal(t('en-US', 'interface.zoom_in'), 'Zoom in');
	assert.equal(t('es-MX', 'interface.zoom_in'), 'Acercar');
	assert.equal(t('en-US', 'interface.fit_width'), 'Fit width');
	assert.equal(t('es-MX', 'interface.fit_width'), 'Ajustar al ancho');
	assert.equal(t('en-US', 'interface.close_preview'), 'Close preview');
	assert.equal(t('es-MX', 'interface.close_preview'), 'Cerrar vista previa');

	// The actions the sidebar holds on phones keep their labels too.
	assert.equal(t('en-US', 'interface.fit_page'), 'Fit page');
	assert.equal(t('es-MX', 'interface.fit_page'), 'Ajustar a la página');
	assert.equal(t('en-US', 'interface.rotate_page'), 'Rotate 90°');
	assert.equal(t('es-MX', 'interface.rotate_page'), 'Rotar 90°');
	assert.equal(t('en-US', 'interface.open_new_tab'), 'Open in new tab');
	assert.equal(t('es-MX', 'interface.open_new_tab'), 'Abrir en otra pestaña');
});

test('S11: the short fit labels shown on phones are catalogued in both locales', () => {
	for (const key of ['interface.fit_page_short', 'interface.fit_width_short']) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		assert.notEqual(t('es-MX', key), t('en-US', key), `${key} has a Spanish translation`);
	}

	assert.equal(t('en-US', 'interface.fit_page_short'), 'Page');
	assert.equal(t('es-MX', 'interface.fit_page_short'), 'Página');
	assert.equal(t('en-US', 'interface.fit_width_short'), 'Width');
	assert.equal(t('es-MX', 'interface.fit_width_short'), 'Ancho');
});

test('S18: collection sidebar copy is catalogued in es-MX and en-US', () => {
	const keys = [
		'layout.pdf.title',
		'layout.pdf.hint',
		'layout.pdf.status_single',
		'layout.pdf.status_many',
		'layout.pdf.merge',
		'layout.pdf.zip',
		'layout.pdf.zip_hint',
		'layout.pdf.failed',
		'layout.pdf.batch_too_large',
	];

	for (const key of keys) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		if (key !== 'layout.pdf.title') assert.notEqual(t('es-MX', key), t('en-US', key), `${key} has a Spanish translation`);
	}

	assert.equal(t('es-MX', 'layout.pdf.title'), 'Acciones PDF Studio');
	assert.equal(t('en-US', 'layout.pdf.title'), 'PDF Studio actions');
	assert.equal(t('es-MX', 'layout.pdf.merge'), 'Combinar y descargar PDF');
	assert.equal(t('es-MX', 'layout.pdf.zip'), 'Descargar ZIP');
	assert.match(t('en-US', 'layout.pdf.status_many', { count: 4 }), /4 in a ZIP/);
	assert.match(t('es-MX', 'layout.pdf.batch_too_large', { count: 101, maximum: 100 }), /101.*100/);

	for (const removed of [
		'layout.pdf.loading_templates',
		'layout.pdf.no_templates',
		'layout.pdf.template_list_failed',
		'layout.pdf.template_label',
		'layout.pdf.choose_template',
	]) {
		assert.equal(removed in enUS, false, `${removed} is removed from en-US`);
		assert.equal(removed in esMX, false, `${removed} is removed from es-MX`);
	}
});

test('S2: the template logo diagnostics are catalogued in both locales without echoing asset data', () => {
	const keys = ['logo.unreadable', 'logo.too_large', 'logo.unsupported_type', 'logo.invalid'];

	for (const key of keys) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		assert.ok(enUS[key].trim() !== '', `${key} has English copy`);
		assert.ok(esMX[key].trim() !== '', `${key} has Spanish copy`);
		assert.notEqual(t('es-MX', key, { maxKiB: 512 }), t('en-US', key, { maxKiB: 512 }), `${key} is translated`);
		assert.equal(t('fr-FR', key, { maxKiB: 512 }), t('en-US', key, { maxKiB: 512 }), `${key} falls back to en-US`);
		assert.equal(t(null, key, { maxKiB: 512 }), t('en-US', key, { maxKiB: 512 }), `${key} falls back without a locale`);
		assert.match(t('en-US', key, { maxKiB: 512 }), /pdf_templates\.logo/);
		assert.match(t('es-MX', key, { maxKiB: 512 }), /pdf_templates\.logo/);
	}

	assert.match(t('en-US', 'logo.unreadable'), /not found or is not readable/);
	assert.match(t('es-MX', 'logo.unreadable'), /no se encontró o no es legible/);
	assert.match(t('en-US', 'logo.too_large', { maxKiB: 512 }), /512 KiB/);
	assert.match(t('es-MX', 'logo.too_large', { maxKiB: 512 }), /512 KiB/);
	assert.match(t('en-US', 'logo.unsupported_type'), /PNG or JPEG/);
	assert.match(t('es-MX', 'logo.unsupported_type'), /PNG o JPEG/);
	assert.match(t('en-US', 'logo.invalid'), /not a usable PNG or JPEG image/);
	assert.match(t('es-MX', 'logo.invalid'), /no es una imagen PNG o JPEG válida/);
});

test('S1: the cumulative PDF budget diagnostic is localized and actionable', () => {
	const english = t('en-US', 'batch.too.large.output', { maximum: 128 });
	const spanish = t('es-MX', 'batch.too.large.output', { maximum: 128 });

	assert.match(english, /128 MiB/);
	assert.match(english, /Reduce the selection|smaller batches/);
	assert.match(english, /nothing was delivered/i);
	assert.match(spanish, /128 MiB/);
	assert.match(spanish, /Reduce la selección|lotes más pequeños/);
	assert.match(spanish, /no se entregó nada/i);
	assert.notEqual(spanish, english, 'the diagnostic is translated');
	assert.equal(t('fr-FR', 'batch.too.large.output', { maximum: 128 }), english, 'unknown locales fall back to en-US');
	assert.ok('batch.too.large.output' in enUS);
	assert.ok('batch.too.large.output' in esMX);
});

test('S7: the thumbnail preview copy is catalogued in both locales', async () => {
	const component = await readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
	const keys = [
		'interface.show_thumbnails',
		'interface.thumbnails',
		'interface.go_to_page',
		'interface.preview_generating',
		'interface.retry',
		'interface.preview_fit',
		'interface.preview_zoom',
		'interface.preview_document',
	];

	for (const key of keys) {
		assert.ok(key in enUS, `${key} exists in en-US`);
		assert.ok(key in esMX, `${key} exists in es-MX`);
		assert.ok(enUS[key].trim() !== '', `${key} has English copy`);
		assert.ok(esMX[key].trim() !== '', `${key} has Spanish copy`);
		assert.equal(t('fr-FR', key), t('en-US', key), `${key} falls back to en-US`);
		// `interface.preview_zoom` is the artboard's own label and reads the same in both.
		if (key !== 'interface.preview_zoom') {
			assert.notEqual(t('es-MX', key, { page: 3 }), t('en-US', key, { page: 3 }), `${key} has a Spanish translation`);
		}
	}

	assert.equal(t('en-US', 'interface.preview_zoom'), 'Zoom');
	assert.equal(t('es-MX', 'interface.preview_zoom'), 'Zoom');
	assert.equal(t('en-US', 'interface.preview_fit'), 'Fit');
	assert.equal(t('es-MX', 'interface.preview_fit'), 'Ajuste');
	assert.equal(t('en-US', 'interface.thumbnails'), 'Thumbnails');
	assert.equal(t('es-MX', 'interface.thumbnails'), 'Miniaturas');

	assert.equal(t('en-US', 'interface.show_thumbnails'), 'Show thumbnails');
	assert.equal(t('es-MX', 'interface.show_thumbnails'), 'Mostrar miniaturas');
	assert.equal(t('en-US', 'interface.preview_generating'), 'Generating preview…');
	assert.equal(t('es-MX', 'interface.preview_generating'), 'Generando vista previa…');
	assert.equal(t('en-US', 'interface.retry'), 'Retry');
	assert.equal(t('es-MX', 'interface.retry'), 'Reintentar');
	assert.equal(t('en-US', 'interface.go_to_page', { page: 3 }), 'Go to page 3');
	assert.equal(t('es-MX', 'interface.go_to_page', { page: 3 }), 'Ir a la página 3');

	// Every catalog key the item preview renders exists in both locales.
	const referenced = [...new Set([...component.matchAll(/interface\.[a-z_]+/g)].map((match) => match[0]))];
	assert.ok(referenced.length > 0);
	for (const key of referenced) {
		assert.ok(key in enUS, `${key} is catalogued in en-US`);
		assert.ok(key in esMX, `${key} is catalogued in es-MX`);
		assert.ok(esMX[key].trim() !== '', `${key} has Spanish copy`);
	}
});

test('S3: the collection template selector keeps the shared template-list copy in both catalogs', () => {
	// The admin collection selector (S1) reuses these keys, so removing the item and
	// batch pickers must not delete them from the catalog.
	for (const key of [
		'interface.loading_templates',
		'interface.choose_template',
		'interface.list_failed',
		'interface.no_templates',
		'interface.template_option',
		'interface.save_first',
	]) {
		assert.ok(key in enUS, `${key} stays in en-US`);
		assert.ok(key in esMX, `${key} stays in es-MX`);
		assert.notEqual(t('es-MX', key), t('en-US', key), `${key} keeps its Spanish translation`);
	}

	assert.equal(t('en-US', 'interface.no_templates'), 'No readable PDF Studio templates are configured.');
	assert.equal(t('es-MX', 'interface.no_templates'), 'No hay ninguna plantilla de PDF Studio legible configurada.');
});
