import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate } from '../../src/render/index.ts';
import { composeDocument } from '../../src/generate/document.ts';

const css = (template, c) => renderTemplate(template, { c });

test('S3: a value cannot add CSS declarations or rules', () => {
	const out = css('<style>.a{color:{{ $c }}}</style>', 'red} body{display:none');

	assert.equal(out, '<style>.a{color:red\\7d \\20 body\\7b display\\3a none}</style>');
	assert.doesNotThrow(() => composeDocument({ renderedHtml: out }));
});

test('S3: a value in a CSS string is CSS-escaped, not HTML-escaped', () => {
	assert.equal(
		css('<style>.a::after{content:"{{ $c }}"}</style>', "O'Brien & <x>"),
		'<style>.a::after{content:"O\\27 Brien\\20 \\26 \\20 \\3c x\\3e "}</style>',
	);
	assert.equal(css('<style>/*{{ $c }}*/</style>', '*/</style>'), '<style>/*\\2a \\2f \\3c \\2f style\\3e */</style>');
});

test('S3: ordinary CSS values print unchanged', () => {
	for (const value of ['red', '#ff8800', 'rgb(0, 128, 255)', 'hsl(120 50% 50% / 0.5)', '12px', '1px solid #000', '50%', '-0.5em', 'Georgia, serif', 'Inter,sans-serif', '1px solid red, 2px solid blue']) {
		assert.equal(css('<STYLE media="print">.a{x:{{ $c }}}</STYLE>', value), `<STYLE media="print">.a{x:${value}}</STYLE>`);
	}

	assert.equal(css('<style>.a{width:{{ $c }}}</style>', 3), '<style>.a{width:3}</style>');
});

test('S3: a CSS-escaped remote URL is still refused', () => {
	for (const template of ['<style>p{background:url("{{ $c }}")}</style>', '<style>p{background:image-set("{{ $c }}" 1x)}</style>']) {
		assert.throws(
			() => composeDocument({ renderedHtml: css(template, 'http://canary.example/x') }),
			(error) => error.code === 'PDF_STUDIO_REMOTE_RESOURCE',
		);
	}
});

test('S3: HTML escaping still applies outside <style>, including after it and after a "<" in CSS', () => {
	assert.equal(
		css('<style>a::after{content:"<b"}</style><p>{{ $c }}</p>', "O'Brien"),
		'<style>a::after{content:"<b"}</style><p>O&#39;Brien</p>',
	);
	assert.equal(css('<!-- > <style> --><p>{{ $c }}</p>', 'a&b'), '<!-- > <style> --><p>a&amp;b</p>');
});

test('S3: {{logo}} inside <style> is refused', () => {
	assert.throws(() => validateTemplate('<style>.a{content:"{{logo}}"}</style>'), /logo is not allowed inside <style>/);
});

test('S3: a block cannot open or close a <style> element', () => {
	for (const template of [
		'<style>{{#if $c}}</style>{{/if}}',
		'{{#if $c}}<style>{{/if}}',
		'<style>{{#if $c}}</style>{{else}}{{/if}}',
	]) {
		assert.throws(() => validateTemplate(template), /a block cannot open or close a <style> element/, template);
	}

	assert.doesNotThrow(() => validateTemplate('<style>{{#if $c}}p{}{{/if}}</style>{{#if $c}}<style></style>{{/if}}'));
});

test('S3: deeply nested brackets are checked in one pass', () => {
	const value = '('.repeat(200_000) + ')'.repeat(200_000);
	const started = performance.now();

	assert.equal(css('<style>.a{x:{{ $c }}}</style>', value), `<style>.a{x:${value}}</style>`);
	assert.ok(performance.now() - started < 2_000, 'time grows with the length, not its square');
});

test('S3: an open quote or mismatched brackets are escaped', () => {
	for (const value of ['(")', "[']", '([)]', '(', ')(']) {
		assert.doesNotMatch(css('<style>.a{x:{{ $c }}}</style>', value), /["'()[\]]/, value);
	}
});

test('S3: markers stay rejected in style attributes', () => {
	assert.throws(() => validateTemplate('<p style="color:{{ $c }}">x</p>'), /inside HTML attributes/);
});

test('S3: a value in CSS code that cannot break out prints verbatim', () => {
	for (const value of ['12px/1.5 Georgia', '1 / 2', 'translate(10px, 5px)', '"Helvetica Neue", Arial']) {
		// The quotes, escapes and comments before the marker are all closed, so it sits in code.
		const before = '<style>/* it\'s */.a::after{content:"\\"/*"}.b{x:';

		assert.equal(css(`${before}{{ $c }}}</style>`, value), `${before}${value}}</style>`);
	}
});

test('S3: a value that could break out of CSS code is escaped', () => {
	for (const value of ['red} body{display:none', 'a; color:red', 'x) ', ')x(', '[x', '"x', "a'", 'a\nb', 'a /* b', 'a */ b', '@x y', 'a\\ b']) {
		assert.doesNotMatch(css('<style>.a{x:{{ $c }}}</style>', value), /x:[^\\]*\}<\/style>/, value);
	}
});

test('S3: a value in a CSS string or comment is escaped even when safe in code', () => {
	for (const [open, close] of [['content:"', '"'], ["content:'\\' ", "'"], ['/* ', ' */']]) {
		assert.equal(
			css(`<style>.a{${open}{{ $c }}${close}}</style>`, 'a "b"'),
			`<style>.a{${open}a\\20 \\22 b\\22 ${close}}</style>`,
		);
	}
});
