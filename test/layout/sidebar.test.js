import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { advancedSaveState } from '../../src/layout/actions.ts';
import { enUS, esMX, t } from '../../src/shared/i18n/index.ts';

const component = () => readFile(new URL('../../src/layout/pdf-sidebar.vue', import.meta.url), 'utf8');

test('S18: Save state is saving, then dirty, then saved, then unchanged', () => {
	const idle = { pending: false, dirty: false, saved: false };

	assert.equal(advancedSaveState(idle), 'clean');
	assert.equal(advancedSaveState({ ...idle, saved: true }), 'saved');
	assert.equal(advancedSaveState({ ...idle, saved: true, dirty: true }), 'dirty');
	assert.equal(advancedSaveState({ pending: true, dirty: true, saved: false }), 'saving');
});

test('S19: the sidebar copy of artboard 01 is catalogued in both locales', () => {
	const copy = {
		'layout.pdf.hint': ['Select records in the table.', 'Selecciona registros en la tabla.'],
		'layout.pdf.status_single': ['1 selected · 1 PDF', '1 seleccionado · 1 PDF'],
		'layout.pdf.status_many': ['3 selected · 1 merged PDF or 3 in a ZIP', '3 seleccionados · 1 PDF combinado o 3 en ZIP'],
		'layout.pdf.zip_hint': ['The ZIP needs two or more records.', 'El ZIP necesita dos o más registros.'],
		'layout.pdf.advanced.title': ['PDF settings', 'Ajustes del PDF'],
		'layout.pdf.advanced.for_all': ['For everyone', 'Para todos'],
		'layout.pdf.advanced.applies_all': ['These settings apply to all users.', 'Estos ajustes se aplican a todos los usuarios.'],
		'layout.pdf.advanced.unavailable_short': ['Unavailable', 'No disponibles'],
		'layout.pdf.advanced.state_clean': ['No changes', 'Sin cambios'],
		'layout.pdf.advanced.state_dirty': ['Unsaved changes', 'Cambios sin guardar'],
		'layout.pdf.advanced.state_saving': ['Saving…', 'Guardando…'],
		'layout.pdf.advanced.state_saved': ['Saved', 'Guardado'],
		'layout.pdf.advanced.gray': ['Grayscale', 'Grises'],
		'layout.pdf.advanced.optimize_hint': ['Makes the file smaller without losing quality.', 'Reduce el tamaño sin perder calidad.'],
		'layout.pdf.advanced.passes': ['Optimization steps', 'Pasos de optimización'],
		'layout.pdf.advanced.passes_summary': ['3 of 5', '3 de 5'],
		'layout.pdf.advanced.pass_object_streams': ['Group internal data', 'Agrupar datos internos'],
		'layout.pdf.advanced.pass_dedup': ['Remove duplicate items', 'Quitar elementos duplicados'],
		'layout.pdf.advanced.pass_recompress_images': ['Recompress images', 'Recomprimir imágenes'],
		'layout.pdf.advanced.pass_compress_streams': ['Compress the content', 'Comprimir el contenido'],
		'layout.pdf.advanced.pass_subset_fonts': ['Include only the characters used', 'Incluir solo los caracteres usados'],
	};

	for (const [key, [english, spanish]] of Object.entries(copy)) {
		assert.equal(t('en-US', key, { count: 3, active: 3, total: 5 }), english, key);
		assert.equal(t('es-MX', key, { count: 3, active: 3, total: 5 }), spanish, key);
	}
});

test('S18: no sidebar copy names an internal table', () => {
	for (const catalog of [enUS, esMX]) {
		for (const [key, message] of Object.entries(catalog)) {
			if (key.startsWith('layout.pdf.')) assert.doesNotMatch(message, /pdf_settings/, key);
		}
	}
});

test('S18: a refused (403) save shows the plain message, not the API text naming the table', async () => {
	assert.match(await component(), /status === 403 \? null : serverMessage/);
});

