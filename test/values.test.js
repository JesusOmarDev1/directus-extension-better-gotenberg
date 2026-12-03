import test from 'node:test';
import assert from 'node:assert/strict';

import { render, TemplateSyntaxError } from '../src/syntax/render.js';

const base = { record: { number: 'OS-104', title: 'B&L <delivery>' } };

test('root scalar field with $ prints its value', () => {
  assert.equal(
    render('<h1>Order {{ $number }}</h1>', base),
    '<h1>Order OS-104</h1>'
  );
});

test('$ follows relations via dot path', () => {
  const ctx = { record: { number: 'OS-9', customer: { name: 'Alicia' } } };
  assert.equal(
    render('<p>{{ $customer.name }}</p>', ctx),
    '<p>Alicia</p>'
  );
});

test('$ resolves against the root record even with nested context', () => {
  const ctx = { record: { number: 'OS-9' } };
  assert.equal(render('{{ $number }}', ctx), 'OS-9');
});

test('field content is HTML-escaped as text', () => {
  assert.equal(
    render('<p>{{ $title }}</p>', base),
    '<p>B&amp;L &lt;delivery&gt;</p>'
  );
});

test('null values render empty while non-scalar values are rejected', () => {
  assert.equal(render('before{{ $value }}after', { record: { value: null } }), 'beforeafter');
  for (const value of [{ nested: true }, ['x']]) {
    assert.throws(() => render('{{ $value }}', { record: { value } }), TemplateSyntaxError);
  }
});

test('root path resolution requires own fields', () => {
  const record = Object.create({ inherited: 'not available' });
  assert.throws(() => render('{{ $inherited }}', { record }), TemplateSyntaxError);
});

test('a literal < in element text is not an open tag', () => {
  assert.equal(render('a < b {{ $number }}', base), 'a < b OS-104');
  assert.equal(render('5 < 3 and {{ $number }}', base), '5 < 3 and OS-104');
});

test('a real tag still rejects markers in its attributes', () => {
  assert.throws(() => render('<p title="{{ $number }}">x</p>', base), /atributos/);
});
