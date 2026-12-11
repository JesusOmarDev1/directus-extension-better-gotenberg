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
	assert.throws(() => validateTemplate('<p>{{ @item.name }}</p>'), /@item fuera de un bucle/);
});

test('S3: @item is rejected in the else branch', () => {
	assert.throws(
		() => validateTemplate('{{#each $lines}}x{{else}}{{ @item.n }}{{/each}}'),
		/@item no disponible en la rama else/,
	);
});

test('S2: @item is rejected in the blank branch', () => {
	assert.throws(
		() => validateTemplate('{{#each $lines padTo=2}}x{{blank}}{{ @item.n }}{{/each}}'),
		/@item no disponible en la rama blank/,
	);
});

test('S1: nested loops are rejected', () => {
	assert.throws(
		() => validateTemplate('{{#each $lines}}{{#each $other}}x{{/each}}{{/each}}'),
		/los bucles no se pueden anidar/,
	);
});

test('S1: an each without a path is rejected', () => {
	assert.throws(() => validateTemplate('{{#each}}x{{/each}}'), /el bucle each necesita una ruta/);
});

test('S1: an unclosed each is rejected', () => {
	assert.throws(() => validateTemplate('{{#each $lines}}x'), /bloque sin cerrar/);
});

test('S1: #each requires a list', () => {
	assert.throws(
		() => renderTemplate('{{#each $lines}}x{{/each}}', { lines: 'nope' }),
		(error) => {
			assert.ok(error instanceof TemplateError);
			assert.match(error.message, /el bucle espera una lista/);
			assert.ok(!error.message.includes('lines'));
			return true;
		},
	);
});
