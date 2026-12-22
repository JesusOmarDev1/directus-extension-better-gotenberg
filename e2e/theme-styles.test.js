import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

import { composeDocument } from '../src/generate/document.ts';
import { THEME_SEEDS } from '../src/shared/schema/definition.ts';

/**
 * S1/S2: the pilot presets (Professional and Modern) style common HTML in print media.
 *
 * The test composes the real production document with `composeDocument`, inlines the
 * composed stylesheet assets in their production order and renders the same HTML in
 * Chromium print media with no template CSS. It asserts observable computed styles and
 * geometry, never screenshots, so a preset that only declares custom properties without
 * consuming them fails.
 */

const PILOT_THEMES = ['Professional', 'Modern'];

const FIXTURE_HTML = `<article>
  <h1>Quarterly Report</h1>
  <h2>Revenue Summary</h2>
  <p>This document exercises the common HTML elements a template produces: headings, paragraphs, a table, code and a quotation.</p>
  <table>
    <thead>
      <tr><th>Region</th><th>Revenue</th><th>Growth</th></tr>
    </thead>
    <tbody>
      <tr><td>North</td><td>1200</td><td>12%</td></tr>
      <tr><td>South</td><td>980</td><td>8%</td></tr>
      <tr><td>West</td><td>1430</td><td>15%</td></tr>
    </tbody>
  </table>
  <p>Use <code>npm test</code> to run the suite.</p>
  <pre><code>const total = rows.reduce((sum, row) =&gt; sum + row.amount, 0);</code></pre>
  <blockquote>
    <p>Good design is as little design as possible.</p>
  </blockquote>
  <ul>
    <li>First item</li>
    <li>Second item</li>
  </ul>
  <hr>
  <p><a href="#details">See details</a></p>
</article>`;

const ACCENT_SELECTORS = ['body', 'h1', 'h2', 'a', 'table', 'th', 'td', 'pre', 'code', 'blockquote', 'hr', 'li'];
const ACCENT_PROPERTIES = [
  'color',
  'backgroundColor',
  'backgroundImage',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
  'textDecorationColor',
  'boxShadow',
];

let browser;
let page;

function themeByName(name) {
  const theme = THEME_SEEDS.find((candidate) => candidate.name === name);
  assert.ok(theme, `THEME_SEEDS contains the ${name} preset`);
  return theme;
}

function compose({ themeCss = null, templateCss = null } = {}) {
  const document = composeDocument({ renderedHtml: FIXTURE_HTML, themeCss, templateCss });
  const expected = ['global.css'];
  if (themeCss) expected.push('theme.css');
  if (templateCss) expected.push('template.css');
  assert.deepEqual(
    document.assets.map((asset) => asset.name),
    expected,
    'the composed document carries the production stylesheet order',
  );
  return document;
}

function inlineAssets(document) {
  let html = document.html;
  for (const asset of document.assets) {
    const link = `<link rel="stylesheet" href="${asset.name}">`;
    assert.ok(html.includes(link), `the composed document links ${asset.name}`);
    html = html.replace(link, () => `<style data-asset="${asset.name}">\n${asset.text}\n</style>`);
  }
  assert.doesNotMatch(html, /<link rel="stylesheet"/, 'every stylesheet link is inlined');
  return html;
}

async function render({ themeCss = null, templateCss = null } = {}) {
  const document = compose({ themeCss, templateCss });
  await page.setContent(inlineAssets(document), { waitUntil: 'load' });
  return measure();
}

