import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate } from '../../src/render/index.ts';

const path = (count) => Array.from({ length: count }, (_, index) => (index % 2 ? 'orders' : 'customer')).join('.');
const tooDeep = { code: 'PDF_STUDIO_TEMPLATE_SYNTAX', message: /a field path has at most 20 segments/, line: 2, column: 1 };

/** Every place a path or a row name is read. */
const PATH_FORMS = [
	(p) => `{{ $${p} }}`,
	(p) => `{{#each $a}}{{ @item.${p} }}{{/each}}`,
	(p) => `{{#each $${p}}}x{{/each}}`,
	(p) => `{{#if $${p}}}x{{/if}}`,
	(p) => `{{#if ($${p} + 1) > 0}}x{{/if}}`,
	(p) => `{{#each $a where(${p})}}x{{/each}}`,
	(p) => `{{#each $a sort(-${p})}}x{{/each}}`,
	(p) => `{{sum($a, ${p})}}`,
	(p) => `{{count($a where(${p} == 1))}}`,
	(p) => `{{sum($${p}, v)}}`,
	(p) => `{{label $${p}}}`,
	(p) => `{{badge $${p}}}`,
	(p) => `{{image $${p}}}`,
	(p) => `{{money $total $${p}}}`,
];

test('audit S1: a path of 20 segments is accepted and 21 are refused wherever a path is read', () => {
	for (const form of PATH_FORMS) {
		// Loop forms open with their own block, so the refused marker leads line 2.
		assert.doesNotThrow(() => validateTemplate(`<p></p>\n${form(path(20))}`), form(path(20)));

		const source = form(path(21));
		const inner = source.startsWith('{{#each $a}}') ? source.replace('{{#each $a}}', '{{#each $a}}\n') : `\n${source}`;

		assert.throws(() => validateTemplate(inner), tooDeep, source);
	}
});

const tooLong = { code: 'PDF_STUDIO_TEMPLATE_VALUE', message: /a document goes over 10000000 characters/ };

test('audit S2: one render prints 10,000,000 characters and no more, each counted once', () => {
	const record = { v: 'x'.repeat(1_000_000), yes: true, one: [1] };
	// Nested blocks return their text to their parent, which must not count it again.
	const nested = '{{#if $yes}}{{#each $one}}{{#if $yes}}{{ $v }}{{/if}}{{/each}}{{/if}}';

	assert.equal(renderTemplate(nested.repeat(10), record).length, 10_000_000);
	assert.throws(() => renderTemplate(`${nested.repeat(10)}!`, record), { ...tooLong, line: 1 });
});

test('audit S2: top-level loops, padded blank rows and logo copies count, and the render stops early', () => {
	const big = 'x'.repeat(1_000_000);

	// Built whole, the first text would be past the longest string there is.
	assert.throws(() => renderTemplate('{{#each $a}}{{ $v }}{{/each}}', { a: new Array(100_000).fill(1), v: big }), tooLong);
	assert.throws(() => renderTemplate(`{{#each $a padTo=1000}}{{blank}}${big}{{/each}}`, { a: [] }), tooLong);
	assert.throws(() => renderTemplate('{{logo}}'.repeat(11), {}, { logo: big }), tooLong);
	assert.throws(() => renderTemplate('{{ $v }}'.repeat(11), { v: big }, { plain: true }), tooLong);
});

