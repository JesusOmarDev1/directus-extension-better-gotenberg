import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { compileTemplate, renderCompiledTemplate, renderTemplate, templateReads, validateTemplate } from '../../src/render/index.ts';

const render = (source, record = {}) => renderTemplate(source, record);
const value = (expression, record) => render(`{{ (${expression}) }}`, record);
const syntax = (source, message) =>
	assert.throws(() => validateTemplate(source), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX', ...(message && { message }) }, source);
const unusable = (source, record, message) =>
	assert.throws(() => render(source, record), { code: 'PDF_STUDIO_TEMPLATE_VALUE', ...(message && { message }) }, source);

const LINES = [
	{ qty: 2, price: '10.50', product: { weight: '1.5' }, sum: 1, count: 4 },
	{ qty: 3, price: '0.10', product: { weight: '2' }, sum: 2, count: 5 },
];

test('S9: precedence, left associativity, unary minus and parentheses', () => {
	const rows = [
		['1 + 2 * 3', '7'], ['(1 + 2) * 3', '9'], ['10 - 4 - 3', '3'], ['100 / 10 / 5', '2'], ['2 * 6 / 4', '3'],
		['-2 * 3', '-6'], ['- (1 + 2)', '-3'], ['5 - -2', '7'], ['-$a + 1', '-4'], ['$a * 0', '0'], ['-$z', '0'],
	];

	for (const [expression, expected] of rows) assert.equal(value(expression, { a: 5, z: 0 }), expected, expression);
});

test('S9: decimals stay exact and nothing rounds before printing', () => {
	assert.equal(value('$a + $b', { a: '0.1', b: 0.2 }), '0.3');
	assert.equal(value('$a * $a', { a: '12345678901234567890.01' }), String(1234567890123456789001n ** 2n).replace(/(\d{4})$/, '.$1'));
});

test('S9: division keeps enough digits that money does not misround', () => {
	assert.equal(value('1 / 3'), '0.33333333333333333333');
	assert.equal(value('2 / 3'), '0.66666666666666666667');
	for (const divisor of [3, 7, 11, 13]) assert.equal(value(`0.005 / ${divisor} * ${divisor}`), '0.005', String(divisor));
	assert.equal(render('{{money (0.005 / 7 * 7) "USD"}}'), '$0.01');
	assert.equal(render('{{number (-0.005 / 7 * 7) 2}}'), '-0.01');
	assert.equal(render('{{money (2.675 * 1) "USD"}}'), '$2.68');
	assert.equal(render('{{#if (1 / 3 * 3) == 1}}y{{/if}}'), 'y');
});

test('S9: a hyphen belongs to a field name; operators need spaces', () => {
	assert.equal(render('{{ $unit-price }}', { 'unit-price': 4 }), '4');
	assert.equal(value('$unit-price * 2', { 'unit-price': 4 }), '8');
	assert.equal(value('$a - $b', { a: 9, b: 4 }), '5');

	for (const expression of ['$a-$b', '$a+1', '$a*2', '$a/2', '$a +1', '$a+ 1', '$a -1', '1*2', '($a + 1)* 2']) {
		syntax(`{{ (${expression}) }}`, /spaces around/);
	}
});

test('S9: malformed calculations are rejected before any record is read', () => {
	const sources = [
		'{{ () }}', '{{ ($a) }}', '{{ (($a)) }}', '{{ (1 + ) }}', '{{ (1 + 2 }}', '{{ (1 + 2)) }}', '{{ (1 2) }}', '{{ (a + 1) }}',
		'{{ ("1" + 1) }}', '{{ (1 % 2) }}', '{{ (1e3 + 1) }}', '{{ (1 ** 2) }}', '{{ (1 == 1) }}', '{{ (1 + 2) + 3 }}',
		'{{sum($lines)}}', '{{sum($lines, )}}', '{{sum(lines, qty)}}', '{{count($lines, qty)}}', '{{sum($lines, sum(taxes, rate))}}',
		'{{sum($lines, "qty")}}', '{{total($lines, qty)}}', '{{sum $lines}}', '{{count $lines 2}}', '{{count "x"}}',
		'{{date (1 + 1)}}', '{{datetime sum($l, a)}}', '{{money sum($l, a) * 2 "MXN"}}', '{{sum(@item.lines, qty)}}',
		'{{#if ($a + 1)}}x{{/if}}', '{{#if count($a)}}x{{/if}}', '{{#if ($a == 1) and $b}}x{{/if}}',
	];

	for (const source of sources) syntax(source);
});

test('S9: parentheses and operations are bounded', () => {
	const nested = (depth) => `{{ ${'('.repeat(depth)}1 + 1${')'.repeat(depth)} }}`;
	const chain = (operators) => `{{ (1${' + 1'.repeat(operators)}) }}`;

	assert.equal(render(nested(20)), '2');
	syntax(nested(21), /20 levels/);
	syntax(nested(100000), /20 levels/);
	assert.equal(render(chain(100)), '101');
	syntax(chain(101), /100 operations/);
	syntax(`{{ (${'- '.repeat(100000)}1) }}`, /100 operations/);
});

test('S9: results and operands are bounded to 1000 digits', () => {
	const big = '9'.repeat(600);

	unusable('{{ ($a * $a) }}', { a: big }, /1000 digits/);
	unusable('{{ ($a + 1) }}', { a: '1'.repeat(1001) }, /1000 digits/);
	unusable('{{ ($a * $a) }}', { a: '0.' + '0'.repeat(600) + '1' }, /1000 digits/);
});

test('S9: unusable operands are value errors, never Infinity, NaN or 0', () => {
	for (const a of [null, '', 'abc', ' 1', '1e3', true, [], {}, NaN, Infinity]) {
		unusable('{{ ($a + 1) }}', { a });
	}

	unusable('{{ (1 / $a) }}', { a: 0 }, /division by zero/);
	unusable('{{ (0 / $a) }}', { a: '0.00' }, /division by zero/);
	unusable('{{ ($missing + 1) }}', {}, /field not available/);
});

test('S9: totals over a list', () => {
	const record = { lines: LINES, rate: '2' };
	const rows = [
		['{{sum($lines, qty * price)}}', '21.3'], ['{{avg($lines, qty)}}', '2.5'], ['{{min($lines, price)}}', '0.1'],
		['{{max($lines, price)}}', '10.5'], ['{{count($lines)}}', '2'], ['{{count $lines}}', '2'],
		['{{sum($lines, product.weight)}}', '3.5'], ['{{sum($lines, sum + count)}}', '12'],
		['{{sum($lines, qty * $rate)}}', '10'], ['{{ (sum($lines, qty) * 2) }}', '10'],
		['{{money sum($lines, qty * price) "MXN"}}', 'MX$21.30'], ['{{number (count($lines) + 1) 1}}', '3.0'],
		['{{percent avg($lines, price)}}', '530%'],
	];

	for (const [source, expected] of rows) assert.equal(render(source, record), expected, source);
});

test('S9: an empty list gives 0 for sum and count, nothing for avg, min and max', () => {
	const record = { lines: [] };

	assert.equal(render('{{sum($lines, qty)}}/{{count $lines}}', record), '0/0');
	assert.equal(render('[{{avg($lines, qty)}}{{money min($lines, qty) "MXN"}}{{number max($lines, qty) 2}}]', record), '[]');
	assert.equal(render('{{#if avg($lines, qty) == null}}y{{/if}}{{#if max($lines, qty) > 0}}n{{/if}}', record), 'y');
	unusable('{{ (avg($lines, qty) * 2) }}', record);
});

test('S9: a row that cannot be calculated is named by its position', () => {
	const lines = [{ qty: 1 }, { qty: null }];

	unusable('{{sum($lines, qty)}}', { lines }, /row 2/);
	unusable('{{max($lines, qty * 2)}}', { lines }, /row 2/);
	unusable('{{sum($lines, qty)}}', { lines: [{ qty: 1 }, {}] }, /field not available in row 2/);
	unusable('{{sum($lines, qty)}}', { lines: [7] }, /row 1/);
	unusable('{{sum($lines, 1 / qty)}}', { lines: [{ qty: 0 }] }, /division by zero in row 1/);
});

test('S9: a total needs a list that the record carries', () => {
	for (const lines of [null, 3, 'a', { qty: 1 }]) {
		unusable('{{count $lines}}', { lines }, /expects a list/);
		unusable('{{sum($lines, qty)}}', { lines }, /expects a list/);
	}

	// What a list hidden from the user looks like.
	unusable('{{count $lines}}', {}, /field not available/);
});

test('S9: @item is an operand, and totals work over @item lists inside a loop', () => {
	const orders = [{ n: 'a', lines: [{ qty: 1 }, { qty: 2 }], f: 10 }, { n: 'b', lines: [], f: 1 }];

	assert.equal(
		render('{{#each $orders}}{{ @item.n }}:{{sum(@item.lines, qty * @item.f)}}/{{count @item.lines}}/{{ (@item.f * 2) }};{{/each}}', { orders }),
		'a:30/2/20;b:0/0/2;',
	);
});

test('S9: calculations in conditions, with entities as an HTML editor stores them', () => {
	const record = { a: 60, b: '50', lines: LINES, s: 'a&nbsp;b' };
	const holds = (condition) => render(`{{#if ${condition}}}Y{{else}}N{{/if}}`, record) === 'Y';

	for (const condition of [
		'($a + $b) > 100', '($a + $b)&gt;100', '100 &lt; ($a + $b)', '(&nbsp;$a&nbsp;+&nbsp;$b&nbsp;) &gt;= 110',
		'sum($lines, qty * price) == 21.30', 'count($lines) == 2 and ($a - $b) == 10', '$a&nbsp;==&nbsp;60',
		'$s == "a&nbsp;b"', '$s == &quot;a&nbsp;b&quot;', '($a * 1) != "x"', '(-$a) == -60',
	]) {
		assert.equal(holds(condition), true, condition);
	}

	assert.equal(holds('($a + $b) == true'), false);
	assert.equal(holds('($a + $b) > "2"'), true);
	assert.equal(holds('($a + $b) > "z"'), false);
	assert.equal(render('{{ (&nbsp;$a&nbsp;+&nbsp;1&nbsp;) }}', record), '61');
	assert.equal(render('{{number ($a&nbsp;+ 1)&nbsp;0}}', record), '61');
});

test('S9: calculations are refused in <style> and attributes, and escaped as text', () => {
	for (const source of ['{{ (1 + 1) }}', '{{sum($l, a)}}', '{{count $l}}']) {
		syntax(`<style>a{width:${source}}</style>`, /<style>/);
		syntax(`<a title="${source}">x</a>`, /attributes/);
	}

	assert.equal(renderTemplate('{{ (1 + 1) }}', {}, { plain: true }), '2');
});

test('S9: field names with calculation characters keep printing outside calculations', () => {
	assert.equal(render('{{ $a+b }}{{ $sum(x) }}{{#if $count(y) == 1}}y{{/if}}', { 'a+b': 1, 'sum(x)': 2, 'count(y)': 1 }), '12y');
});

test('S9: every path of a calculation is read, and totalled lists are read whole', () => {
	const { paths, lists } = templateReads([compileTemplate(
		'{{ ($a.b + 1) }}{{money sum($lines, qty * product.price + $r) "MXN"}}{{#if count($c.d) > ($e * 1)}}x{{/if}}' +
		'{{#each $orders}}{{avg(@item.items, n * @item.f)}}{{/each}}',
	)]);

	assert.deepEqual(paths.map((path) => path.join('.')).sort(), [
		'a.b', 'c.d', 'e', 'lines', 'lines.product.price', 'lines.qty', 'orders', 'orders.f', 'orders.items',
		'orders.items.n', 'r',
	]);
	assert.deepEqual(lists.map((path) => path.join('.')).sort(), ['c.d', 'lines', 'orders', 'orders.items']);
});

const DOCUMENTED = [
	'{{money (@item.qty * @item.price) "MXN"}}',
	'{{number ($a + $b) 2}}',
	'{{#if ($a + $b) > 100}}large{{/if}}',
	'{{money sum($lines, qty * price) "MXN"}}',
	'{{count $lines}}',
	'{{avg($lines, qty)}} {{min($lines, price)}} {{max($lines, price)}}',
	'{{ ($a - $b) }}',
];

test('S9: the calculations of the syntax page render as published', () => {
	const page = readFileSync(new URL('../../docs/template-syntax.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
	const record = { a: '80', b: '40.5', lines: [{ qty: 2, price: '10.50' }, { qty: 3, price: '0.10' }] };
	const examples = DOCUMENTED.map((example) =>
		example.includes('@item') ? `{{#each $lines}}${example};{{/each}}` : example);

	for (const example of DOCUMENTED) assert.ok(page.includes(example), example);
	assert.deepEqual(examples.map((example) => render(example, record)), [
		'MX$21.00;MX$0.30;', '120.50', 'large', 'MX$21.30', '2', '2.5 0.1 10.5', '39.5',
	]);
});

test('S9: a total that reads nothing from the row is read once per render, not once per row', () => {
	let reads = 0;
	const lines = Array.from({ length: 50 }, () => ({ get total() { reads += 1; return 2; } }));

	for (const [template, row] of [
		['{{#each $lines}}{{percent (@item.total / sum($lines, total))}};{{/each}}', '2%;'],
		['{{#each $lines}}{{#if @item.total < sum($lines, total)}}y{{/if}}{{/each}}', 'y'],
	]) {
		reads = 0;
		assert.equal(render(template, { lines }), row.repeat(50), template);
		assert.equal(reads, 150, `${template}: two reads of each @item.total and one total over 50 rows`);
	}
});

test('S9: a total that reads @item, or a list of the row, is computed for each row', () => {
	const record = {
		lines: [
			{ n: 1, rate: 2, min: 0, children: [{ n: 1 }, { n: 2 }] },
			{ n: 3, rate: 10, min: 2, children: [{ n: 5 }] },
		],
	};
	const rows = [
		['sum(@item.children, n)', '3;5;'],
		['sum($lines, n * @item.rate)', '8;40;'],
		['sum($lines, -round(n * @item.rate, 0))', '-8;-40;'],
		['count($lines where(n > @item.min))', '2;1;'],
		['sum($lines where((n + @item.min) > 3), n)', '0;3;'],
		['sum($lines where(n > 0 and n > @item.min), n)', '4;3;'],
	];

	for (const [total, expected] of rows) {
		assert.equal(render(`{{#each $lines}}{{ (${total}) }};{{/each}}`, record), expected, total);
	}
});

test('S9: two renders of one compiled template do not share totals', () => {
	const nodes = compileTemplate('{{ (sum($lines, n)) }}');
	const lines = [{ n: 1 }];

	assert.equal(renderCompiledTemplate(nodes, { lines }), '1');
	lines[0].n = 7;
	assert.equal(renderCompiledTemplate(nodes, { lines }), '7');
});
