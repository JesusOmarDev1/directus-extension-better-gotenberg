import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate, validateTemplate } from '../../src/render/index.ts';

test('S4: a comment holding quotes parses and stays preserved', () => {
	for (const comment of ["<!-- don't -->", '<!-- a "b -->', "<!-- <p title=' -->", "<!-- don't --!>"]) {
		assert.equal(renderTemplate(`${comment}\n<p>{{ $a }}</p>`, { a: 'x' }), `${comment}\n<p>x</p>`);
	}
});

test('S4: a marker inside a comment is accepted and cannot close the comment', () => {
	assert.equal(renderTemplate('<!-- {{ $a }} -->', { a: 'x' }), '<!-- x -->');
	assert.equal(renderTemplate('<!-- {{ $a }} -->', { a: '--><p>' }), '<!-- --&gt;&lt;p&gt; -->');
	assert.equal(renderTemplate("<!-- don't {{ $a }} -->", { a: '--!>' }), "<!-- don't --!&gt; -->");
});

test('S4: <!--> and <!---> are complete comments, so a following <style> gets CSS escaping', () => {
	for (const comment of ['<!-->', '<!--->', '<!-- a --!>']) {
		const template = `${comment}<style>.a{color:{{ $c }}}</style><!-- b -->`;

		assert.equal(renderTemplate(template, { c: 'red}' }), `${comment}<style>.a{color:red\\7d }</style><!-- b -->`, comment);
	}
});

test('S4: markers stay rejected in an attribute after a comment', () => {
	assert.throws(() => validateTemplate("<!-- don't --><p title='{{ $a }}'>x</p>"), /inside HTML attributes/);
});

test('S4: the comment example published in docs/template-syntax.md', () => {
	assert.equal(renderTemplate("<!-- don't edit: {{ $number }} -->", { number: 'OS-104' }), "<!-- don't edit: OS-104 -->");
});

test('S4: <!-- inside <textarea> or <title> is text, so later attribute markers stay rejected', () => {
	for (const open of ['<textarea><!--</textarea>', '<TITLE><!--</TITLE>', '<textarea><!--']) {
		assert.throws(() => validateTemplate(`${open}</textarea><p title='{{ $a }}'>x</p>`), /inside HTML attributes/, open);
	}
});
