import test from 'node:test';
import assert from 'node:assert/strict';

import { render, TemplateSyntaxError } from '../src/syntax/render.js';

// Reference order: lines carry quantity and product relation.
const base = {
	record: {
		number: 'OS-104',
		customer: { name: 'Alicia' },
		lines: [
			{ quantity: 2, product: { name: 'Teclado' } },
			{ quantity: 1, product: { name: 'Mouse & Pad' } },
		],
	},
};

test('each once per item, in list order', () => {
	const html = render(
		'<ul>{{#each $lines}}<li>{{ @item.quantity }} × {{ @item.product.name }}</li>{{/each}}</ul>',
		base,
	);
	assert.equal(html, '<ul><li>2 × Teclado</li><li>1 × Mouse &amp; Pad</li></ul>');
});

test('unscoped $ still reads the root record inside the loop body', () => {
	const html = render('{{#each $lines}}{{ $number }};{{/each}}', base);
	assert.equal(html, 'OS-104;OS-104;');
});

test('$ and @item mix in one body', () => {
	const html = render(
		'{{#each $lines}}{{ $customer.name }}: {{ @item.product.name }}.{{/each}}',
		base,
	);
	assert.equal(html, 'Alicia: Teclado.Alicia: Mouse &amp; Pad.');
});

test('each with else renders once for an empty list', () => {
	const ctx = { record: { lines: [] } };
	assert.equal(
		render('{{#each $lines}}<td>{{ @item.quantity }}</td>{{else}}<td>none</td>{{/each}}', ctx),
		'<td>none</td>',
	);
});

test('each without else renders nothing for an empty list', () => {
	assert.equal(
		render('<i>{{#each $lines}}x{{/each}}</i>', { record: { lines: [] } }),
		'<i></i>',
	);
});

test('@item outside a loop keeps its positional error', () => {
	assert.throws(() => render('{{ @item.quantity }}', base), TemplateSyntaxError);
});

test('a missing @item path fails the whole render', () => {
	assert.throws(
		() => render('{{#each $lines}}{{ @item.missing.name }}{{/each}}', base),
		(err) => err instanceof TemplateSyntaxError && /disponible/.test(err.message) && !/missing/.test(err.message) && err.position.snippet === '',
	);
});

test('nested each is rejected', () => {
	assert.throws(
		() => render('{{#each $lines}}{{#each $lines}}x{{/each}}{{/each}}', base),
		/#each/,
	);
});

test('an unavailable path inside the real branch names the N-th block', () => {
	assert.throws(
		() => render('{{#if $number}}{{#each $lines}}{{ $missing }}{{/each}}{{/if}}', base),
		(err) => err instanceof TemplateSyntaxError && /2-ésimo bloque/.test(err.message) && !/missing/.test(err.message),
	);
});

test('a value marker in the else branch resolves eagerly too', () => {
	const src = '{{#each $lines}}a{{else}}{{ $private.name }}{{/each}}';
	assert.throws(
		() => render(src, base),
		(err) => err instanceof TemplateSyntaxError && /disponible/.test(err.message) && !/private/.test(err.message),
	);
});

test('@item resolves inside a nested #if, including the condition argument', () => {
	assert.equal(
		render('{{#each $lines}}{{#if @item.quantity}}<b>{{ @item.product.name }}</b>{{/if}}{{/each}}', base),
		'<b>Teclado</b><b>Mouse &amp; Pad</b>',
	);
});

test('@item is rejected in an empty each branch and outside a loop', () => {
	for (const [source, context] of [
		['{{#each $lines}}x{{else}}{{ @item.quantity }}{{/each}}', { record: { lines: [] } }],
		['{{ @item.quantity }}', base],
	]) assert.throws(() => render(source, context), TemplateSyntaxError);
});

test('each requires a list but accepts an empty list', () => {
	assert.equal(render('{{#each $lines}}x{{else}}empty{{/each}}', { record: { lines: [] } }), 'empty');
	for (const value of [null, false, 3, 'x', {}]) {
		assert.throws(() => render('{{#each $lines}}x{{/each}}', { record: { lines: value } }), TemplateSyntaxError);
	}
});

test('padding syntax remains deferred to the next cut', () => {
	assert.throws(() => render('{{#each $lines padTo=4}}x{{/each}}', base), /padTo=4 todavía no está disponible/);
});

test('each root dependency is checked even for zero iterations', () => {
	assert.throws(
		() => render('{{#each $private}}x{{/each}}', { record: { lines: [] } }),
		(err) => err instanceof TemplateSyntaxError && /disponible/.test(err.message) && !/private/.test(err.message),
	);
});

test('present item fields are checked eagerly across unchosen #if branches', () => {
	assert.throws(
		() => render('{{#each $lines}}{{#if $number}}ok{{else}}{{ @item.private.name }}{{/if}}{{/each}}', base),
		(err) => err instanceof TemplateSyntaxError && /disponible/.test(err.message) && !/private/.test(err.message),
	);
});
