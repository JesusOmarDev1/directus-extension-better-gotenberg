import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { compileTemplate, renderTemplate, templateReads, validateTemplate } from '../../src/render/index.ts';

const holds = (condition, record = {}) =>
	renderTemplate(`{{#if ${condition}}}Y{{else}}N{{/if}}`, record) === 'Y';

/** Asserts each `[condition, record, expected]` row. */
const check = (rows) => {
	for (const [condition, record, expected] of rows) {
		assert.equal(holds(condition, record), expected, `${condition} with ${JSON.stringify(record)}`);
	}
};

test('S6: every operator compares numbers', () => {
	check([
		['$n == 2', { n: 2 }, true], ['$n != 2', { n: 2 }, false], ['$n > 1', { n: 2 }, true], ['$n > 2', { n: 2 }, false],
		['$n >= 2', { n: 2 }, true], ['$n < 3', { n: 2 }, true], ['$n < 2', { n: 2 }, false], ['$n <= 2', { n: 2 }, true],
		['$n>=2', { n: 2 }, true], ['$a < $b', { a: -3, b: -2 }, true], ['$n == 0', { n: -0 }, true],
	]);
});

test('S6: numeric strings compare numerically and exactly', () => {
	check([
		['$v == 5', { v: '5' }, true],
		['$v == "5"', { v: 5 }, true],
		['$v == "1250.5"', { v: '1250.50' }, true],
		['$v > 9', { v: '10' }, true],
		['$v > "9"', { v: '10' }, true],
		['$v == 12345678901234567890.01', { v: '12345678901234567890.02' }, false],
		['$v < 12345678901234567890.02', { v: '12345678901234567890.01' }, true],
		['$v > 0.1', { v: '0.10000000000000000001' }, true],
		['$v < -1.5', { v: '-1.50001' }, true],
		['$v > 0', { v: 1e-7 }, true],
		['$v == 1000000000000000000000', { v: 1e21 }, true],
	]);
});

test('S6: text compares exactly; ordering text compares as text, so ISO dates order', () => {
	check([
		['$s == "paid"', { s: 'paid' }, true],
		['$s == "Paid"', { s: 'paid' }, false],
		['$s == "paid "', { s: 'paid' }, false],
		['$d > "2024-01-31"', { d: '2024-02-01' }, true],
		['$d < "2024-01-31"', { d: '2024-02-01' }, false],
		['$a < $b', { a: '10', b: '9x' }, true],
		['$s > 5', { s: 'abc' }, false],
		['$s < 5', { s: 'abc' }, false],
		['$s == 0', { s: '' }, false],
	]);
});

test('S6: null equals only null and is never ordered', () => {
	check([
		['$v == null', { v: null }, true], ['$v != null', { v: null }, false], ['$v == null', { v: '' }, false],
		['$v == 0', { v: null }, false], ['$v == null', { v: { id: 1 } }, false], ['$v != null', { v: [] }, true],
		['$v > 0', { v: null }, false], ['$v <= 0', { v: null }, false], ['$v >= null', { v: null }, false],
	]);
});

test('S6: booleans equal only booleans and are never ordered', () => {
	check([
		['$v == true', { v: true }, true], ['$v == false', { v: false }, true], ['$v != true', { v: false }, true],
		['$v == "true"', { v: true }, false], ['$v == 1', { v: true }, false], ['$v > false', { v: true }, false],
	]);
});

test('S6: a list or object only compares with null', () => {
	for (const v of [[], { id: 1 }]) {
		assert.throws(() => holds('$v == 1', { v }), { code: 'PDF_STUDIO_TEMPLATE_VALUE' });
	}
});

test('S6: quotes keep operators, keywords and braces; either quote kind works', () => {
	check([
		['$s == "a and b > c }} d"', { s: 'a and b > c }} d' }, true],
		["$s == 'say \"hi\"'", { s: 'say "hi"' }, true],
		['$s == "O\'Brien"', { s: "O'Brien" }, true],
		['$s == "}}" or $s == "x"', { s: 'x' }, true],
		['$s == ""', { s: '' }, true],
	]);
});