test('audit S2: image data does not count', () => {
	const html = renderTemplate('{{image $p}}{{image $p}}', { p: 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f' }, { image: () => 'x'.repeat(6_000_000) });

	assert.ok(html.length > 12_000_000);
});

const tooMany = { code: 'PDF_STUDIO_TEMPLATE_VALUE', message: /totals and filters evaluate more than 5000000 rows/ };

test('audit S3: loop filters evaluate 5,000,000 rows and no more', () => {
	const record = { a: new Array(500_000).fill({ x: false }), b: [{ x: false }] };
	const loops = '{{#each $a where(x)}}y{{/each}}'.repeat(10);

	assert.equal(renderTemplate(loops, record), '');
	assert.throws(() => renderTemplate(`${loops}\n{{#each $b where(x)}}y{{/each}}`, record), { ...tooMany, line: 2, column: 1 });
});

test('audit S3: totals count their rows, and a cached total counts once', () => {
	const rows = new Array(10_000).fill({ v: 1 });
	const loop = new Array(1000).fill({ v: 1 });

	assert.equal(renderTemplate('{{#each $a}}{{count $b}};{{/each}}', { a: loop, b: rows }), '10000;'.repeat(1000));
	// A total that reads the row of the loop is computed again for each.
	assert.throws(
		() => renderTemplate('{{#each $a}}{{count($b where(v == @item.v))}};{{/each}}', { a: loop, b: rows }),
		tooMany,
	);
	assert.throws(() => renderTemplate('{{count $b}}', { b: new Array(5_000_001).fill(1) }), tooMany);
});

test('audit S4: unclosed <title> and <textarea> tags parse in linear time', () => {
	for (const tag of ['<title>', '<textarea>', '<title><textarea>']) {
		const source = tag.repeat(100_000);
		const started = performance.now();

		validateTemplate(source);
		assert.ok(performance.now() - started < 2000, tag);
	}
});

test('audit S4: <!-- stays text up to the last closing tag of nested and alternating text elements', () => {
	// Were `<!--` read as a comment, the quote after it would not hide the marker.
	const refused = [
		'<textarea><title></textarea><!-- <a b="{{ $x }}"></title>',
		'<title><textarea></title><!-- <a b="{{ $x }}"></textarea>',
		'<title></title><TITLE><!-- <a b="{{ $x }}"></TITLE>',
		'<textarea></textarea><textarea><!-- <a b="{{ $x }}">',
	];

	for (const source of refused) {
		assert.throws(() => validateTemplate(source), /inside HTML attributes/, source);
	}

	// Past the closing tag a comment is a comment again.
	assert.doesNotThrow(() => validateTemplate('<title></title><!-- <a b=" -->{{ $x }}<title></title>'));
});

test('audit S6: a marker or block after a literal < never lets a record value open a tag', () => {
	const record = { v: 'img src=x', e: '', yes: true, no: false, a: [1, 2], l: 'paid' };
	const cases = [
		['<{{ $v }}>', '&lt;img src=x>'],
		['<<{{ $v }}', '<&lt;img src=x'],
		['<{{ $e }}{{ $v }}', '&lt;img src=x'],
		['<{{label $l}}', '&lt;paid'],
		['<{{badge $l}}', '&lt;<span class="pdf-badge pdf-badge--paid">paid</span>'],
		['<{{#if $yes}}{{ $v }}{{/if}}', '&lt;img src=x'],
		['{{#if $yes}}<{{/if}}{{ $v }}', '&lt;img src=x'],
		['{{#if $no}}a<{{else}}b<{{/if}}{{ $v }}', 'b&lt;img src=x'],
		['{{#each $a}}{{ $v }}<{{/each}}', 'img src=x&lt;img src=x&lt;'],
		['<{{#each $a}}{{ $v }}{{/each}}', '&lt;img src=ximg src=x'],
		['{{#each $a padTo=3}}{{blank}}<{{/each}}{{ $v }}', '&lt;img src=x'],
		['<title><{{ $v }}</title>', '<title>&lt;img src=x</title>'],
		['{{#if $no}}<!--{{/if}}<{{ $v }}', '&lt;img src=x'],
	];

	for (const [source, html] of cases) assert.equal(renderTemplate(source, record), html, source);
});

test('audit S6: other uses of < and plain output are unchanged', () => {
	const record = { v: 'b' };

	for (const source of [
		'2 < 3 <b>x</b> a <= b <!-- <c --> <',
		'<title>a < b</title><style>a::after{content:"<"}</style>',
		'<p>< </p>',
	]) {
		assert.equal(renderTemplate(source, record), source);
	}

	assert.equal(renderTemplate('< {{ $v }}', record), '< b');
	assert.equal(renderTemplate('<style>a::after{content:"<{{ $v }}"}</style>', record), '<style>a::after{content:"<b"}</style>');
	assert.equal(renderTemplate('a <{{ $v }}', record, { plain: true }), 'a <b');
});
