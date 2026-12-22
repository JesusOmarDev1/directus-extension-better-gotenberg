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

/** Every seeded preset ships a complete print design over the common HTML elements (S1–S2). */
function allPresets() {
	return Object.fromEntries(THEME_SEEDS.map((theme) => [theme.name, theme.css]));
}

/** The CSS of one preset by its seeded name. */
function presetCss(name) {
	const theme = THEME_SEEDS.find((candidate) => candidate.name === name);

	assert.ok(theme, `THEME_SEEDS contains the ${name} preset`);
	return theme.css;
}

/** A stylesheet without comments, so assertions match rules and not prose. */
function rulesOf(css) {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Every selector of every rule, with selector lists split and `@` preludes skipped. */
function selectorsOf(css) {
	return [...rulesOf(css).matchAll(/([^{}]+)\{/g)]
		.flatMap((match) => (match[1] ?? '').split(','))
		.map((selector) => selector.trim())
		.filter((selector) => selector !== '' && !selector.startsWith('@'));
}

/** The first declaration of `property` in the rules that name one exact selector. */
function declaration(css, selector, property) {
	for (const match of rulesOf(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selectors = (match[1] ?? '').split(',').map((entry) => entry.trim());

		if (!selectors.includes(selector)) continue;

		const found = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`).exec(match[2] ?? '');

		if (found) return found[1].trim();
	}

	return null;
}

const REQUIRED_SELECTORS = [
	'body', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'strong', 'em',
	'ul', 'ol', 'li', 'blockquote', 'a', 'hr', 'code', 'pre', 'figure', 'figcaption', 'img',
	'table', 'thead', 'tbody', 'tr', 'th', 'td',
	'.pdf-studio-header', '.pdf-studio-footer', '.pdf-note', '.pdf-total', '.pdf-status',
];

test('S1–S2: the allowlist grew by exactly the selectors the full print designs need', () => {
	const added = `strong, em { font-weight: 700; }
figure, figcaption { margin: 0; }
tbody tr:nth-child(even) { background: #f5f1fe; }
.pdf-note { color: #55637a; }
.pdf-total { text-align: right; }
.pdf-status { border: 1pt solid #1f3a5f; }`;

	assert.deepEqual(presetCssViolations(added), []);

	for (const selector of ['span', 'section', 'div', '.card', '.num']) {
		const violations = presetCssViolations(`${selector} { color: #000000; }`);

		assert.equal(violations.length, 1, `${selector} stays outside the preset allowlist`);
		assert.match(violations[0], new RegExp(selector.replace('.', '\\.')));
	}
});

test('S1–S2: every seeded preset covers the common HTML content elements', () => {
	for (const [name, css] of Object.entries(allPresets())) {
		const selectors = selectorsOf(css);

		for (const required of REQUIRED_SELECTORS) {
			assert.ok(
				selectors.some((selector) => selector === required || selector.startsWith(`${required} `)),
				`${name} styles ${required}`,
			);
		}
	}
});

test('seeded presets do not draw the header and footer separator lines', () => {
	for (const [name, css] of Object.entries(allPresets())) {
		assert.equal(declaration(css, '.pdf-studio-header', 'border-bottom'), null, `${name} header separator`);
		assert.equal(declaration(css, '.pdf-studio-footer', 'border-top'), null, `${name} footer separator`);
	}
});

test('S2: every seeded preset keeps every legacy :root token value and consumes every token it declares', () => {
	const legacy = {
		Professional: [
			'--pdf-font-family: var(--font-inter, "Inter"), "Helvetica Neue", Arial, sans-serif;',
			'--pdf-accent: #1f3a5f;',
			'--pdf-heading-transform: uppercase;',
			'--pdf-heading-letter-spacing: 0.04em;',
			'--pdf-table-border: 1px solid #d5dbe3;',
		],
		Modern: [
			'--pdf-font-family: var(--font-inter, "Inter"), system-ui, sans-serif;',
			'--pdf-accent: #5b21b6;',
			'--pdf-heading-transform: lowercase;',
			'--pdf-heading-letter-spacing: 0.01em;',
			'--pdf-table-border: 1px solid #ddd6fe;',
		],
		Corporate: [
			'--pdf-font-family: var(--font-open-sans, "Open Sans"), "Segoe UI", Arial, sans-serif;',
			'--pdf-accent: #0f62fe;',
			'--pdf-heading-transform: none;',
			'--pdf-table-border: 1px solid #c6d3f0;',
			'--pdf-table-header-background: #eaf0fb;',
		],
		Welcoming: [
			'--pdf-font-family: var(--font-roboto, "Roboto"), "Helvetica Neue", Arial, sans-serif;',
			'--pdf-accent: #15803d;',
			'--pdf-heading-transform: none;',
			'--pdf-table-border: 1px solid #d1e7dd;',
		],
		Playful: [
			'--pdf-font-family: var(--font-poppins, "Poppins"), "Trebuchet MS", sans-serif;',
			'--pdf-accent: #b45309;',
			'--pdf-heading-transform: none;',
			'--pdf-heading-letter-spacing: -0.01em;',
			'--pdf-table-border: 1px solid #fcd9a8;',
		],
		Editorial: [
			'--pdf-font-family: var(--font-lato, "Lato"), Georgia, "Times New Roman", serif;',
			'--pdf-accent: #7a5c3e;',
			'--pdf-heading-transform: none;',
			'--pdf-heading-font-style: italic;',
			'--pdf-table-border: 1px solid #e4dbd0;',
		],
		Executive: [
			'--pdf-font-family: var(--font-lato, "Lato"), "Helvetica Neue", Arial, sans-serif;',
			'--pdf-accent: #14213d;',
			'--pdf-heading-transform: uppercase;',
			'--pdf-heading-letter-spacing: 0.1em;',
			'--pdf-table-border: 1px solid #ccd2e0;',
		],
		Technical: [
			'--pdf-font-family: var(--font-geist, "Geist"), system-ui, sans-serif;',
			'--pdf-accent: #334155;',
			'--pdf-heading-transform: none;',
			'--pdf-table-border: 1px solid #e2e8f0;',
		],
		Software: [
			'--pdf-font-family: var(--font-inter, "Inter"), system-ui, sans-serif;',
			'--pdf-accent: #0f766e;',
			'--pdf-heading-transform: none;',
			'--pdf-table-border: 1px solid #ccfbf1;',
		],
	};

	assert.deepEqual(
		Object.keys(legacy).sort(),
		Object.keys(allPresets()).sort(),
		'every seeded preset has its legacy token declarations pinned',
	);

	for (const [name, css] of Object.entries(allPresets())) {
		for (const declarationText of legacy[name]) {
			assert.ok(css.includes(declarationText), `${name} keeps ${declarationText}`);
		}

		for (const [, token] of css.matchAll(/(--pdf-[a-z0-9-]+)\s*:/g)) {
			assert.ok(new RegExp(`var\\(${token}[,)]`).test(css), `${name} consumes ${token}`);
		}
	}
});

test('S1: Professional is a compact navy grid and Modern a spacious bold striped design', () => {
	const [professional, modern] = [presetCss('Professional'), presetCss('Modern')];

	assert.equal(declaration(professional, 'body', 'line-height'), '1.38');
	assert.equal(declaration(professional, 'body', 'font-size'), '9.5pt');
	assert.equal(declaration(professional, 'th', 'background'), 'var(--pdf-accent)');
	assert.equal(declaration(professional, 'th', 'color'), '#ffffff');
	assert.equal(declaration(professional, 'td', 'border'), 'var(--pdf-table-border)');
	assert.equal(declaration(professional, 'h1', 'border-bottom'), '2pt solid var(--pdf-accent)');

	assert.equal(declaration(modern, 'body', 'line-height'), '1.65');
	assert.equal(declaration(modern, 'body', 'font-size'), '10.5pt');
	assert.equal(declaration(modern, 'th', 'border'), '0');
	assert.equal(declaration(modern, 'td', 'border'), '0');
	assert.equal(declaration(modern, 'tbody tr:nth-child(even)', 'background'), 'var(--pdf-stripe)');
	assert.equal(declaration(modern, 'h1', 'font-size'), '26pt');
	assert.equal(declaration(modern, 'h1', 'font-weight'), '800');

	// The two designs differ in density, weight and layout, not only in hue.
	assert.ok(
		Number(declaration(modern, 'body', 'line-height')) > Number(declaration(professional, 'body', 'line-height')),
		'Modern is more spacious than Professional',
	);
	assert.ok(
		Number.parseFloat(declaration(modern, 'body', 'font-size')) >
			Number.parseFloat(declaration(professional, 'body', 'font-size')),
		'Modern sets a larger body size than Professional',
	);
	assert.ok(
		Number.parseFloat(declaration(modern, 'h1', 'font-size')) >
			Number.parseFloat(declaration(professional, 'h1', 'font-size')),
		'Modern sets a larger display heading than Professional',
	);
	assert.notEqual(declaration(modern, 'td', 'border'), declaration(professional, 'td', 'border'));
	assert.equal(declaration(professional, 'strong', 'color'), 'var(--pdf-accent)');
	assert.equal(declaration(modern, 'strong', 'color'), 'var(--pdf-accent)');
});

test('S1: every seeded preset leaves spans neutral and keeps print pagination rules', () => {
	for (const [name, css] of Object.entries(allPresets())) {
		const selectors = selectorsOf(css);

		assert.ok(
			selectors.every((selector) => !/(?:^|[\s>+~])span(?=$|[\s.:>+~[])/i.test(selector)),
			`${name} paints no span, so a span inherits the surrounding text`,
		);
		assert.equal(declaration(css, 'body', 'color'), 'var(--pdf-ink)');
		assert.equal(declaration(css, 'body', 'font-family'), 'var(--pdf-font-family)');
		assert.equal(declaration(css, 'p', 'orphans'), '3');
		assert.equal(declaration(css, 'p', 'widows'), '3');
		assert.equal(declaration(css, 'h1', 'break-after'), 'avoid');
		assert.equal(declaration(css, 'tr', 'break-inside'), 'avoid');
		assert.equal(declaration(css, 'pre', 'break-inside'), 'avoid');
		assert.equal(declaration(css, 'figure', 'break-inside'), 'avoid');
		assert.equal(declaration(css, 'thead', 'display'), 'table-header-group');
	}
});

test('S1: the nine seeded presets are nine distinct designs, not one design in nine hues', () => {
	const presets = allPresets();
	const density = Object.entries(presets).map(([name, css]) => ({
		name,
		body: `${declaration(css, 'body', 'font-size')} / ${declaration(css, 'body', 'line-height')}`,
		heading: `${declaration(css, 'h1', 'font-size')} / ${declaration(css, 'h1', 'font-weight')}`,
		cells: declaration(css, 'td', 'padding'),
	}));

	assert.deepEqual(Object.keys(presets).sort(), [
		'Corporate', 'Editorial', 'Executive', 'Modern', 'Playful', 'Professional', 'Software', 'Technical', 'Welcoming',
	]);
	assert.equal(
		new Set(density.map((preset) => preset.body)).size,
		density.length,
		'no two presets share the same body size and leading',
	);
	assert.equal(
		new Set(density.map((preset) => preset.body.split(' / ')[0])).size >= 5,
		true,
		'presets spread over at least five body sizes',
	);
	assert.equal(
		new Set(density.map((preset) => preset.heading)).size >= 5,
		true,
		'presets spread over at least five heading sizes and weights',
	);
	assert.equal(
		new Set(density.map((preset) => preset.cells)).size >= 4,
		true,
		'presets spread over at least four cell paddings',
	);
	assert.equal(
		new Set(Object.values(presets)).size,
		density.length,
		'every preset ships its own stylesheet',
	);
});

test('S1: each family preset keeps the character its description names', () => {
	const corporate = presetCss('Corporate');

	// Azure banded rows and a highlighted table header for scanning long line items.
	assert.equal(declaration(corporate, 'th', 'background'), 'var(--pdf-table-header-background)');
	assert.equal(declaration(corporate, 'tbody tr:nth-child(even)', 'background'), 'var(--pdf-shade)');
	assert.equal(declaration(corporate, 'h1', 'text-transform'), 'var(--pdf-heading-transform)');

	const welcoming = presetCss('Welcoming');

	// Warm green with roomy rows: the cells keep the 9pt 10pt padding the seed shipped.
	assert.equal(declaration(welcoming, 'th', 'padding'), '9pt 10pt');
	assert.equal(declaration(welcoming, 'td', 'padding'), '9pt 10pt');

	const playful = presetCss('Playful');

	// Bold geometric headings, negative tracking and rounded table corners.
	assert.equal(declaration(playful, 'h1', 'font-weight'), '700');
	assert.equal(declaration(playful, 'h1', 'letter-spacing'), 'var(--pdf-heading-letter-spacing)');
	assert.equal(declaration(playful, 'table', 'border-collapse'), 'separate');
	assert.equal(declaration(playful, 'table', 'border-radius'), '10px');

	const editorial = presetCss('Editorial');

	// Bronze italic headings over hairline rules.
	assert.equal(declaration(editorial, 'h1', 'font-style'), 'var(--pdf-heading-font-style)');
	assert.equal(declaration(editorial, 'h1', 'font-weight'), '700');
	assert.equal(declaration(editorial, 'h1', 'border-bottom'), '0.5pt solid var(--pdf-rule)');

	const executive = presetCss('Executive');

	// Deep navy, 900 uppercase spaced headings and horizontal-only table rules.
	assert.equal(declaration(executive, 'h1', 'font-weight'), '900');
	assert.equal(declaration(executive, 'h1', 'text-transform'), 'var(--pdf-heading-transform)');
	assert.equal(declaration(executive, 'h1', 'letter-spacing'), 'var(--pdf-heading-letter-spacing)');
	assert.equal(declaration(executive, 'th', 'color'), '#ffffff');
	assert.equal(declaration(executive, 'td', 'border-bottom'), 'var(--pdf-table-border)');

	const technical = presetCss('Technical');

	// Slate mono data labels over dense single-stroke cells.
	assert.equal(declaration(technical, 'th', 'font-family'), 'var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace');
	assert.equal(declaration(technical, 'table', 'font-size'), '9.5pt');
	assert.equal(declaration(technical, 'td', 'padding'), '2.5pt 5pt');
	assert.equal(declaration(technical, 'li', 'margin'), '0');

	const software = presetCss('Software');

	// Teal accents with dark JetBrains Mono code blocks that scroll rather than wrap.
	assert.equal(declaration(software, 'code', 'background'), '#0f172a');
	assert.equal(declaration(software, 'code', 'color'), '#e2e8f0');
	assert.equal(declaration(software, 'pre', 'overflow-x'), 'auto');
});
