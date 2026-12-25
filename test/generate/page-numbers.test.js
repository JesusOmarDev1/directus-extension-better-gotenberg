import test from 'node:test';
import assert from 'node:assert/strict';

import { composeDocument } from '../../src/generate/document.ts';

const CSS = `@page {
  margin: 20mm;
  @bottom-center { content: "Page " counter(page) " of " counter(pages); }
}`;

test('S5: a page counter in a margin box reaches the converter unchanged', () => {
	const { assets } = composeDocument({ renderedHtml: '<p>x</p>', templateCss: CSS });

	assert.equal(assets.find((asset) => asset.name === 'template.css')?.text, CSS);
});
