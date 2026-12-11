import test from 'node:test';
import assert from 'node:assert/strict';

import { renderTemplate } from '../../src/render/index.ts';

const ATTRIBUTE = /no se permiten marcadores dentro de atributos HTML/;

/** A record that records every access, so a test can prove no data was read. */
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

test('S5: a marker in a quoted attribute value errors before data loads', () => {
	const { proxy, state } = spiedRecord({ name: 'Alicia' });

	assert.throws(() => renderTemplate('<a href="{{ $name }}">x</a>', proxy), ATTRIBUTE);
	assert.equal(state.touched, false, 'the record must not be read');
});

test('S5: a marker in an unquoted attribute errors before data loads', () => {
	const { proxy, state } = spiedRecord({ name: 'Alicia' });

	assert.throws(() => renderTemplate('<a href={{ $name }}>x</a>', proxy), ATTRIBUTE);
	assert.equal(state.touched, false, 'the record must not be read');
});

test('S5: a ">" inside a quoted attribute does not end the tag early', () => {
	const { proxy, state } = spiedRecord({ name: 'Alicia' });

	assert.throws(() => renderTemplate('<div title="a > b" class="{{ $name }}">x</div>', proxy), ATTRIBUTE);
	assert.equal(state.touched, false, 'the record must not be read');
});

test('S5: a marker in text is not mistaken for an attribute marker', () => {
	assert.equal(renderTemplate('<p>2 < 3 {{ $name }}</p>', { name: 'ok' }), '<p>2 < 3 ok</p>');
});
