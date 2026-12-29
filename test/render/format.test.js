import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderTemplate, templateReads, compileTemplate, validateTemplate } from '../../src/render/index.ts';

/** Renders one marker and replaces the non-breaking spaces `Intl` writes with plain ones. */
const print = (marker, v, options) => renderTemplate(marker, { v }, options).replace(/[\u00a0\u202f]/g, ' ');

const rows = (list) => {
	for (const [marker, value, expected, options] of list) {
		assert.equal(print(marker, value, options), expected, `${marker} with ${String(value)} ${JSON.stringify(options ?? {})}`);
	}
};

const refused = (marker, values, options) => {
	for (const v of values) {
		assert.throws(() => renderTemplate(marker, { v }, options), { code: 'PDF_STUDIO_TEMPLATE_VALUE' }, `${marker} with ${JSON.stringify(v)}`);
	}
};

const ES = { locale: 'es-MX' };

test('S7: money prints a number or decimal string in the named currency and locale', () => {
	rows([
		['{{money $v "MXN"}}', 1250.5, 'MX$1,250.50'],
		['{{money $v "MXN"}}', '1250.50000', '$1,250.50', ES],
		['{{ money $v \'USD\' }}', -2, '-$2.00'],
		['{{money $v &quot;USD&quot;}}', 2, '$2.00'],
		['{{money $v "JPY"}}', '1234.5', '¥1,235'],
		['{{money $v "USD"}}', '12345678901234567890.125', '$12,345,678,901,234,567,890.13'],
		['{{money $v "USD"}}', 12345678901234567890n, '$12,345,678,901,234,567,890.00'],
		['{{money $v "USD"}}', '-0.005', '-$0.01'],
	]);
});

test('S7: number prints exactly the requested decimals, half away from zero', () => {
	rows([
		['{{number $v 2}}', 1234, '1,234.00'],
		['{{number $v 0}}', '2.5', '3'],
		['{{number $v 0}}', '-2.5', '-3'],
		['{{number $v 3}}', '0.0005', '0.001'],
		['{{number $v 20}}', '1.00000000000000000001', '1.00000000000000000001'],
		['{{number $v 2}}', '1250.5', '1,250.50', ES],
		['{{number $v 2}}', '1250.5', '1.250,50', { locale: 'de-DE' }],
	]);
});

test('S7: percent reads a fraction and shows at most two decimals', () => {
	rows([
		['{{percent $v}}', 0.16, '16%'],
		['{{percent $v}}', '0.16500', '16.5%'],
		['{{percent $v}}', '0.123456', '12.35%'],
		['{{percent $v}}', 1, '100%'],
		['{{percent $v}}', -0.5, '-50%'],
	]);
});

test('S7: an unusable locale falls back to en-US', () => {
	rows([['{{number $v 1}}', 1234, '1,234.0', { locale: 'zz' }], ['{{number $v 1}}', 1234, '1,234.0', { locale: 'en-a' }]]);
});

test('S7: date takes four styles, medium by default, and never shifts a zoneless value', () => {
	for (const timeZone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
		rows([
			['{{date $v}}', '2026-03-04', 'Mar 4, 2026', { timeZone }],
			['{{date $v short}}', '2026-03-04', '3/4/26', { timeZone }],
			['{{date $v medium}}', '2026-03-04', 'Mar 4, 2026', { timeZone }],
			['{{date $v long}}', '2026-03-04', 'March 4, 2026', { timeZone }],
			['{{date $v full}}', '2026-03-04', 'Wednesday, March 4, 2026', { timeZone }],
			['{{date $v long}}', '2026-03-04', '4 de marzo de 2026', { timeZone, locale: 'es-MX' }],
			['{{datetime $v}}', '2026-03-04T23:30:00', 'Mar 4, 2026, 11:30 PM', { timeZone }],
			['{{date $v}}', '2026-03-04T23:30:00.000', 'Mar 4, 2026', { timeZone }],
		]);
	}

	rows([['{{date $v}}', '2024-02-29', 'Feb 29, 2024'], ['{{date $v}}', '0099-01-02', 'Jan 2, 99']]);
});

test('S8: a value with Z or an offset converts to the time zone, UTC when none', () => {
	rows([
		['{{datetime $v}}', '2026-03-05T00:00:00.000Z', 'Mar 5, 2026, 12:00 AM'],
		['{{datetime $v}}', '2026-03-05T00:00:00.000Z', 'Mar 4, 2026, 6:00 PM', { timeZone: 'America/Mexico_City' }],
		['{{datetime $v short}}', '2026-03-04T18:00:00-06:00', '3/5/26, 12:00 AM'],
		['{{datetime $v}}', '2026-07-01T12:00Z', 'Jul 1, 2026, 8:00 AM', { timeZone: 'America/New_York' }],
		['{{date $v}}', '2026-03-05T00:00:00Z', 'Mar 4, 2026', { timeZone: 'America/Mexico_City' }],
		['{{date $v}}', '2026-03-04T23:00:00+0000', 'Mar 5, 2026', { timeZone: 'Asia/Tokyo' }],
	]);
});

