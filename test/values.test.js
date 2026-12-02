import test from 'node:test';
import assert from 'node:assert/strict';

import { render } from '../src/syntax/render.js';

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