async function measure() {
  return page.evaluate(() => {
    const read = (selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`The fixture is missing ${selector}`);
      const computed = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const px = (value) => {
        const parsed = Number.parseFloat(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      return {
        fontFamily: computed.fontFamily,
        fontStyle: computed.fontStyle,
        letterSpacing: computed.letterSpacing === 'normal' ? 0 : px(computed.letterSpacing),
        textTransform: computed.textTransform,
        color: computed.color,
        backgroundColor: computed.backgroundColor,
        borderTopWidth: px(computed.borderTopWidth),
        borderTopStyle: computed.borderTopStyle,
        borderTopColor: computed.borderTopColor,
        borderRightWidth: px(computed.borderRightWidth),
        borderRightStyle: computed.borderRightStyle,
        borderRightColor: computed.borderRightColor,
        borderBottomWidth: px(computed.borderBottomWidth),
        borderBottomStyle: computed.borderBottomStyle,
        borderBottomColor: computed.borderBottomColor,
        borderLeftWidth: px(computed.borderLeftWidth),
        borderLeftStyle: computed.borderLeftStyle,
        borderLeftColor: computed.borderLeftColor,
        borderCollapse: computed.borderCollapse,
        borderRadius: px(computed.borderTopLeftRadius),
        paddingTop: px(computed.paddingTop),
        paddingLeft: px(computed.paddingLeft),
        width: box.width,
        height: box.height,
      };
    };
    return {
      media: {
        print: window.matchMedia('print').matches,
        screen: window.matchMedia('screen').matches,
      },
      documentHeight: document.documentElement.scrollHeight,
      documentWidth: document.documentElement.scrollWidth,
      body: read('body'),
      h1: read('h1'),
      table: read('table'),
      th: read('th'),
      td: read('td'),
      secondRow: read('tbody tr:nth-child(2)'),
      pre: read('pre'),
      inlineCode: read('p code'),
      blockquote: read('blockquote'),
    };
  });
}

function hasVisibleBorder(style) {
  return [
    ['borderTopWidth', 'borderTopStyle'],
    ['borderRightWidth', 'borderRightStyle'],
    ['borderBottomWidth', 'borderBottomStyle'],
    ['borderLeftWidth', 'borderLeftStyle'],
  ].some(([width, lineStyle]) => style[width] > 0 && style[lineStyle] !== 'none');
}

function geometrySnapshot(measurement) {
  return {
    documentHeight: measurement.documentHeight,
    documentWidth: measurement.documentWidth,
    h1Width: measurement.h1.width,
    h1Height: measurement.h1.height,
    tableHeight: measurement.table.height,
    tableWidth: measurement.table.width,
    preHeight: measurement.pre.height,
    blockquoteHeight: measurement.blockquote.height,
  };
}

function assertGeometryDiffers(left, right, message) {
  const leftGeometry = geometrySnapshot(left);
  const rightGeometry = geometrySnapshot(right);
  const changed = Object.keys(leftGeometry).filter(
    (key) => Math.abs(leftGeometry[key] - rightGeometry[key]) > 1,
  );
  assert.ok(
    changed.length > 0,
    `${message} (${JSON.stringify(leftGeometry)} vs ${JSON.stringify(rightGeometry)})`,
  );
}

function withAccent(css, color) {
  const pattern = /(--pdf-accent\s*:\s*)([^;]+)(;)/;
  assert.match(css, pattern, 'the preset CSS declares --pdf-accent');
  return css.replace(pattern, (_match, prefix, _value, suffix) => `${prefix}${color}${suffix}`);
}

async function accentSnapshot() {
  return page.evaluate(
    ({ selectors, properties }) => {
      const snapshot = {};
      for (const selector of selectors) {
        const element = document.querySelector(selector);
        if (!element) continue;
        const computed = getComputedStyle(element);
        snapshot[selector] = {};
        for (const property of properties) snapshot[selector][property] = computed[property];
      }
      return snapshot;
    },
    { selectors: ACCENT_SELECTORS, properties: ACCENT_PROPERTIES },
  );
}

before(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  await page.emulateMedia({ media: 'print' });
});

after(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
});

