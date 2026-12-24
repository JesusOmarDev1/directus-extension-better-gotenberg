import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/** S16: the generating state is a self-composing sheet sized to the stage, honest and accessible. */

async function componentSource() {
	return readFile(new URL('../../src/interface/interface.vue', import.meta.url), 'utf8');
}

function loaderMarkup(source) {
	const start = source.indexOf('class="preview-message preview-loading"');
	const end = source.indexOf('class="preview-message preview-error"');
	assert.ok(start > 0 && end > start, 'the loading block exists');
	return source.slice(start, end);
}

test('S16: the status message keeps the catalog string and the sheet is decorative', async () => {
	const markup = loaderMarkup(await componentSource());

	assert.match(markup, /^class="preview-message preview-loading" role="status"/);
	assert.match(markup, /<p>\{\{ ui\('interface\.preview_generating'\) \}\}<\/p>/);
	assert.match(markup, /<div class="preview-skeleton" aria-hidden="true">/);
	assert.match(markup, /class="skeleton-table"/, 'the sheet carries a small table');
	assert.doesNotMatch(markup, /%|progressbar|<progress/, 'no fake progress');
});

test('S16: the sheet is sized from the stage in both directions', async () => {
	const source = await componentSource();

	assert.match(source, /\.preview-loading \{[^}]*container-type:\s*size/);
	assert.match(source, /--sheet:\s*min\([^;]*100cqw[^;]*100cqh[^;]*\);/);
});

test('S16: reduced motion leaves a complete static sheet', async () => {
	const source = await componentSource();
	const reduced = source.slice(source.indexOf('@media (prefers-reduced-motion: reduce)'), source.indexOf('</style>'));

	assert.match(reduced, /\.preview-skeleton i \{ animation: none; \}/);
	assert.match(reduced, /\.preview-skeleton::after \{ display: none; \}/);
	assert.doesNotMatch(
		source,
		/\.preview-skeleton i \{[^}]*(?:opacity:\s*0|clip-path|transform)/,
		'the resting state is fully drawn; only the animation hides content',
	);
});
