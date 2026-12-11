import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate, TemplateError } from '../../src/render/index.ts';

const CONDITIONAL = '{{#if $value}}shown{{else}}hidden{{/if}}';

test('S1: #if hides null, false, empty and whitespace-only strings and empty lists', () => {
	const hidden = [null, false, '', '   ', '\n\t', []];

	for (const value of hidden) {
		assert.equal(renderTemplate(CONDITIONAL, { value }), 'hidden', `expected ${JSON.stringify(value)} to hide`);
	}
});

test('S1: #if shows numeric 0, true and non-empty values', () => {
	const shown = [0, 1, -1, true, 'text', '  x  ', [0], { name: 'Alicia' }];

	for (const value of shown) {
		assert.equal(renderTemplate(CONDITIONAL, { value }), 'shown', `expected ${JSON.stringify(value)} to show`);
	}
});

test('S1: #if without else renders nothing when hidden', () => {
	assert.equal(renderTemplate('{{#if $value}}shown{{/if}}', { value: '' }), '');
	assert.equal(renderTemplate('{{#if $value}}shown{{/if}}', { value: 'x' }), 'shown');
});

test('S1: #if reads a dotted path', () => {
	assert.equal(renderTemplate('{{#if $customer.active}}yes{{/if}}', { customer: { active: true } }), 'yes');
});

test('S1: a duplicated else is rejected', () => {
	assert.throws(
		() => validateTemplate('{{#if $a}}1{{else}}2{{else}}3{{/if}}'),
		(error) => {
			assert.ok(error instanceof TemplateError);
			assert.match(error.message, /else duplicado/);
			assert.ok(!error.message.includes('1{{else}}2'), 'the message must not expose template text');
			return true;
		},
	);
});

test('S1: an unclosed block is rejected', () => {
	assert.throws(() => validateTemplate('{{#if $a}}1'), /bloque sin cerrar/);
});

test('S1: a block closed with the wrong marker is rejected', () => {
	assert.throws(() => validateTemplate('{{#if $a}}1{{/each}}'), /cierre de bloque incorrecto/);
});

test('S1: a closing marker without an open block is rejected', () => {
	assert.throws(() => validateTemplate('{{/if}}'), /cierre de bloque sin apertura/);
});

test('S1: an unknown block type is rejected', () => {
	assert.throws(() => validateTemplate('{{#when $a}}x{{/when}}'), /tipo de bloque desconocido/);
});

test('S1: a condition without a path is rejected', () => {
	assert.throws(() => validateTemplate('{{#if}}x{{/if}}'), /el bloque if necesita una ruta/);
});

test('S1: an else outside a block is rejected', () => {
	assert.throws(() => validateTemplate('{{else}}'), /else fuera de un bloque/);
});

test('S1: an unknown marker is rejected without echoing author text', () => {
	assert.throws(
		() => validateTemplate('<p>{{ number }}</p>'),
		(error) => {
			assert.ok(error instanceof TemplateError);
			assert.match(error.message, /marcador desconocido/);
			assert.ok(!error.message.includes('number'));
			return true;
		},
	);
});

test('S1: an unclosed marker is rejected without echoing author text', () => {
	assert.throws(
		() => validateTemplate('<p>{{ $number </p>'),
		(error) => {
			assert.match(error.message, /marcador sin cerrar/);
			assert.ok(!error.message.includes('number'));
			return true;
		},
	);
});
