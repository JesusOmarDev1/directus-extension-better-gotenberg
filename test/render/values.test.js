import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate, TemplateError } from '../../src/render/index.ts';

test('S1: $field reads the selected record', () => {
	assert.equal(renderTemplate('<p>{{ $number }}</p>', { number: 'OS-104' }), '<p>OS-104</p>');
});

test('S1: dotted paths read nested values', () => {
	assert.equal(renderTemplate('<p>{{ $customer.name }}</p>', { customer: { name: 'Alicia' } }), '<p>Alicia</p>');
});

test('S1: numbers and booleans print as text', () => {
	assert.equal(renderTemplate('{{ $quantity }}', { quantity: 3 }), '3');
	assert.equal(renderTemplate('{{ $active }}', { active: true }), 'true');
});

test('S4: field content prints as text, never as executable HTML', () => {
	const html = renderTemplate('<p>{{ $notes }}</p>', { notes: '<script>alert("x")</script> & more' });

	assert.equal(html, '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; more</p>');
	assert.ok(!html.includes('<script'), 'output must not contain an executable script tag');
});

test('S4: a present null field prints nothing', () => {
	assert.equal(renderTemplate('<p>{{ $notes }}</p>', { notes: null }), '<p></p>');
});

test('S5: an unavailable field reports campo no disponible without exposing the path', () => {
	const template = '<h1>{{ $number }}</h1><p>{{ $missing }}</p>';

	assert.throws(
		() => renderTemplate(template, { number: 'OS-104' }),
		(error) => {
			assert.ok(error instanceof TemplateError);
			assert.match(error.message, /campo no disponible/);
			assert.ok(!error.message.includes('missing'), 'the message must not expose the field path');
			assert.ok(!error.message.includes('<h1>'), 'the message must not expose template text');
			assert.equal(error.line, 1);
			assert.equal(error.column, template.indexOf('{{ $missing }}') + 1);
			return true;
		},
	);
});

test('S5: campo no disponible reports the first source block as 1-ésimo bloque', () => {
	assert.throws(
		() => renderTemplate('{{#if $a}}{{ $missing }}{{/if}}', { a: true }),
		(error) => {
			assert.match(error.message, /campo no disponible en el 1-ésimo bloque/);
			assert.ok(!error.message.includes('missing'));
			return true;
		},
	);
});

test('S5: the block number counts every source block, not the branch index', () => {
	const template = '{{#if $a}}a{{/if}}{{#each $items}}{{else}}{{ $missing }}{{/each}}';

	assert.throws(
		() => renderTemplate(template, { a: true, items: [] }),
		(error) => {
			assert.match(error.message, /campo no disponible en el 2-ésimo bloque/);
			assert.ok(!error.message.includes('missing'));
			return true;
		},
	);
});

test('S1: a marker does not print an object or a list', () => {
	for (const value of [{ name: 'Alicia' }, ['a']]) {
		assert.throws(
			() => renderTemplate('{{ $value }}', { value }),
			(error) => {
				assert.ok(error instanceof TemplateError);
				assert.ok(!error.message.includes('value'));
				return true;
			},
		);
	}
});

test('S1: a marker without a field name is rejected', () => {
	assert.throws(() => validateTemplate('{{ $ }}'), /marcador de campo sin nombre/);
});

test('S5: validateTemplate accepts a template without loading data', () => {
	assert.equal(validateTemplate('<p>{{ $number }}</p>{{#if $notes}}n{{/if}}'), undefined);
});

test('S10: the documented header snippet renders with the body syntax', () => {
	const source = `<header>
  <strong>{{ $company }}</strong> · {{ $number }}
</header>`;

	assert.equal(
		renderTemplate(source, { company: 'ACME <S.A.>', number: 'OS-104' }),
		`<header>
  <strong>ACME &lt;S.A.&gt;</strong> · OS-104
</header>`,
	);
});
