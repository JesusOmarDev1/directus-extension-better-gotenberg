import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderTemplate, validateTemplate } from '../../src/render/index.ts';

const print = (marker, record, options) => renderTemplate(marker, record, options).replace(/[\u00a0\u202f]/g, ' ');
const syntax = (marker, message) =>
	assert.throws(() => validateTemplate(marker), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX', ...(message && { message }) }, marker);
const value = (marker, record, message) =>
	assert.throws(() => renderTemplate(marker, record), { code: 'PDF_STUDIO_TEMPLATE_VALUE', ...(message && { message }) }, `${marker} ${JSON.stringify(record)}`);

const LINES = { lines: [1, 2, 3].map(() => ({ qty: 1, price: '0.335', active: true })) };

test('S20: round is exact and goes half away from zero', () => {
	for (const [marker, a, expected] of [
		['{{round($a, 2)}}', '1.005', '1.01'],
		['{{round($a, 2)}}', '-1.005', '-1.01'],
		['{{ round ( $a , 0 ) }}', '2.5', '3'],
		['{{round($a, 0)}}', '-2.5', '-3'],
		['{{round($a, 2)}}', '-0.004', '0'],
		['{{round($a, 2)}}', 2, '2'],
		['{{round($a, 20)}}', '12345678901234567890.000000000000000000005', '12345678901234567890.00000000000000000001'],
		['{{round(-$a, 1)}}', '0.25', '-0.3'],
		['{{round(round($a, 3), 2)}}', '1.0045', '1.01'],
		['{{(round($a, 1) * 3)}}', '0.25', '0.9'],
		// The cut of a quotient is removed before rounding.
		['{{round($a / 7 * 7, 2)}}', '0.005', '0.01'],
		['{{number round($a, 1) 2}}', '1.25', '1.30'],
		['{{money round($a, 0) "USD"}}', '1.5', '$2.00'],
		['{{#if round($a, 0) == 3}}y{{else}}n{{/if}}', '2.5', 'y'],
		['{{#if $a > 0 and round($a, 0) == 3}}y{{/if}}', '2.5', 'y'],
	]) assert.equal(print(marker, { a }), expected, `${marker} with ${a}`);
});

test('S20: round works per row, in totals, where and nested loops', () => {
	assert.equal(print('{{sum($lines, round(qty * price, 2))}} {{round(sum($lines, qty * price), 2)}}', LINES), '1.02 1.01');
	assert.equal(print('{{avg($lines, round(price, 1))}}|{{min($lines, round(price, 0))}}|{{max($lines, round(price, 2))}}', LINES), '0.3|0|0.34');
	assert.equal(print('{{count($lines where(round(price, 1) == 0.3))}}', LINES), '3');
	assert.equal(print('{{#each $lines where(round(price, 0) == 0)}}{{ (round(@item.price, 2)) }};{{/each}}', LINES), '0.34;0.34;0.34;');
});

test('S20: a field called round keeps working', () => {
	const record = { round: 4, list: [{ round: 2 }, { round: 1 }] };

	assert.equal(print('{{ $round }} {{#each $list sort(round) }}{{ @item.round }}{{/each}} {{sum($list where(round > 0), round)}} {{sum($list, round(round, 0))}}', record), '4 12 3 3');
});

test('S20: a missing or non-numeric operand is the calculation error', () => {
	for (const a of [null, '', 'x', true]) value('{{round($a, 2)}}', { a }, 'a calculation needs a number');
	value('{{round($a, 2)}}', {}, 'field not available');
	value('{{round(avg($l, x), 2)}}', { l: [] }, 'a calculation needs a number');
});

test('S20: missing or bad decimals and a misplaced round are syntax errors', () => {
	const decimals = 'round needs its decimals, from 0 to 20';

	for (const marker of ['{{round($a)}}', '{{round($a,)}}', '{{round($a, 21)}}', '{{round($a, -1)}}', '{{round($a, 1.5)}}', '{{round($a, $d)}}', '{{round($a, "2")}}', '{{round($a 2)}}']) {
		syntax(marker, decimals);
	}

	syntax('{{round $a 2}}', 'round is written round(calculation, decimals)');
	syntax('{{round($a, 2, 3)}}');
	syntax('{{round()}}');
	syntax('{{round($a, 2) x}}');
	syntax('{{sum($l, round(sum($l, x), 2))}}', 'a total cannot hold another total');
	syntax('<style>{{round($a, 2)}}</style>');
	syntax('{{date round($a, 2)}}', 'date cannot print a calculation');
});

test('S20: the cent example of docs/template-syntax.md renders as written', () => {
	const page = readFileSync(new URL('../../docs/template-syntax.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
	const [, template] = /### Rounding\n[\s\S]*?```html\n([\s\S]*?)\n```/.exec(page);
	const [, output] = /### Rounding\n[\s\S]*?```text\n([\s\S]*?)\n```/.exec(page);

	assert.equal(print(template, LINES), output);
});
