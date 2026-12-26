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
			assert.match(error.message, /duplicate else/);
			assert.ok(!error.message.includes('1{{else}}2'), 'the message must not expose template text');
			return true;
		},
	);
});

test('S1: an unclosed block is rejected', () => {
	assert.throws(() => validateTemplate('{{#if $a}}1'), /unclosed block/);
});

test('S1: a block closed with the wrong marker is rejected', () => {
	assert.throws(() => validateTemplate('{{#if $a}}1{{/each}}'), /block closed with the wrong marker/);
});

test('S1: a closing marker without an open block is rejected', () => {
	assert.throws(() => validateTemplate('{{/if}}'), /block closed without being opened/);
});

test('S1: an unknown block type is rejected', () => {
	assert.throws(() => validateTemplate('{{#when $a}}x{{/when}}'), /unknown block type/);
});

test('S1: a condition without a path is rejected', () => {
	assert.throws(() => validateTemplate('{{#if}}x{{/if}}'), /the if block needs a path/);
});

test('S1: an else outside a block is rejected', () => {
	assert.throws(() => validateTemplate('{{else}}'), /else outside a block/);
});

test('S7: an unknown marker error names the marker, bounded and quoted', () => {
	assert.throws(
		() => validateTemplate('<p>{{ number }}</p>'),
		(error) => {
			assert.ok(error instanceof TemplateError);
			assert.match(error.message, /unknown marker/);
			assert.equal(error.message, 'unknown marker "number"');
			assert.deepEqual([error.line, error.column], [1, 4]);
			return true;
		},
	);
	assert.throws(() => validateTemplate(`{{ <b>"\n${'x'.repeat(500)} }}`), (error) => {
		assert.ok(error.message.startsWith('unknown marker "\\u003cb>\\"\\nxxx'), error.message);
		assert.ok(error.message.endsWith('…"') && error.message.length < 100, error.message);
		return true;
	});
});

test('S7: a known helper with an argument that needs parentheses says the accepted form', () => {
	assert.throws(() => validateTemplate('{{count $orders where(total > 1)}}'), {
		message: 'unknown marker "count $orders where(total > 1)"; write it as {{count($list where(…))}}',
	});
	assert.throws(() => validateTemplate('{{sum $lines qty}}'), { message: 'unknown helper; write it as {{sum($list, field)}}' });
	assert.doesNotThrow(() => validateTemplate('{{count($orders where(total > 1))}} {{count $orders}} {{sum($lines, qty)}}'));
});

test('S1: an unclosed marker is rejected without echoing author text', () => {
	assert.throws(
		() => validateTemplate('<p>{{ $number </p>'),
		(error) => {
			assert.match(error.message, /unclosed marker/);
			assert.ok(!error.message.includes('number'));
			return true;
		},
	);
});
