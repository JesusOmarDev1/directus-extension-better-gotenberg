import test from 'node:test';
import assert from 'node:assert/strict';

import { badgeClass } from '../../src/render/badge.ts';
import { compileTemplate, renderTemplate, templateReads, validateTemplate } from '../../src/render/index.ts';

const entry = (text, background = null, foreground = null) => ({ text, background, foreground });
const fields = {
	status: new Map([
		['paid', entry('Pagado', '#2e7d32')],
		['En proceso', entry('En proceso', '#FFF', '#123456')],
		['1', entry('One')],
		['true', entry('Yes')],
		['50%', entry('Half', 'var(--theme--primary)', '#000000')],
		['Canción', entry('Song', 'url(https://x.test/a)')],
		['%', entry(null, 'red;color:blue')],
		['<b>', entry('<i>"x"</i>', '#fde')],
	]),
	'lines.status': new Map([['paid', entry('Row paid')]]),
	'lines.taxes.kind': new Map([['v', entry('VAT')]]),
};
const render = (source, record, options = {}) =>
	renderTemplate(source, record, { choices: (field) => fields[field] ?? null, ...options });
const badge = (value) => render('{{badge $status}}', { status: value });

test('S13: label prints the choice text; numbers and booleans match by their text', () => {
	for (const [value, expected] of [['paid', 'Pagado'], [1, 'One'], ['1', 'One'], [true, 'Yes'], ['other', 'other'], [7, '7']]) {
		assert.equal(render('{{label $status}}', { status: value }), expected);
	}
});

test('S13: a badge carries its classes and validated colors with readable text', () => {
	assert.equal(badge('paid'), '<span class="pdf-badge pdf-badge--paid" style="--pdf-badge-bg:#2e7d32;--pdf-badge-fg:#ffffff">Pagado</span>');
	assert.equal(badge('En proceso'), '<span class="pdf-badge pdf-badge--en-proceso" style="--pdf-badge-bg:#FFF;--pdf-badge-fg:#123456">En proceso</span>');
	assert.equal(badge('<b>'), '<span class="pdf-badge pdf-badge--b" style="--pdf-badge-bg:#fde;--pdf-badge-fg:#000000">&lt;i&gt;&quot;x&quot;&lt;/i&gt;</span>');
	assert.equal(badge('other'), '<span class="pdf-badge pdf-badge--other">other</span>');
});

test('S13: anything but a hex color stays neutral', () => {
	assert.equal(badge('50%'), '<span class="pdf-badge pdf-badge--50">Half</span>');
	assert.equal(badge('Canción'), '<span class="pdf-badge pdf-badge--canción">Song</span>');
	assert.equal(badge('%'), '<span class="pdf-badge">%</span>');
});

test('S13: empty prints nothing; several values print one badge each and a comma list', () => {
	for (const value of [null, '', [], [null, '']]) {
		assert.equal(render('[{{label $status}}{{badge $status}}]', { status: value }), '[]');
	}

	assert.equal(render('{{label $status}}', { status: ['paid', null, 'x'] }), 'Pagado, x');
	assert.equal(
		render('{{badge $status}}', { status: ['1', 'x'] }),
		'<span class="pdf-badge pdf-badge--1">One</span> <span class="pdf-badge pdf-badge--x">x</span>',
	);
});

test('S13: rows of loops, nested loops and dotted paths name their field', () => {
	const record = { lines: [{ status: 'paid', taxes: [{ kind: 'v' }] }] };

	assert.equal(render('{{#each $lines}}{{label @item.status}}|{{#each @item.taxes}}{{label @item.kind}}{{/each}}{{/each}}', record), 'Row paid|VAT');
});

test('S13: plain output prints the text alone, and without choices the raw value', () => {
	assert.equal(render('{{badge $status}}', { status: 'paid' }, { plain: true }), 'Pagado');
	assert.equal(renderTemplate('{{label $status}}', { status: 'paid' }), 'paid');
});

test('S13: comparisons still read the stored value', () => {
	assert.equal(render('{{#if $status == "paid"}}y{{/if}}{{#if $status == "Pagado"}}n{{/if}}', { status: 'paid' }), 'y');
});

test('S13: a missing field, an object or a nested list is an error', () => {
	for (const record of [{}, { status: { a: 1 } }, { status: [['a']] }, { status: [{}] }]) {
		assert.throws(() => render('{{badge $status}}', record), { code: 'PDF_STUDIO_TEMPLATE_VALUE' });
	}
});

test('S13: label and badge are refused outside text positions and with other arguments', () => {
	for (const source of [
		'<p title="{{label $a}}"></p>',
		'<style>{{badge $a}}</style>',
		'{{label $a $b}}',
		'{{badge "paid"}}',
		'{{label @item.a}}',
		'{{label}}',
	]) {
		assert.throws(() => validateTemplate(source), { code: 'PDF_STUDIO_TEMPLATE_SYNTAX' }, source);
	}
});

test('S14: reads name the labelled fields, only when there are any', () => {
	const reads = templateReads([compileTemplate('{{label $a}}{{#each $lines}}{{badge @item.s}}{{/each}}')]);

	assert.deepEqual(reads.labels, [['a'], ['lines', 's']]);
	assert.equal(reads.badges, true);
	assert.ok(reads.paths.some((path) => path.join('.') === 'lines.s'));
	assert.deepEqual(Object.keys(templateReads([compileTemplate('{{ $a }}')])), ['paths', 'lists']);
	assert.equal(templateReads([compileTemplate('{{label $a}}')]).badges, undefined);
});

test('docs/template-syntax.md: the labels and badges example renders as written', () => {
	const source = `<p>{{label $status}}</p>
<p>{{badge $status}}</p>
<p>{{label $channels}}</p>
<ul>{{#each $lines}}<li>{{badge @item.status}}</li>{{/each}}</ul>`;
	const documented = {
		status: new Map([['paid', entry('Pagado', '#2e7d32')]]),
		channels: new Map([['web', entry('Web')], ['store', entry('Tienda')]]),
		'lines.status': new Map(),
	};

	assert.equal(
		renderTemplate(source, { status: 'paid', channels: ['web', 'store'], lines: [{ status: 'En proceso' }] }, { choices: (field) => documented[field] }),
		`<p>Pagado</p>
<p><span class="pdf-badge pdf-badge--paid" style="--pdf-badge-bg:#2e7d32;--pdf-badge-fg:#ffffff">Pagado</span></p>
<p>Web, Tienda</p>
<ul><li><span class="pdf-badge pdf-badge--en-proceso">En proceso</span></li></ul>`,
	);
});

test('audit S5: badge slugs are those of the previous expression', () => {
	const previous = (value) => {
		const slug = value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '');

		return slug === '' ? 'pdf-badge' : `pdf-badge pdf-badge--${slug}`;
	};
	const alphabet = ['-', '-', 'a', 'Z', '_', ' ', '.', '\n', 'é', '1'];

	// Every string of up to four of these characters.
	let values = [''];

	for (let length = 0; length < 4; length += 1) {
		values = ['', ...values.flatMap((value) => alphabet.map((char) => value + char))];
		for (const value of values) assert.equal(badgeClass(value), previous(value), JSON.stringify(value));
	}
});

test('audit S5: a long run of hyphens is linear', () => {
	const started = performance.now();

	assert.equal(badgeClass(`a${'-'.repeat(200_000)}a`).length, 'pdf-badge pdf-badge--'.length + 200_002);
	assert.ok(performance.now() - started < 2000);
});
