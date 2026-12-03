import test from 'node:test';
import assert from 'node:assert/strict';

import { render, TemplateSyntaxError } from '../src/syntax/render.js';

const base = {
	record: {
		number: 'OS-104',
		notes: 'Entregar en mostrador.',
		amount: 0,
		empty: '',
		ws: '   ',
		nothing: null,
		flags: false,
		items: [],
	},
};

// --- S1: conditional branches -------------------------------------------------------------

test('#if renders the chosen branch and skips the unchosen literal markup', () => {
	const html = render('{{#if $notes}}<p>Notes: {{ $notes }}</p>{{else}}<p>none</p>{{/if}}', base);
	assert.equal(html, '<p>Notes: Entregar en mostrador.</p>');
});

test('#if without else omits the whole block', () => {
	const html = render('<i>{{#if $flags}}shown{{/if}}</i>', base);
	assert.equal(html, '<i></i>');
});

test('numeric 0 is present and shows the branch', () => {
	const html = render('{{#if $amount}}Amount: {{ $amount }}{{else}}none{{/if}}', base);
	assert.equal(html, 'Amount: 0');
});

test('false, null, blank and whitespace-only values take the else branch', () => {
	for (const path of ['$flags', '$nothing', '$empty', '$ws']) {
		const html = render(`{{#if ${path}}}shown{{else}}hidden{{/if}}`, base);
		assert.equal(html, 'hidden', `failed for ${path}`);
	}
});

test('empty lists take the else branch', () => {
	assert.equal(render('{{#if $items}}shown{{else}}empty{{/if}}', base), 'empty');
});

test('chosen branch text between markers stays verbatim', () => {
	const html = render('<b>{{#if $notes}}keep {{ $notes }} here{{/if}}</b>', base);
	assert.equal(html, '<b>keep Entregar en mostrador. here</b>');
});

// --- S1: structural validation ------------------------------------------------------------

test('a missing close reports the opening line', () => {
	assert.throws(
		() => render('line one\nline two\n{{#if $notes}}open', base),
		(err) => err instanceof TemplateSyntaxError && err.position.line === 3,
	);
});

test('a doubled else reports the first one', () => {
	assert.throws(
		() => render('{{#if $notes}}a{{else}}b{{else}}c{{/if}}', base),
		/ Un bloque sólo admite /,
	);
});

test('@item outside a loop is rejected before data binding', () => {
	assert.throws(
		() => render('<p>{{ @item.quantity }}</p>', base),
		/@item/,
	);
});

test('date and image markers stay unratified in this cut', () => {
	assert.throws(() => render('{{ date: $notes, "dd/MM/yyyy" }}', base), /ratificada/);
	assert.throws(() => render('{{ image: $notes }}', base), /ratificada/);
});

test('unknown markers give the author the recognized forms', () => {
	assert.throws(
		() => render('{{ mystery }}', base),
		/Marcador no reconocido/,
	);
});

test('markers inside a tag attribute are rejected', () => {
	assert.throws(
		() => render('<p class="{{ $notes }}">x</p>', base),
		/atributos/,
	);
});

test('an unavailable nested path names the N-th block', () => {
	assert.throws(
		() => render('{{#if $notes}}{{#if $amount}}<td>{{ $missing.deep }}</td>{{/if}}{{/if}}', base),
		(err) => err instanceof TemplateSyntaxError && /2-ésimo bloque/.test(err.message),
	);
});
// Counting inside #each bodies is verified in cut B, once those nodes are collected.

test('S1 S5: quoted > does not permit markers in attributes', () => {
  assert.throws(() => render('<div title="a > {{$v}}">x</div>', { record: { v: 'x' } }), /atributos/);
});
test('S1: placement rejection wins over marker classification', () => {
  assert.throws(
    () => render('<div title="a > b {{ private_text }}">x</div>', { record: {} }),
    (error) => error instanceof TemplateSyntaxError
      && /atributos/.test(error.message)
      && !/Marcador no reconocido/.test(error.message),
  );
});
test('S5: unavailable block condition identifies its source block', () => {
  assert.throws(() => render('{{#if $ok}}x{{/if}}{{#if $missing}}y{{/if}}', { record: { ok: true } }), /2-ésimo bloque/);
});
test('S5: malformed marker diagnostics do not echo template text', () => {
  for (const source of ['{{private_template_text}}', '{{/private_template_text}}']) {
    assert.throws(() => render(source, { record: {} }), (error) => !error.message.includes('private_template_text'));
  }
});