test('S7: null and empty print nothing', () => {
	for (const marker of ['{{money $v "MXN"}}', '{{number $v 2}}', '{{percent $v}}', '{{date $v}}', '{{datetime $v}}']) {
		rows([[marker, null, ''], [marker, '', '']]);
	}
});

test('S7: a value of the wrong type is a value error', () => {
	for (const marker of ['{{money $v "MXN"}}', '{{number $v 2}}', '{{percent $v}}']) {
		refused(marker, ['abc', '1,5', ' ', '1e3', true, [], {}, Infinity, NaN, '2026-03-04']);
	}

	for (const marker of ['{{date $v}}', '{{datetime $v}}']) {
		refused(marker, [20260304, true, [], {}, 'abc', '10:30:00', '2026-02-31', '2025-02-29', '2026-13-01', '2026-00-10',
			'2026-03-04T24:00:00', '2026-03-04T10:60:00', '2026-02-31T10:00:00Z', '2026-03-04T10:00:00+24:00', '4/3/2026']);
	}

	refused('{{datetime $v}}', ['2026-03-04']);
});

test('S7: a missing field still errors', () => {
	assert.throws(() => renderTemplate('{{money $gone "MXN"}}', {}), { code: 'PDF_STUDIO_TEMPLATE_VALUE' });
});

test('S7: helpers work in loops and in plain text, and their paths are read', () => {
	const record = { lines: [{ price: '2' }] };

	assert.equal(renderTemplate('{{#each $lines}}{{money @item.price "USD"}}{{/each}}', record), '$2.00');
	assert.equal(renderTemplate('{{money $v "USD"}}', { v: 1 }, { plain: true }), '$1.00');
	assert.deepEqual(templateReads([compileTemplate('{{number $a.b.c 2}}{{#each $lines}}{{date @item.due}}{{/each}}')]).paths,
		[['a', 'b', 'c'], ['lines'], ['lines', 'due']]);
});

test('S7: helper output is escaped', () => {
	// ar-EG and others write no markup, so escaping is observed through the one shared path.
	assert.equal(renderTemplate('<!-- {{money $v "USD"}} -->', { v: 1 }), '<!-- $1.00 -->');
});

test('S7: helper mistakes are structural errors before any record is read', () => {
	for (const source of [
		'{{total $v}}', '{{ upper $v }}', '{{money}}', '{{money $v}}', '{{money $v MXN}}', '{{money $v "mxn"}}',
		'{{money $v "MXM"}}', '{{money $v currency}}', '{{money $v "MXN" 2}}', '{{money 5 "MXN"}}',
		'{{number $v}}', '{{number $v 21}}', '{{number $v -1}}', '{{number $v 1.5}}', '{{number $v "2"}}',
		'{{percent $v 2}}', '{{date $v huge}}', '{{date $v "long"}}', '{{datetime $v long short}}', '{{date @item.due}}',
		'<a title="{{money $v "MXN"}}">x</a>', '<style>p::after { content: "{{number $v 2}}"; }</style>',
		'<style>{{date $v}}</style>',
	]) {
		assert.throws(() => validateTemplate(source), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX' }, source);
	}
});

test('L4: blank space inside the braces does not change how a condition is read', () => {
	for (const source of [
		'{{ #if $a }}y{{ /if }}',
		'{{\n#if $a == "}}" }}y{{/if}}',
		'{{# if $a == "}}" }}y{{/if}}',
	]) {
		assert.equal(renderTemplate(source, { a: '}}' }), 'y', source);
	}
});

test('S7: a value that rounds to zero prints without a minus sign', () => {
	rows([['{{number $v 2}}', '-0.001', '0.00'], ['{{money $v "USD"}}', -0, '$0.00']]);
});

test('S7: the format helper example of the syntax page renders as published', () => {
	const page = readFileSync(new URL('../../docs/template-syntax.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
	const section = /### Format helpers\n([\s\S]*?)\n### /.exec(page)?.[1] ?? '';
	const source = /```html\n([\s\S]*?)```/.exec(section)?.[1] ?? '';
	const published = /```text\n([\s\S]*?)```/.exec(section)?.[1] ?? '';
	const record = { total: '1250.50', qty: 3, rate: '0.16', due: '2026-03-04', date_created: '2026-03-05T00:00:00.000Z' };
	const rendered = renderTemplate(source, record, { timeZone: 'America/Mexico_City' })
		.replace(/<\/?p>/g, '')
		.replace(/[\u00a0\u202f]/g, ' ');

	assert.notEqual(published, '');
	assert.equal(rendered, published);
});

test('S8: an unknown time zone fails a zoned value the same way on every render', () => {
	for (let attempt = 0; attempt < 2; attempt += 1) {
		assert.throws(
			() => renderTemplate('{{datetime $v}}', { v: '2026-03-05T00:00:00Z' }, { timeZone: 'Nowhere/Town' }),
			{ name: 'RangeError', message: /time zone/i },
		);
	}
});
