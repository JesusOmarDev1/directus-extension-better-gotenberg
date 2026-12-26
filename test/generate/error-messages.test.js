import test from 'node:test';
import assert from 'node:assert/strict';

import { composeDocument } from '../../src/generate/document.ts';
import { createRecordRenderer } from '../../src/generate/record.ts';

const BASE = { id: 1, html: '<p>ok</p>', headerHtml: null, footerHtml: null, watermark: null, logo: null, language: null, timeZone: null };
const RECORD = { a: 1, list: [], currency: 'nope', day: '2026-03-04' };
const ADVICE = { 'en-US': /permissions may hide it; a hidden field is never rendered as empty/, 'es-MX': /permisos de esta solicitud lo oculten; un campo oculto nunca se renderiza vacío/ };
const LINE = { 'en-US': '(line 2, column 1)', 'es-MX': '(línea 2, columna 1)' };

function failure(parts) {
	try {
		createRecordRenderer({ ...BASE, ...parts }, { watermark: true })(RECORD, 'r1');
	} catch (error) {
		return error;
	}

	assert.fail('the template rendered');
}

test('a field failure names the part of the template and the position, never the field', () => {
	for (const [column, part] of [['html', 'html'], ['headerHtml', 'header_html'], ['footerHtml', 'footer_html'], ['watermark', 'pdf_watermark']]) {
		const error = failure({ [column]: 'x\n{{ $secret }}' });

		assert.equal(error.code, 'PDF_STUDIO_FIELD_UNAVAILABLE');

		for (const locale of ['en-US', 'es-MX']) {
			const message = error.messageFor(locale);

			assert.ok(message.includes(`pdf_templates.${part} ${LINE[locale]}: field not available.`), message);
			assert.match(message, ADVICE[locale]);
			assert.ok(!message.includes('secret'), message);
		}
	}
});

test('permissions are suggested only for an unavailable field', () => {
	const unavailable = ['{{ $nope }}', '{{#each $list}}{{/each}}{{ @item.x }}', '{{number ($nope + 1) 2}}', '{{sum($nope, x)}}'];
	const other = ['{{money $a $currency}}', '{{number ($a / 0) 2}}', '{{datetime $day}}', '{{ $list }}'];

	for (const source of unavailable.filter((source) => !source.includes('@item'))) {
		for (const locale of ['en-US', 'es-MX']) assert.match(failure({ html: source }).messageFor(locale), ADVICE[locale], source);
	}

	for (const source of other) {
		for (const locale of ['en-US', 'es-MX']) assert.doesNotMatch(failure({ html: source }).messageFor(locale), ADVICE[locale], source);
	}
});

test('a remote or missing reference in an attribute reads as a sentence in both locales', () => {
	for (const [src, code] of [['https://example.com/a.png', 'PDF_STUDIO_REMOTE_RESOURCE'], ['a.png', 'PDF_STUDIO_ASSET_MISSING']]) {
		assert.throws(() => composeDocument({ renderedHtml: `<img src="${src}">`, templateCss: null, themeCss: null }), (error) => {
			assert.equal(error.code, code);
			assert.match(error.messageFor('en-US'), / in the "src" attribute of the template[.,]/);
			assert.match(error.messageFor('es-MX'), / en el atributo "src" de la plantilla[.,]/);

			return true;
		});
	}
});

test('calculations and totals are refused inside <style>', () => {
	for (const marker of ['{{ (1 + 1) }}', '{{count $list}}', '{{sum($list, x)}}']) {
		assert.match(failure({ html: `<style>p { order: ${marker}; }</style>` }).message, /not allowed inside <style>/, marker);
	}
});

test('a value inside <style> that is not valid CSS there fails the whole document', () => {
	const html = createRecordRenderer({ ...BASE, html: '<style>p { color: {{ $c }}; }</style>' })({ c: ':' }, 'r1').renderedHtml;

	assert.throws(() => composeDocument({ renderedHtml: html, templateCss: null, themeCss: null }), { code: 'PDF_STUDIO_TEMPLATE_INVALID' });
});