test('S6: operators and quotes stored as HTML entities are read as written', () => {
	check([
		['$n &gt; 1', { n: 2 }, true], ['$n &lt;= 1', { n: 2 }, false], ['$n&gt;=2', { n: 2 }, true],
		['$s == &quot;A &amp; }}&quot;', { s: 'A & }}' }, true], ['$s != &#39;x&#39;', { s: 'x' }, false],
	]);
});

test('S6: and binds tighter than or', () => {
	check([
		['$a or $b and $c', { a: true, b: false, c: false }, true],
		['$a and $b or $c', { a: false, b: false, c: true }, true],
		['$a and $b or $c', { a: true, b: false, c: false }, false],
		['$s == "paid" and $t > 0', { s: 'paid', t: '1.00' }, true],
		['$s == "paid" and $t > 0', { s: 'paid', t: '0.00' }, false],
	]);
});

test('S6: a bare path keeps the presence rule inside and/or', () => {
	check([
		['$a and $b', { a: 0, b: ' ' }, false],
		['$a or $b', { a: [], b: 0 }, true],
	]);
});

test('S6: evaluation stops early, and an evaluated missing field is an error', () => {
	check([
		['$c and $c.name == "x"', { c: null }, false],
		['$a or $missing', { a: true }, true],
	]);

	for (const condition of ['$missing == null', '$missing != 1', '$a and $missing', '$c.name == "x" or $a']) {
		assert.throws(() => holds(condition, { a: true, c: null }), { code: 'PDF_STUDIO_TEMPLATE_VALUE' }, condition);
	}
});

test('S6: @item paths are operands inside a loop', () => {
	assert.equal(
		renderTemplate('{{#each $lines}}{{#if @item.qty > $min and @item.name != "b"}}{{ @item.name }}{{/if}}{{/each}}', {
			min: 1,
			lines: [{ name: 'a', qty: 2 }, { name: 'b', qty: 3 }, { name: 'c', qty: 1 }],
		}),
		'a',
	);
});

test('S6: structural mistakes are rejected before any record is read', () => {
	const conditions = [
		'$a ==', '== 1', '$a = 1', '$a === 1', '$a == 1 == 2', '$a and', 'and $a', '$a or or $b', '$a $b', '$a && $b',
		'($a)  == 1', '$a + 1 > 2', '$a == paid', '$a == 1e3', '$a == "x', "$a == 'x", '"x"', 'true', '1 and $a',
		'$a or true == ', 'false or $a ==', '@item.x == 1', '$a == @item.x',
	];

	for (const condition of conditions) {
		assert.throws(() => validateTemplate(`{{#if ${condition}}}x{{/if}}`), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX' }, condition);
	}
});

test('S7: an unknown marker in a condition is named by its whole marker', () => {
	assert.throws(
		() => validateTemplate('<p>\n{{#if $secret == oops}}x{{/if}}'),
		(error) => error.line === 2 && error.column === 1 && error.message === 'unknown marker "#if $secret == oops"',
	);
});

test('S6: every path of a condition is part of the record reads', () => {
	const { paths } = templateReads([
		compileTemplate('{{#each $lines}}{{#if @item.a.b == $c.d and $e or 1 < $f}}x{{/if}}{{/each}}'),
	]);

	assert.deepEqual(paths.map((path) => path.join('.')), ['lines', 'lines.a.b', 'c.d', 'e', 'f']);
});

const DOCUMENTED = [
	'{{#if $status == "paid"}}Paid{{/if}}',
	'{{#if $status == "paid" and $total > 0}}Paid {{ $total }}{{else}}Pending{{/if}}',
	"{{#each $lines}}{{#if @item.quantity >= 10 or @item.product == 'Gift'}}{{ @item.product }};{{/if}}{{/each}}",
	'{{#if $customer != null and $customer.name != ""}}{{ $customer.name }}{{/if}}',
];

test('S6: the comparisons of the syntax page render as published', () => {
	const page = readFileSync(new URL('../../docs/template-syntax.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
	const record = {
		status: 'paid',
		total: '10.50',
		customer: null,
		lines: [{ quantity: 12, product: 'Pen' }, { quantity: 1, product: 'Gift' }, { quantity: 1, product: 'Ink' }],
	};

	for (const example of DOCUMENTED) assert.ok(page.includes(example), example);
	assert.deepEqual(DOCUMENTED.map((example) => renderTemplate(example, record)), ['Paid', 'Paid 10.50', 'Pen;Gift;', '']);
});
