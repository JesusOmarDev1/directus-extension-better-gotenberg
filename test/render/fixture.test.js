import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate } from '../../src/render/index.ts';

/**
 * S6 reference fixture. The same constant is asserted by the documentation
 * section, so every documented form appears here exactly as it is published.
 */
export const TEMPLATE = `<h1>Order {{ $number }}</h1>
<p>{{ $customer.name }}</p>
{{#if $notes}}<p class="notes">{{ $notes }}</p>{{else}}<p class="notes">Sin notas</p>{{/if}}
<table>
<thead><tr><th>Product</th><th>Quantity</th></tr></thead>
<tbody>
{{#each $lines padTo=4}}<tr><td>{{ @item.product }}</td><td>{{ @item.quantity }}</td></tr>
{{blank}}<tr><td>—</td><td></td></tr>
{{/each}}</tbody>
</table>
`;

/** Order OS-104 with `lineCount` related lines; longer orders extend the base two. */
export function buildRecord(lineCount, notes = '') {
	const lines = Array.from({ length: lineCount }, (_, index) => {
		const position = index + 1;

		if (position === 1) return { product: 'Teclado', quantity: 2 };
		if (position === 2) return { product: 'Mouse & Pad', quantity: 1 };

		return { product: `Item ${position}`, quantity: position };
	});

	return { number: 'OS-104', customer: { name: 'Alicia' }, notes, lines };
}

const H1 = '<h1>Order OS-104</h1>';

const REAL_ROWS = [
	'<tr><td>Teclado</td><td>2</td></tr>\n',
	'<tr><td>Mouse &amp; Pad</td><td>1</td></tr>\n',
	'<tr><td>Item 3</td><td>3</td></tr>\n',
	'<tr><td>Item 4</td><td>4</td></tr>\n',
	'<tr><td>Item 5</td><td>5</td></tr>\n',
	'<tr><td>Item 6</td><td>6</td></tr>\n',
];

const BLANK_ROW = '<tr><td>—</td><td></td></tr>\n';
const TABLE_TAIL = '</tbody>\n</table>\n';

function expectedDocument(lineCount, notesLine) {
	const head = [
		H1,
		'<p>Alicia</p>',
		notesLine,
		'<table>',
		'<thead><tr><th>Product</th><th>Quantity</th></tr></thead>',
		'<tbody>',
		'',
	].join('\n');

	const real = REAL_ROWS.slice(0, lineCount).join('');
	const blanks = BLANK_ROW.repeat(Math.max(0, 4 - lineCount));

	return head + real + blanks + TABLE_TAIL;
}

const WITHOUT_NOTES = '<p class="notes">Sin notas</p>';

function assertRendered(lineCount, notesLine, record) {
	const document = renderTemplate(TEMPLATE, record);

	assert.equal(document, expectedDocument(lineCount, notesLine));
	assert.equal(document.split(H1).length - 1, 1, 'the document contains exactly one heading');
}

test('S6: 0 lines render 4 blank rows', () => {
	assertRendered(0, WITHOUT_NOTES, buildRecord(0));
});

test('S6: 2 lines render 2 real and 2 blank rows', () => {
	assertRendered(2, WITHOUT_NOTES, buildRecord(2));
});

test('S6: 4 lines render 4 real and 0 blank rows', () => {
	assertRendered(4, WITHOUT_NOTES, buildRecord(4));
});

test('S6: 6 lines render 6 real and 0 blank rows', () => {
	assertRendered(6, WITHOUT_NOTES, buildRecord(6));
});

test('S6: notes present replace the else branch at 2 lines', () => {
	assertRendered(2, '<p class="notes">Entregar el viernes</p>', buildRecord(2, 'Entregar el viernes'));
});
