import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate, TemplateError } from '../../src/render/index.ts';

test('S1: #each repeats the body for every related item', () => {
	const template = '{{#each $lines}}[{{ @item.product }}]{{/each}}';

	assert.equal(renderTemplate(template, { lines: [{ product: 'A' }, { product: 'B' }] }), '[A][B]');
});

test('S1: #each else renders once when there are no items', () => {
	const template = '{{#each $lines}}[{{ @item.n }}]{{else}}empty{{/each}}';

	assert.equal(renderTemplate(template, { lines: [] }), 'empty');
	assert.equal(renderTemplate(template, { lines: [{ n: 1 }] }), '[1]');
});

test('S3: unscoped $field keeps reading the root record inside #each', () => {
	const template = '{{#each $lines}}{{ $number }}:{{ @item.product }};{{/each}}';

	assert.equal(
		renderTemplate(template, { number: 'OS-104', lines: [{ product: 'A' }, { product: 'B' }] }),
		'OS-104:A;OS-104:B;',
	);
});

test('S3: a nested #if inside #each still sees @item and the root record', () => {
	const template = '{{#each $lines}}{{#if @item.active}}{{ $number }}/{{ @item.product }}{{/if}}{{/each}}';

	assert.equal(
		renderTemplate(template, { number: 'OS-104', lines: [{ product: 'A', active: true }] }),
		'OS-104/A',
	);
});

test('S1: @item outside a loop is rejected', () => {
	assert.throws(() => validateTemplate('<p>{{ @item.name }}</p>'), /@item outside a loop/);
});

test('S3: @item is rejected in the else branch', () => {
	assert.throws(
		() => validateTemplate('{{#each $lines}}x{{else}}{{ @item.n }}{{/each}}'),
		/@item is not available in the else branch/,
	);
});

test('S2: @item is rejected in the blank branch', () => {
	assert.throws(
		() => validateTemplate('{{#each $lines padTo=2}}x{{blank}}{{ @item.n }}{{/each}}'),
		/@item is not available in the blank branch/,
	);
});

test('S4: one nested loop renders, and @item is the innermost element', () => {
	const template = '{{#each $lines}}{{ @item.name }}:{{#each @item.taxes}}{{ @item.rate }},{{/each}}{{ @item.name }};{{/each}}';
	const record = { lines: [{ name: 'A', taxes: [{ rate: 1 }, { rate: 2 }] }, { name: 'B', taxes: [] }] };

	assert.equal(renderTemplate(template, record), 'A:1,2,A;B:B;');
});

test('S4: padTo, blank and else apply to each loop', () => {
	const template = '{{#each $lines padTo=2}}[{{#each @item.taxes padTo=2}}{{ @item.rate }}{{blank}}-{{else}}none{{/each}}]{{blank}}[]{{/each}}';

	assert.equal(renderTemplate(template, { lines: [{ taxes: [{ rate: 7 }] }] }), '[7-][]');
	assert.equal(renderTemplate(template, { lines: [{ taxes: [] }] }), '[none--][]');
});

test('S4: a third loop level is rejected', () => {
	assert.throws(
		() => validateTemplate('{{#each $a}}{{#each @item.b}}{{#each @item.c}}x{{/each}}{{/each}}{{/each}}'),
		/loops nest one level at most/,
	);
});

test('S4: @item stays rejected in the else and blank branches of an inner loop', () => {
	assert.throws(
		() => validateTemplate('{{#each $a}}{{#each @item.b}}x{{else}}{{ @item.n }}{{/each}}{{/each}}'),
		/@item is not available in the else branch/,
	);
	assert.throws(
		() => validateTemplate('{{#each $a}}{{#each @item.b padTo=1}}x{{blank}}{{ @item.n }}{{/each}}{{/each}}'),
		/@item is not available in the blank branch/,
	);
});

test('S4: padding and nested rows are bounded per render, top-level rows are not', () => {
	const template = '{{#each $a padTo=1000}}x{{blank}}{{#each $b padTo=1000}}y{{blank}}z{{/each}}{{/each}}';

	assert.throws(() => renderTemplate(template, { a: [], b: [] }), {
		code: 'PDF_STUDIO_TEMPLATE_VALUE',
		message: /nested loops repeat more than 100000 rows/,
	});
	assert.equal(renderTemplate('{{#each $a}}x{{/each}}', { a: new Array(100001).fill(1) }).length, 100001);
	// Sequential top-level padding is not multiplied by anything.
	assert.equal(renderTemplate('{{#each $a padTo=1000}}{{blank}}y{{/each}}'.repeat(150), { a: [] }).length, 150_000);
});

test('S1: an each without a path is rejected', () => {
	assert.throws(() => validateTemplate('{{#each}}x{{/each}}'), /the each block needs a path/);
});

test('S1: an unclosed each is rejected', () => {
	assert.throws(() => validateTemplate('{{#each $lines}}x'), /unclosed block/);
});

test('S1: #each requires a list', () => {
	assert.throws(
		() => renderTemplate('{{#each $lines}}x{{/each}}', { lines: 'nope' }),
		(error) => {
			assert.ok(error instanceof TemplateError);
			assert.match(error.message, /the loop expects a list/);
			assert.ok(!error.message.includes('lines'));
			return true;
		},
	);
});

test('S3/S4: the documented many-to-many and nested forms render', () => {
	assert.equal(renderTemplate('{{#each $tags}}{{ @item.tags_id.name }}{{/each}}', { tags: [{ tags_id: { name: 'urgent' } }] }), 'urgent');
	assert.equal(
		renderTemplate('{{#each $lines}}{{ @item.name }}{{#each @item.taxes}}{{ @item.rate }}{{/each}}{{/each}}', { lines: [{ name: 'A', taxes: [{ rate: 16 }] }] }),
		'A16',
	);
});