test('S1: the pilot presets style common HTML in print media', async () => {
  const baseline = await render();
  assert.equal(baseline.media.print, true, 'Chromium renders the composed document in print media');
  assert.equal(baseline.media.screen, false, 'Chromium is not in screen media');

  for (const name of PILOT_THEMES) {
    const theme = themeByName(name);
    const themed = await render({ themeCss: theme.css });

    assert.notEqual(themed.body.fontFamily, baseline.body.fontFamily, `${name}: body uses the preset font stack`);
    assert.notEqual(themed.h1.color, baseline.h1.color, `${name}: headings use the preset accent`);
    assert.notEqual(themed.h1.textTransform, baseline.h1.textTransform, `${name}: headings use the preset transform`);
    assert.notEqual(themed.h1.letterSpacing, baseline.h1.letterSpacing, `${name}: headings use the preset letter spacing`);
    assertGeometryDiffers(themed, baseline, `${name}: the preset changes document layout`);

    const tableStyled =
      hasVisibleBorder(themed.table) ||
      hasVisibleBorder(themed.th) ||
      hasVisibleBorder(themed.td) ||
      themed.th.backgroundColor !== baseline.th.backgroundColor ||
      themed.secondRow.backgroundColor !== baseline.secondRow.backgroundColor ||
      themed.th.paddingTop > baseline.th.paddingTop ||
      themed.th.paddingLeft > baseline.th.paddingLeft ||
      themed.td.paddingTop > baseline.td.paddingTop ||
      themed.td.paddingLeft > baseline.td.paddingLeft ||
      themed.table.borderCollapse !== baseline.table.borderCollapse ||
      Math.abs(themed.table.height - baseline.table.height) > 1;
    assert.ok(tableStyled, `${name}: tables get preset styling (borders, striping, header or padding)`);

    assert.ok(
      themed.pre.backgroundColor !== baseline.pre.backgroundColor ||
        themed.pre.paddingTop > baseline.pre.paddingTop ||
        themed.pre.paddingLeft > baseline.pre.paddingLeft ||
        hasVisibleBorder(themed.pre) ||
        themed.pre.color !== baseline.pre.color ||
        themed.pre.borderRadius > baseline.pre.borderRadius ||
        themed.pre.fontFamily !== baseline.pre.fontFamily,
      `${name}: code blocks get visible styling`,
    );
    assert.notEqual(themed.pre.fontFamily, themed.body.fontFamily, `${name}: code blocks use a distinct font family`);
    assert.ok(
      themed.inlineCode.backgroundColor !== baseline.inlineCode.backgroundColor ||
        themed.inlineCode.paddingTop > baseline.inlineCode.paddingTop ||
        themed.inlineCode.paddingLeft > baseline.inlineCode.paddingLeft ||
        hasVisibleBorder(themed.inlineCode) ||
        themed.inlineCode.color !== baseline.inlineCode.color ||
        themed.inlineCode.fontFamily !== baseline.inlineCode.fontFamily,
      `${name}: inline code gets visible styling`,
    );

    assert.ok(
      themed.blockquote.borderLeftWidth > baseline.blockquote.borderLeftWidth ||
        themed.blockquote.paddingLeft > baseline.blockquote.paddingLeft ||
        themed.blockquote.backgroundColor !== baseline.blockquote.backgroundColor ||
        themed.blockquote.fontStyle !== baseline.blockquote.fontStyle ||
        themed.blockquote.color !== baseline.blockquote.color,
      `${name}: blockquotes get visible styling`,
    );
  }
});

test('S1: Professional and Modern render meaningfully different documents', async () => {
  const professional = await render({ themeCss: themeByName('Professional').css });
  const modern = await render({ themeCss: themeByName('Modern').css });

  assert.notEqual(professional.h1.color, modern.h1.color, 'the two presets use different accent colors');
  assert.notEqual(professional.h1.textTransform, modern.h1.textTransform, 'the two presets treat headings differently');
  assert.notEqual(professional.h1.letterSpacing, modern.h1.letterSpacing, 'the two presets space headings differently');
  assertGeometryDiffers(professional, modern, 'the two presets lay the document out differently');

  const tableProperties = [
    'borderTopColor',
    'borderTopWidth',
    'borderCollapse',
    'paddingTop',
    'paddingLeft',
    'backgroundColor',
  ];
  const tableDiffers =
    tableProperties.some((property) => professional.th[property] !== modern.th[property]) ||
    tableProperties.some((property) => professional.td[property] !== modern.td[property]) ||
    Math.abs(professional.table.height - modern.table.height) > 1;
  assert.ok(tableDiffers, 'the two presets style tables differently');
});

test('S2: editing the preset CSS accent changes the rendered document', async () => {
  const theme = themeByName('Professional');
  const editedCss = withAccent(theme.css, '#ff00aa');
  assert.notEqual(editedCss, theme.css, 'the accent edit changes the preset CSS');

  await render({ themeCss: theme.css });
  const original = await accentSnapshot();
  await render({ themeCss: editedCss });
  const edited = await accentSnapshot();

  const changes = [];
  let newAccentVisible = false;
  for (const selector of Object.keys(original)) {
    for (const property of ACCENT_PROPERTIES) {
      const before = original[selector][property];
      const after = edited[selector][property];
      if (before !== after) {
        changes.push({ selector, property, before, after });
        if (after.includes('255, 0, 170')) newAccentVisible = true;
      }
    }
  }
  assert.ok(changes.length > 0, 'editing --pdf-accent changes at least one rendered color');
  assert.ok(newAccentVisible, `the edited accent color is rendered (${JSON.stringify(changes)})`);
});

test('S2: template CSS overrides the preset in the composed document', async () => {
  const theme = themeByName('Professional');
  const baseline = await render();
  const themed = await render({ themeCss: theme.css });
  assert.notEqual(themed.h1.color, baseline.h1.color, 'the preset colors headings before any template override');

  const overridden = await render({
    themeCss: theme.css,
    templateCss: 'h1 { color: #00ff00; text-transform: none; }',
  });
  assert.equal(overridden.h1.color, 'rgb(0, 255, 0)', 'template CSS overrides the preset heading color');
  assert.equal(overridden.h1.textTransform, 'none', 'template CSS overrides the preset heading transform');
});
