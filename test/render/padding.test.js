import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate } from '../../src/render/index.ts';

const PADDED = '<tbody>{{#each $lines padTo=4}}<tr>{{ @item.n }}</tr>{{blank}}<tr>-</tr>{{/each}}</tbody>';

const row = (n) => `<tr>${n}</tr>`;
const blankRow = '<tr>-</tr>';
const lines = (count) => Array.from({ length: count }, (_, index) => ({ n: index + 1 }));

test('S2: padTo=4 renders 0 real and 4 blank rows', () => {
	assert.equal(renderTemplate(PADDED, { lines: [] }), `<tbody>${blankRow.repeat(4)}</tbody>`);
});

test('S2: padTo=4 renders 2 real and 2 blank rows', () => {
	assert.equal(
		renderTemplate(PADDED, { lines: lines(2) }),
		`<tbody>${row(1)}${row(2)}${blankRow.repeat(2)}</tbody>`,
	);
});

test('S2: padTo=4 renders 4 real and 0 blank rows', () => {
	assert.equal(
		renderTemplate(PADDED, { lines: lines(4) }),
		`<tbody>${row(1)}${row(2)}${row(3)}${row(4)}</tbody>`,
	);
});

test('S2: padTo=4 never truncates 6 real rows and adds no blank row', () => {
	assert.equal(
		renderTemplate(PADDED, { lines: lines(6) }),
		`<tbody>${[1, 2, 3, 4, 5, 6].map(row).join('')}</tbody>`,
	);
});

test('S2: padTo=0 is an accepted token that adds no blank row', () => {
	const template = '<tbody>{{#each $lines padTo=0}}<tr>{{ @item.n }}</tr>{{blank}}<tr>-</tr>{{/each}}</tbody>';

	assert.equal(renderTemplate(template, { lines: [] }), '<tbody></tbody>');
	assert.equal(renderTemplate(template, { lines: lines(2) }), `<tbody>${row(1)}${row(2)}</tbody>`);
});

test('S2: padTo is the exact token, not a loose assignment', () => {
	assert.throws(() => validateTemplate('{{#each $lines padTo = 4}}x{{blank}}{{/each}}'), /unknown option/);
	assert.throws(() => validateTemplate('{{#each $lines padto=4}}x{{blank}}{{/each}}'), /unknown option/);
	assert.throws(() => validateTemplate('{{#each $lines padTo=4.0}}x{{blank}}{{/each}}'), /unknown option/);
});

test('S1: {{blank}} outside a padded loop is rejected', () => {
	const blankOutside = /\{\{blank\}\} outside a loop with padding/;

	assert.throws(() => validateTemplate('{{blank}}'), blankOutside);
	assert.throws(() => validateTemplate('{{#each $lines}}a{{blank}}{{/each}}'), blankOutside);
	assert.throws(() => validateTemplate('{{#if $a}}a{{blank}}{{/if}}'), blankOutside);
});

test('S1: padTo without {{blank}} is rejected', () => {
	assert.throws(() => validateTemplate('{{#each $lines padTo=4}}a{{/each}}'), /padTo without a \{\{blank\}\} branch/);
});

test('S1: a duplicated blank marker is rejected', () => {
	assert.throws(
		() => validateTemplate('{{#each $lines padTo=2}}a{{blank}}b{{blank}}c{{/each}}'),
		/duplicate blank/,
	);
});

test('S4: else and blank are never interchangeable', () => {
	const both = '{{#each $lines padTo=3}}[{{ @item.n }}]{{blank}}[-]{{else}}none{{/each}}';

	// else is not a blank row: on zero items it renders once, before the padding (S7).
	assert.equal(renderTemplate(both, { lines: [] }), 'none[-][-][-]');
	// blank is not else: with items it only fills the padding.
	assert.equal(renderTemplate(both, { lines: lines(2) }), '[1][2][-]');
	assert.equal(renderTemplate(both, { lines: lines(3) }), '[1][2][3]');
});
