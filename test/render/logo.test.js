import test from 'node:test';
import assert from 'node:assert/strict';

import {
	compileTemplate,
	renderCompiledTemplate,
	renderTemplate,
	validateTemplate,
	TemplateError,
} from '../../src/render/index.ts';

/**
 * The template logo example published in docs/template-syntax.md. The same string
 * is rendered here so the documentation stays a contract.
 */
export const DOC_LOGO_TEMPLATE = `<header>
  {{logo}}
  <strong>{{ $company }}</strong>
</header>`;

const PNG_DATA_URI =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const ATTRIBUTE = /markers are not allowed inside HTML attributes/;

function spiedRecord(record) {
	const state = { touched: false };
	const proxy = new Proxy(record, {
		get(target, key, receiver) {
			state.touched = true;
			return Reflect.get(target, key, receiver);
		},
		getOwnPropertyDescriptor(target, key) {
			state.touched = true;
			return Reflect.getOwnPropertyDescriptor(target, key);
		},
		ownKeys(target) {
			state.touched = true;
			return Reflect.ownKeys(target);
		},
		has(target, key) {
			state.touched = true;
			return Reflect.has(target, key);
		},
	});

	return { proxy, state };
}

test('S2: the documented {{logo}} marker renders the fixed decorative image inside text positions', () => {
	const rendered = renderTemplate(DOC_LOGO_TEMPLATE, { company: 'ACME <S.A.>' }, { logo: PNG_DATA_URI });

	assert.equal(
		rendered,
		`<header>
  <img class="pdf-logo" src="${PNG_DATA_URI}" alt="">
  <strong>ACME &lt;S.A.&gt;</strong>
</header>`,
	);
	assert.match(rendered, /class="pdf-logo"/, 'the class is fixed');
	assert.match(rendered, /alt=""/, 'the logo is decorative, so its alt text is empty');
	assert.doesNotMatch(rendered, /ACME[^<]*<\/img>/, 'record data never enters the logo markup');
});

test('S2: the documented {{logo}} example renders the marker empty when no logo is configured', () => {
	const rendered = renderTemplate(DOC_LOGO_TEMPLATE, { company: 'ACME' });

	assert.equal(
		rendered,
		['<header>', '  ', '  <strong>ACME</strong>', '</header>'].join('\n'),
		'the marker disappears and the surrounding whitespace is preserved',
	);
	assert.doesNotMatch(rendered, /pdf-logo|<img/, 'no logo markup is added when no logo is configured');
});

test('S2: {{logo}} works in the body, header and footer syntax and accepts surrounding spaces', () => {
	const logo = `<img class="pdf-logo" src="${PNG_DATA_URI}" alt="">`;

	for (const source of ['<p>{{logo}}</p>', '<header>{{ logo }}</header>', '<footer>{{logo}}</footer>']) {
		const expected = source.replace('{{ logo }}', logo).replace('{{logo}}', logo);

		assert.equal(renderTemplate(source, {}, { logo: PNG_DATA_URI }), expected, source);
	}
});

test('S2: a compiled template reuses the logo markup across records without re-reading or mixing data', () => {
	const nodes = compileTemplate('<p>{{logo}}{{ $name }}</p>');

	const first = renderCompiledTemplate(nodes, { name: 'Uno' }, { logo: PNG_DATA_URI });
	const second = renderCompiledTemplate(nodes, { name: 'Dos' }, { logo: PNG_DATA_URI });
	const bare = renderCompiledTemplate(nodes, { name: 'Tres' });

	assert.match(first, /class="pdf-logo"/);
	assert.match(first, /Uno<\/p>$/);
	assert.match(second, /Dos<\/p>$/);
	assert.equal(bare, '<p>Tres</p>', 'the marker is empty when no logo is supplied');
	assert.equal(renderTemplate('<p>{{logo}}</p>', {}, { logo: null }), '<p></p>');
});

test('S2: {{logo}} inside an HTML attribute is rejected before any record is read', () => {
	const { proxy, state } = spiedRecord({ name: 'Alicia' });

	assert.throws(() => renderTemplate('<img src="{{logo}}">', proxy), (error) => {
		assert.ok(error instanceof TemplateError);
		assert.match(error.message, ATTRIBUTE);
		return true;
	});
	assert.throws(() => renderTemplate('<a href={{logo}}>x</a>', proxy), ATTRIBUTE);
	assert.equal(state.touched, false, 'parsing refuses the template before reading a record');
});

test('S2: logo markup escapes its source and never lets a logo value break out of the attribute', () => {
	const rendered = renderTemplate('<p>{{logo}}</p>', {}, { logo: 'data:image/png;base64,abc" onerror="alert(1)' });

	assert.equal(
		rendered,
		'<p><img class="pdf-logo" src="data:image/png;base64,abc&quot; onerror=&quot;alert(1)" alt=""></p>',
	);
	assert.equal(rendered.includes('" onerror="'), false, 'the escaped value stays inside src');
});

test('S2: {{logo}} is a valid marker without a record and {{ $logo }} stays a field marker', () => {
	assert.equal(validateTemplate('{{logo}}'), undefined);
	assert.equal(renderTemplate('{{ $logo }}', { logo: 'Field value' }), 'Field value');
	assert.throws(() => validateTemplate('{{#if logo}}x{{/if}}'), /unknown marker/, 'logo is not a field path');
});
