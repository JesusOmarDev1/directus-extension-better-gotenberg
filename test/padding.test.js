import test from 'node:test';
import assert from 'node:assert/strict';

import { render, TemplateSyntaxError } from '../src/syntax/render.js';

// Reference order OS-104; `lines` grows with the requested length.
const record = (count) => ({
	record: {
		number: 'OS-104',
		lines: Array.from({ length: count }, (_, index) => ({ quantity: index + 1, product: { name: `P${index + 1}` } })),
	},
});

const TABLE =
	'<table><tbody>' +
	'{{#each $lines padTo=4}}<tr><td>{{ @item.quantity }}</td><td>{{ $number }}</td></tr>' +
	'{{blank}}<tr><td>—</td><td>{{ $number }}</td></tr>{{/each}}' +
	'</tbody></table>';

const real = (count) => Array.from({ length: count }, (_, index) => `<tr><td>${index + 1}</td><td>OS-104</td></tr>`).join('');
const blank = (count) => '<tr><td>—</td><td>OS-104</td></tr>'.repeat(count);
const table = (realCount, blankCount) => `<table><tbody>${real(realCount)}${blank(blankCount)}</tbody></table>`;
const rows = (html) => html.match(/<tr>/g) ?? [];

test('padded table: 0 items render four blank rows', () => {
	assert.equal(render(TABLE, record(0)), table(0, 4));
});

test('padded table: 2 items render two real rows then two blank rows', () => {
	assert.equal(render(TABLE, record(2)), table(2, 2));
});

test('padded table: 4 items render four real rows and no blank row', () => {
	assert.equal(render(TABLE, record(4)), table(4, 0));
});

test('padded table: 6 items render six real rows and no blank row (never truncated)', () => {
	assert.equal(render(TABLE, record(6)), table(6, 0));
});

// The real body emits two <tr> per item: padding counts list items, not emitted
// rows, so 2 items give 2 real bodies (4 <tr>) plus 2 blanks (4 - 2 items).
const WIDE =
	'{{#each $lines padTo=4}}<tr><td>{{ @item.quantity }}</td></tr><tr><td>extra</td></tr>' +
	'{{blank}}<tr><td>—</td></tr>{{/each}}';

test('padding counts items, not emitted rows', () => {
	const html = render(WIDE, record(2));
	assert.equal(rows(html).length, 6);
	assert.equal(
		html,
		'<tr><td>1</td></tr><tr><td>extra</td></tr><tr><td>2</td></tr><tr><td>extra</td></tr>' +
			'<tr><td>—</td></tr><tr><td>—</td></tr>',
	);
});

test('root $ values render inside blank rows and blank rows carry no item values', () => {
	const html = render('{{#each $lines padTo=4}}<tr>{{ $number }} {{ @item.product.name }}</tr>{{blank}}<tr>{{ $number }}</tr>{{/each}}', record(2));
	assert.equal(html, '<tr>OS-104 P1</tr><tr>OS-104 P2</tr><tr>OS-104</tr><tr>OS-104</tr>');
});

test('@item inside the blank branch is rejected, even when the branch would render', () => {
	for (const count of [0, 2]) {
		assert.throws(
			() => render('{{#each $lines padTo=4}}<tr>{{ @item.quantity }}</tr>{{blank}}<tr>{{ @item.quantity }}</tr>{{/each}}', record(count)),
			(err) => err instanceof TemplateSyntaxError && /@item/.test(err.message),
		);
	}
});

test('padTo accepts only the literal 4 and names the accepted form', () => {
	assert.throws(
		() => render('{{#each $lines padTo=8}}<tr>x</tr>{{blank}}<tr>—</tr>{{/each}}', record(2)),
		(err) => err instanceof TemplateSyntaxError && /padTo=4/.test(err.message) && !/padTo=8/.test(err.message),
	);
});

test('{{blank}} outside a padded loop is rejected at the marker', () => {
	for (const source of ['{{blank}}', '<div>{{blank}}</div>', '{{#each $lines}}<tr>x</tr>{{blank}}<tr>—</tr>{{/each}}']) {
		assert.throws(
			() => render(source, record(2)),
			(err) => err instanceof TemplateSyntaxError && /blank/.test(err.message) && err.position.line === 1,
		);
	}
});

test('{{else}} and {{blank}} are mutually exclusive inside one loop', () => {
	for (const source of [
		'{{#each $lines padTo=4}}<tr>x</tr>{{else}}<tr>e</tr>{{blank}}<tr>—</tr>{{/each}}',
		'{{#each $lines padTo=4}}<tr>x</tr>{{blank}}<tr>—</tr>{{else}}<tr>e</tr>{{/each}}',
	]) {
		assert.throws(
			() => render(source, record(2)),
			(err) => err instanceof TemplateSyntaxError && /else/.test(err.message) && /blank/.test(err.message),
		);
	}
});

test('a padded loop must declare its {{blank}} branch', () => {
	assert.throws(
		() => render('{{#each $lines padTo=4}}<tr>{{ @item.quantity }}</tr>{{/each}}', record(2)),
		(err) => err instanceof TemplateSyntaxError && /blank/.test(err.message),
	);
});

test('root dependencies in the blank branch resolve eagerly with zero items', () => {
	assert.throws(
		() => render('{{#each $lines padTo=4}}<tr>x</tr>{{blank}}<tr>{{ $private.name }}</tr>{{/each}}', record(0)),
		(err) => err instanceof TemplateSyntaxError && /disponible/.test(err.message) && !/private/.test(err.message),
	);
});
