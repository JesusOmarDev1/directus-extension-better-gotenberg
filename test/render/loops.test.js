import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { renderTemplate, validateTemplate } from '../../src/render/index.ts';

const render = (source, record = {}, options) => renderTemplate(source, record, options);
const syntax = (source, message) =>
	assert.throws(() => validateTemplate(source), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX', ...(message && { message }) }, source);
const unusable = (source, record, message) =>
	assert.throws(() => render(source, record), { code: 'PDF_STUDIO_TEMPLATE_VALUE', ...(message && { message }) }, source);

/** The names a loop with these options prints, in order. */
const names = (options, lines, record = {}, settings) =>
	render(`{{#each $lines ${options}}}{{ @item.name }};{{/each}}`, { ...record, lines }, settings);

const LINES = [
	{ name: 'b', amount: '9', active: true, category: 'x', product: { active: true, name: 'Zed' } },
	{ name: 'a', amount: '10.5', active: false, category: 'y', product: null },
	{ name: 'c', amount: '9.00', active: true, category: 'y', product: { active: false, name: 'Ant' } },
];

test('S10: where keeps the rows whose bare fields pass the condition', () => {
	const rows = [
		['where(active == true)', 'b;c;'],
		['where(active)', 'b;c;'],
		['where(active == false or amount > 9)', 'a;'],
		['where(active and category == "y")', 'c;'],
		['where((amount * 2) > 18)', 'a;'],
		['where ((amount + 1) == 10 and active)', 'b;c;'],
	];

	for (const [options, expected] of rows) assert.equal(names(options, LINES), expected, options);
});

test('S10: where reads $path from the record and @item from the outer loop', () => {
	assert.equal(names('where(category == $category)', LINES, { category: 'y' }), 'a;c;');

	const record = { groups: [{ id: 'x', lines: LINES }, { id: 'y', lines: LINES }] };

	assert.equal(
		render('{{#each $groups}}{{ @item.id }}:{{#each @item.lines where(category == @item.id)}}{{ @item.name }}{{/each}};{{/each}}', record),
		'x:b;y:ac;',
	);
});

test('S10: entities and strings holding ) or }} are read inside where', () => {
	const lines = [{ name: ')}}', amount: 2 }, { name: 'n', amount: 1 }];

	assert.equal(names('where(name == ")}}")', lines), ')}};');
	assert.equal(names("where(name == ')}}') sort(name)", lines), ')}};');
	assert.equal(names('where(name == &quot;)}}&quot;)', lines), ')}};');
	assert.equal(names('where(amount &gt; 1)', lines), ')}};');
	assert.equal(render('{{count($lines where(name == ")}}"))}}', { lines }), '1');
	assert.equal(render('{{sum($lines where(name == ")}}"), amount)}}', { lines }), '2');
});

test('S10: a hyphen inside a name belongs to the field', () => {
	const lines = [{ name: 'a', 'unit-price': 2 }, { name: 'b', 'unit-price': 3 }];

	assert.equal(names('where(unit-price > 1) sort(-unit-price)', lines), 'b;a;');
});

test('S10: a missing field errors, and a null relation is guarded by short-circuit', () => {
	unusable('{{#each $lines where(missing == 1)}}{{/each}}', { lines: LINES }, /not available/);
	unusable('{{#each $lines where(product.active == true)}}{{/each}}', { lines: LINES }, /not available/);
	unusable('{{#each $lines sort(product.name)}}{{/each}}', { lines: LINES }, /not available/);
	unusable('{{#each $lines sort(amount, missing)}}{{/each}}', { lines: LINES }, /not available/);
	assert.equal(names('where(product and product.active == true)', LINES), 'b;');
});

test('S10: rows that are bare keys cannot be filtered or sorted by name', () => {
	unusable('{{#each $lines where(active)}}{{/each}}', { lines: [1, 2] }, /not available/);
	unusable('{{#each $lines sort(name)}}{{/each}}', { lines: ['a'] }, /not available/);
});

test('S10: sort takes several fields, - descends, ties keep the record order', () => {
	assert.equal(names('sort(amount)', LINES), 'b;c;a;');
	assert.equal(names('sort(-amount)', LINES), 'a;b;c;');
	assert.equal(names('sort(-amount, -name)', LINES), 'a;c;b;');
	assert.equal(names('sort(category, name)', LINES), 'b;a;c;');
});

test('S10: numeric strings compare as exact decimals', () => {
	const lines = [{ name: 'a', v: '12345678901234567890.2' }, { name: 'b', v: '12345678901234567890.1' }, { name: 'c', v: 9 }];

	assert.equal(names('sort(v)', lines), 'c;b;a;');
});

test('S10: empty values are last in both directions', () => {
	const lines = [{ name: 'n', v: null }, { name: 'two', v: 2 }, { name: 'e', v: '' }, { name: 'one', v: 1 }, { name: 's', v: '  ' }];

	assert.equal(names('sort(v)', lines), 'one;two;n;e;s;');
	assert.equal(names('sort(-v)', lines), 'two;one;n;e;s;');
});

test('S10: mixed types order as numbers, text, booleans; ISO dates are text', () => {
	const lines = [true, 'b', '10', false, '2026-01-02', 2, '2025-12-31'].map((v) => ({ name: String(v), v }));

	assert.equal(names('sort(v)', lines), '2;10;2025-12-31;2026-01-02;b;false;true;');
	assert.equal(names('sort(-v)', lines), 'true;false;b;2026-01-02;2025-12-31;10;2;');
});

test('S10: a list, an object or a non-finite number cannot be a sort value', () => {
	for (const v of [[], {}, NaN, Infinity]) unusable('{{#each $lines sort(v)}}{{/each}}', { lines: [{ v }] }, /sort/);
});

test('S10: text sorts in the document language', () => {
	const lines = ['z', 'ö', 'o'].map((name) => ({ name }));

	assert.equal(names('sort(name)', lines, {}, { locale: 'de' }), 'o;ö;z;');
	assert.equal(names('sort(name)', lines, {}, { locale: 'sv' }), 'o;z;ö;');
});

test('S10: the record is never reordered and can be looped again', () => {
	const lines = structuredClone(LINES);
	const source = '{{#each $lines where(active) sort(-name)}}{{ @item.name }}{{/each}}|{{#each $lines where(category == "y")}}{{ @item.name }}{{/each}}|{{#each $lines}}{{ @item.name }}{{/each}}';

	assert.equal(render(source, { lines }), 'cb|ac|bac');
	assert.deepEqual(lines, LINES);
});

test('S10: options combine in any order and padTo counts the filtered rows', () => {
	const expected = '[c][b][-]';

	for (const options of [
		'where(active) sort(-name) padTo=3',
		'padTo=3 sort(-name) where(active)',
		'sort(-name) padTo=3 where(active)',
	]) {
		assert.equal(render(`{{#each $lines ${options}}}[{{ @item.name }}]{{blank}}[-]{{/each}}`, { lines: LINES }), expected, options);
	}
});

test('S10: else renders when nothing passes the filter, before the padding', () => {
	assert.equal(render('{{#each $lines where(amount > 100)}}x{{else}}none{{/each}}', { lines: LINES }), 'none');
	assert.equal(
		render('{{#each $lines where(amount > 100) padTo=2}}x{{blank}}-{{else}}none{{/each}}', { lines: LINES }),
		'none--',
	);
});

test('S10: the nested row cap counts only the rows that pass', () => {
	const inner = Array.from({ length: 100_001 }, (_, index) => ({ n: index }));
	const record = { outer: [{}], inner };

	assert.equal(render('{{#each $outer}}{{#each $inner where(n < 2)}}x{{/each}}{{/each}}', record), 'xx');
	unusable('{{#each $outer}}{{#each $inner where(n >= 0)}}x{{/each}}{{/each}}', record, /100000/);
});

test('S10: totals accept a filter', () => {
	const record = { lines: LINES, category: 'y' };
	const rows = [
		['{{sum($lines where(active == true), amount)}}', '18'],
		['{{count($lines where(active == true))}}', '2'],
		['{{avg($lines where(category == $category), amount)}}', '9.75'],
		['{{min($lines where(active), amount)}}|{{max($lines where(active), amount)}}', '9|9'],
		['{{sum($lines where((amount * 1) > 100), amount)}} {{count($lines where(amount > 100))}} [{{avg($lines where(amount > 100), amount)}}]', '0 0 []'],
		['{{money sum($lines where(active), amount * 2) "USD"}}', '$36.00'],
		['{{#if count($lines where(active)) == 2}}y{{/if}}', 'y'],
		['{{ (count($lines)) }} {{ ((sum($lines, amount))) }}', '3 28.5'],
	];

	for (const [source, expected] of rows) assert.equal(render(source, record), expected, source);

	assert.equal(
		render('{{#each $groups}}{{count(@item.lines where(category == @item.id))}};{{/each}}', { groups: [{ id: 'y', lines: LINES }] }),
		'2;',
	);
	unusable('{{sum($lines where(active), amount)}}', { lines: [{ active: false }, { active: true, amount: null }] }, /row 2/);
	unusable('{{count($lines where(missing))}}', record, /not available/);
});

test('S10: bare keywords are not field names', () => {
	syntax('{{#each $l where(and)}}{{/each}}');
	syntax('{{#each $l where(or == 1)}}{{/each}}');
	syntax('{{#each $l where(true)}}{{/each}}');
	assert.equal(render('{{#each $l where(true == true)}}x{{/each}}', { l: [{}] }), 'x');
});

test('S10: malformed options are rejected before any record is read', () => {
	for (const options of [
		'where()', 'sort()', 'where(a) where(b)', 'sort(a) sort(b)', 'where(a', 'sort(a', 'where(a)sort(b)', 'where(a))',
		'where', 'sort a', 'filter(a)', 'where(a == ")', 'where(a ==)', 'where((a))', 'where((sum($x, q)) > 1)', 'where(sum($x, q) > 1)',
		'where(-a == 1)', 'where(a..b)', 'where(@item.a)', 'sort(a,)', 'sort(a b)', 'sort($a)', 'sort(@item.a)', 'sort(--a)',
		'sort(a.)', 'sort("a")', 'sort(a) padTo=1',
	]) {
		syntax(`{{#each $lines ${options}}}{{/each}}`);
	}

	syntax('{{#each $lines where(a) where(b)}}{{/each}}', /duplicate where/);
	syntax('{{#each $lines sort(a) sort(b)}}{{/each}}', /duplicate sort/);

	for (const source of [
		'{{sum($lines where(), q)}}', '{{sum($lines sort(q), q)}}', '{{count($lines where(a) where(b))}}',
		'{{sum($lines where(a) q)}}', '{{count $lines where(a)}}', '{{#if $a where(b)}}x{{/if}}',
	]) {
		syntax(source);
	}
});

test('S10: the documented filter and sort forms render what the page says', () => {
	const lines = [
		{ name: 'b', category: 'x', amount: '9', active: true, product: { name: 'Zed', active: true } },
		{ name: 'a', category: 'y', amount: '10.50', active: false, product: null },
		{ name: 'c', category: 'y', amount: '9.00', active: true, product: { name: 'Ant', active: false } },
	];
	const page = readFileSync(new URL('../../docs/template-syntax.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
	const section = page.slice(page.indexOf('### Filtering and sorting'));
	const [, template] = /```html\n([\s\S]*?)```/.exec(section);
	const [, printed] = /```text\n([\s\S]*?)```/.exec(section);

	assert.equal(render(template, { category: 'y', lines, groups: [{ id: 'y', lines }] }), printed);
});
