import test from 'node:test';
import assert from 'node:assert/strict';

import { compileTemplate, validateTemplate, TemplateError, TEMPLATE_SYNTAX, renderCompiledTemplate, renderTemplate } from '../../src/render/index.ts';

const padded = (padTo) => `{{#each $lines padTo=${padTo}}}[{{blank}}]{{/each}}`;

test('S1: padTo accepts the inclusive 1000 boundary at compile time', () => {
	assert.equal(validateTemplate(padded(1000)), undefined);
	assert.ok(Array.isArray(compileTemplate(padded(1000))));
});

test('S1: padTo above 1000 fails at compile time', () => {
	for (const run of [validateTemplate, compileTemplate]) {
		assert.throws(
			() => run(padded(1001)),
			(error) => {
				assert.ok(error instanceof TemplateError);
				assert.equal(error.code, TEMPLATE_SYNTAX);
				assert.match(error.message, /padTo cannot exceed 1000/);
				return true;
			},
		);
	}
});

test('S29: compiled nodes stay reusable and renderTemplate is preserved', () => {
	const nodes = compileTemplate('{{ $x }}');
	assert.throws(() => renderCompiledTemplate(nodes, {}), (error) => error.code === 'PDF_STUDIO_TEMPLATE_VALUE');
	assert.equal(renderCompiledTemplate(nodes, { x: 5 }), '5');
	assert.equal(renderCompiledTemplate(nodes, { x: 6 }), '6');
	assert.equal(renderTemplate('{{ $x }}', { x: 7 }), '7');
});