test('S18/S19: one status line, a settings subtitle, a persistent Save state and no count chatter', async () => {
	const source = await component();

	assert.equal((source.match(/class="pdf-status" role="status"/g) ?? []).length, 1);
	assert.match(source, /aria-describedby/);
	assert.match(source, /layout\.pdf\.advanced\.applies_all/);
	assert.match(source, /class="pdf-advanced-subtitle"/);
	assert.match(source, /class="pdf-save-state"[^>]*role="status"/);
	assert.doesNotMatch(source, /aria-live/);
	assert.doesNotMatch(source, /color_hint|SAVED_CONFIRMATION_MS|setTimeout/);
});

test('S18: controls are at least 44px tall, text avoids the faint subdued token, and only its own chevron turns', async () => {
	const source = await component();
	const style = source.slice(source.indexOf('<style scoped>'));

	for (const selector of ['.pdf-action :deep(.button)', '.pdf-advanced-option', '.pdf-color-option', '.pdf-optimize', '.pdf-advanced .pdf-passes-summary', '.pdf-advanced summary']) {
		const rule = style.match(new RegExp(`(?:^|\\n)${selector.replace(/[.()]/g, '\\$&')} \\{[^}]*\\}`))?.[0] ?? '';

		assert.match(rule, /min-(height|block-size): 2\.75rem|min-height: 3rem/, selector);
	}

	assert.doesNotMatch(style, /(?<![-\w])color: var\(--theme--foreground-subdued/);
	assert.doesNotMatch(style, /details\[open\] \.pdf-section-chevron/);
});

test('S20: the sidebar controls are Directus components with their state kept on the inner button', async () => {
	const source = await component();
	const template = source.slice(0, source.indexOf('<script'));

	assert.doesNotMatch(template, /<button\b|<input\b/, 'no hand-made buttons, radios, switch or checkboxes');
	assert.equal((template.match(/<v-button\b/g) ?? []).length, 4, 'configure, download, ZIP and save');
	assert.equal((template.match(/<v-checkbox\b/g) ?? []).length, 2, 'optimize and the looped pass');
	assert.match(template, /:aria-checked="advancedSettings\.optimize \? 'true' : 'false'"/);
	assert.match(template, /:aria-checked="advancedSettings\.passes\[pass\.field\] \? 'true' : 'false'"/);
	assert.match(source, /:deep\(\.label[^{]*\{[^}]*white-space: normal/, 'labels wrap instead of being clipped');
});

test('the section is a native sidebar section and the nested header follows its theme colors', async () => {
	const source = await component();
	const template = source.slice(0, source.indexOf('<script'));
	const style = source.slice(source.indexOf('<style scoped>'));
	const rule = (selector) => style.match(new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')} \\{[^}]*\\}`))?.[0] ?? '';

	assert.match(template, /<sidebar-detail\b[^>]*class="pdf-collection-sidebar"/, 'dividers, hover and collapse come from the host');
	assert.doesNotMatch(source, /sp-collapsed|MutationObserver/);
	assert.match(rule('.pdf-advanced > summary'), /color: var\(--theme--sidebar--section--toggle--foreground\)/);
	assert.match(rule('.pdf-advanced > summary:hover'), /color: var\(--theme--sidebar--section--toggle--foreground-hover\)/);
	assert.match(style, /summary:hover \.pdf-section-chevron path \{\s*fill: var\(--theme--sidebar--section--toggle--foreground-hover\)/);
	assert.match(style, /summary \.pdf-section-chevron path \{\s*fill: var\(--theme--foreground-subdued\)/);
});

test('S19: the sidebar keeps the unreadable-passes warning inline, where a phone drawer does not hide it', async () => {
	const source = await component();

	assert.match(source, /<p v-if="passesWarning" class="pdf-warning" role="status">\{\{ ui\('interface\.passes_unreadable'\) \}\}<\/p>/);
	assert.match(source, /passesWarning\.value = result\.unreadablePasses === true;/);
	// Cleared by a new run and by a collection or selection change.
	assert.equal((source.match(/passesWarning\.value = false;/g) ?? []).length, 3);
});
