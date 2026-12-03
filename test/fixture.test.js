import test from 'node:test';
import assert from 'node:assert/strict';

import { render } from '../src/syntax/render.js';

/**
 * Reference service order. README's "Template syntax" section quotes this
 * constant verbatim, so docs and tests pin the same contract.
 */
export const TEMPLATE = `<section>
<h1>Order {{ $number }}</h1>
{{#if $notes}}<p>{{ $customer.name }} — {{ $notes }}</p>{{else}}<p>Sin observaciones.</p>{{/if}}
<table>
<thead><tr><th>Product</th><th>Quantity</th></tr></thead>
<tbody>
{{#each $lines padTo=4}}<tr><td>{{ @item.product.name }}</td><td>{{ @item.quantity }}</td></tr>{{blank}}<tr><td>—</td><td>—</td></tr>{{/each}}
</tbody>
</table>
</section>`;

// The two real lines of the reference order; longer cases extend past them.
const LINES = [
	{ quantity: 2, product: { name: 'Teclado' } },
	{ quantity: 1, product: { name: 'Mouse & Pad' } },
];

const order = (count, notes = '') => ({
	record: {
		number: 'OS-104',
		customer: { name: 'Alicia' },
		notes,
		lines: Array.from(
			{ length: count },
			(_, index) => LINES[index] ?? { quantity: index + 1, product: { name: `Item ${index + 1}` } },
		),
	},
});

const row = (product, quantity) => `<tr><td>${product}</td><td>${quantity}</td></tr>`;
const blanks = (count) => row('—', '—').repeat(count);
const TE_KEYBOARD = row('Teclado', 2);
const MOUSE = row('Mouse &amp; Pad', 1); // field content is text: & prints as &amp;
const NOTES_ABSENT = '<p>Sin observaciones.</p>';

/** The complete expected document, never a fragment. */
const document = (notes, rows) => `<section>
<h1>Order OS-104</h1>
${notes}
<table>
<thead><tr><th>Product</th><th>Quantity</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</section>`;

test('fixture: 0 lines render four blank rows', () => {
	assert.equal(render(TEMPLATE, order(0)), document(NOTES_ABSENT, blanks(4)));
});

test('fixture: 2 lines render two real rows then two blank rows', () => {
	assert.equal(render(TEMPLATE, order(2)), document(NOTES_ABSENT, TE_KEYBOARD + MOUSE + blanks(2)));
});

test('fixture: 4 lines render four real rows and no blank row', () => {
	assert.equal(
		render(TEMPLATE, order(4)),
		document(NOTES_ABSENT, TE_KEYBOARD + MOUSE + row('Item 3', 3) + row('Item 4', 4)),
	);
});

test('fixture: 6 lines render six real rows and no blank row (padding never truncates)', () => {
	assert.equal(
		render(TEMPLATE, order(6)),
		document(
			NOTES_ABSENT,
			TE_KEYBOARD + MOUSE + row('Item 3', 3) + row('Item 4', 4) + row('Item 5', 5) + row('Item 6', 6),
		),
	);
});

test('fixture: notes present show the customer and notes paragraph', () => {
	assert.equal(
		render(TEMPLATE, order(2, 'Entregar en mostrador.')),
		document('<p>Alicia — Entregar en mostrador.</p>', TE_KEYBOARD + MOUSE + blanks(2)),
	);
});
