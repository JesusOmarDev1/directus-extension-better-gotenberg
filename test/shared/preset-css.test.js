import test from 'node:test';
import assert from 'node:assert/strict';

import { presetCssViolations } from '../../src/shared/schema/preset-css.ts';
import { THEME_SEEDS } from '../../src/shared/schema/definition.ts';

/**
 * S14: a preset seed is CSS this bundle ships, so what it may contain is closed and
 * checked — `:root` custom properties plus a small set of element selectors, never
 * `!important`, never `@page`, and never an id or a class that could collide with a
 * template's own classes. An operator's edited theme row is ordinary theme CSS and is not
 * validated here.
 */

test('S14: every seeded preset passes the preset CSS validator', () => {
	for (const theme of THEME_SEEDS) {
		assert.deepEqual(presetCssViolations(theme.css), [], `${theme.name} carries CSS the contract forbids`);
	}
});

test('S14: a preset may not use !important', () => {
	const violations = presetCssViolations(':root { --pdf-accent: #14213d; }\nh1 { color: #14213d !important; }');

	assert.equal(violations.length, 1);
	assert.match(violations[0], /!important/);
});

test('S14: a preset may not define @page, not even with a CSS escape', () => {
	assert.equal(presetCssViolations('@page { size: A4 landscape; }').length, 1);
	assert.match(presetCssViolations('@page { margin: 0; }')[0], /@page/);
	assert.equal(presetCssViolations('@p\\61 ge { margin: 0; }').length, 1, 'the escaped spelling is caught too');
});

test('S14: a preset may not select by id', () => {
	const violations = presetCssViolations(':root { --pdf-accent: #0f62fe; }\n#total { color: #0f62fe; }');

	assert.equal(violations.length, 1);
	assert.match(violations[0], /#total/);
});

test('S14: a preset may not select a class the bundle does not own', () => {
	const violations = presetCssViolations('.card, .num { text-align: right; }');

	assert.equal(violations.length, 2, 'both foreign classes are named');
	assert.match(violations.join('\n'), /\.card/);
	assert.match(violations.join('\n'), /\.num/);
});

test('S14: every allowed element selector, the two wrapper classes and :root pass', () => {
	const css = `:root { --pdf-accent: #0f766e; }
body { font-family: var(--font-inter, "Inter"), monospace; }
h1, h2, h3, h4, h5, h6 { font-weight: 900; }
p { margin: 0 0 6pt; }
table { width: 100%; border-collapse: collapse; }
thead { background: #f8fafc; }
tr:nth-child(even) { background: #f1f5f9; }
th, td { padding: 3pt 5pt; text-align: left; }
pre, code { font-family: var(--font-jetbrains-mono, "JetBrains Mono"), monospace; }
pre > code { padding: 0; }
ol, ul, li { margin: 0 0 4pt 16pt; }
blockquote { border-left: 3pt solid #e2e8f0; }
hr { border: 0; border-top: 1px solid #e2e8f0; }
a { color: #0f766e; }
img { max-width: 100%; }
.pdf-studio-header, .pdf-studio-footer { font-size: 8pt; }
table th { letter-spacing: 0.08em; }`;

	assert.deepEqual(presetCssViolations(css), []);
});

test('S14: a comment or a string never counts as a violation', () => {
	const css = `:root { --pdf-accent: #0f766e; --pdf-note: "!important"; }
/* A template writes <td class="num">, so td.num { text-align: right !important; } is the
   template's business, and #total too. */
pre { color: #e2e8f0; }`;

	assert.deepEqual(presetCssViolations(css), []);
});
