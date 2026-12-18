import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../src/', import.meta.url);

test('S46: globals.css exposes pdf-prefixed utilities and keeps every selector out of the host namespace', async () => {
	const css = await readFile(new URL('styles/globals.css', root), 'utf8');
	const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
	const selectors = [...rules.matchAll(/([^{}]+)\{/g)].map((match) => match[1].trim());

	assert.ok(selectors.length > 0, 'the utility stylesheet has rules');

	for (const selectorList of selectors) {
		for (const selector of selectorList.split(',')) {
			assert.match(selector.trim(), /^\.pdf-[a-z0-9-]+$/, `selector "${selector.trim()}" stays in the pdf- namespace`);
		}
	}

	for (const utility of ['pdf-flex', 'pdf-flex-col', 'pdf-gap-2', 'pdf-p-3', 'pdf-text-sm', 'pdf-text-muted', 'pdf-border', 'pdf-rounded']) {
		assert.match(rules, new RegExp(`\\.${utility}\\b`), `${utility} is available`);
	}

	assert.match(rules, /var\(--theme--primary\b/, 'colors follow the Directus theme variables');
	assert.doesNotMatch(rules, /@tailwind|@apply/, 'the layer is plain CSS, not Tailwind');
});

test('S46: both app entries load the shared utility stylesheet', async () => {
	for (const entry of ['interface/index.ts', 'layout/index.ts']) {
		const source = await readFile(new URL(entry, root), 'utf8');

		assert.match(source, /import '\.\.\/styles\/globals\.css';/, `${entry} imports globals.css`);
	}
});
