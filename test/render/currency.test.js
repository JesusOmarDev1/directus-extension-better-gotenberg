import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ACTIVE_ROW, renderTemplate, templateReads, compileTemplate, validateTemplate } from '../../src/render/index.ts';

const print = (marker, record, options) => renderTemplate(marker, record, options).replace(/[\u00a0\u202f]/g, ' ');
const reads = (marker) => templateReads([compileTemplate(marker)]).paths.map((path) => path.join('.')).sort();

test('S21: the currency comes from a field, a relation, a loop row or a quoted code', () => {
	const record = { total: '1.5', currency: 'MXN', customer: { currency: 'USD' }, lines: [{ amount: 2, currency: 'JPY' }] };

	assert.equal(print('{{money $total $currency}}', record), 'MX$1.50');
	assert.equal(print('{{money $total $customer.currency}}', record), '$1.50');
	assert.equal(print('{{#each $lines}}{{money @item.amount @item.currency}} {{money @item.amount $currency}}{{/each}}', record), '¥2 MX$2.00');
	assert.equal(print('{{money $total "USD"}}', record), '$1.50');
});

test('S21: the amount may be a calculation or a total', () => {
	const record = { a: 2, b: '3', currency: 'USD', lines: [{ quantity: 1, unit_price: '0.335' }, { quantity: 1, unit_price: '0.335' }] };

	assert.equal(print('{{money sum($lines, round(quantity * unit_price, 2)) $currency}}', record), '$0.68');
	assert.equal(print('{{money ($a * $b) $currency}}', record), '$6.00');
	assert.equal(print('{{money round($a / $b, 2) $currency}}', record), '$0.67');
});

test('S21: a translated currency reads the active row', () => {
	const translations = Object.defineProperty([{ currency: 'USD' }], ACTIVE_ROW, { value: () => ({ currency: 'USD' }) });

	assert.equal(print('{{money $total $translations.currency}}', { total: 1, translations }), '$1.00');
});

test('S21: an unusable code is a neutral value error, never another currency', () => {
	const message = 'money needs a usable currency code';
	const refused = (record) =>
		assert.throws(() => renderTemplate('{{money $total $currency}}', record), { code: 'PDF_STUDIO_TEMPLATE_VALUE', message }, JSON.stringify(record));

	// Lower case and spaces are refused too: the same rule as a quoted code.
	for (const currency of [null, '', 'mxn', ' MXN', 'MXN ', 'MX', 'ZZZ', '<b>', 5, ['MXN'], { code: 'MXN' }]) {
		refused({ total: 1, currency });
		refused({ total: null, currency });
	}

	assert.throws(() => renderTemplate('{{money $total $currency}}', { total: 1 }), { code: 'PDF_STUDIO_TEMPLATE_VALUE', message: 'field not available' });
	assert.equal(print('{{money $total $currency}}', { total: null, currency: 'MXN' }), '');
});

test('S21: templateReads asks for the currency field', () => {
	assert.deepEqual(reads('{{money $total $customer.currency}}'), ['customer.currency', 'total']);
	assert.deepEqual(reads('{{#each $lines}}{{money @item.amount @item.currency}}{{/each}}'), ['lines', 'lines.amount', 'lines.currency']);
	assert.deepEqual(reads('{{money sum($lines, round(q * p, 2)) $currency}}'), ['currency', 'lines', 'lines.p', 'lines.q']);
});

test('S21: anything but a quoted code or a field is a syntax error', () => {
	for (const marker of ['{{money $total}}', '{{money $total MXN}}', '{{money $total "mxn"}}', '{{money $total "$currency"}}', '{{money $total $}}', '{{money $total @item.currency}}', '{{money $a * $b $currency}}', '{{money $total$currency}}', '{{money $total $currency $x}}']) {
		assert.throws(() => validateTemplate(marker), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX' }, marker);
	}
});

test('S21: the per-record currency example of docs/template-syntax.md renders as written', () => {
	const page = readFileSync(new URL('../../docs/template-syntax.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
	const [, template] = /### Currency per record\n[\s\S]*?```html\n([\s\S]*?)\n```/.exec(page);
	const [, output] = /### Currency per record\n[\s\S]*?```text\n([\s\S]*?)\n```/.exec(page);
	const record = { total: '1250.50', currency: 'MXN', customer: { currency: 'USD' }, lines: [{ quantity: 2, unit_price: '10', currency: 'JPY' }] };

	assert.equal(print(template, record), output);
});
