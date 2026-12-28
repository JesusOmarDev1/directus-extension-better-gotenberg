import { COLLECTION_TEMPLATE_FIELD, LEGACY_COLLECTION_TEMPLATE_FIELD } from '../template-assignment.ts';
import { OPTIMIZE_PASSES, SEEDED_PASSES } from '../passes.ts';
import { LANGUAGE_TAG_PATTERN, parsePdfSettings } from '../validation.ts';
import { assertPresetSeeds } from './preset-css.ts';
import type { DesiredArchive, DesiredField, DesiredRelation, DesiredSchema, SeedRow, ThemeSeed, TranslationSeed } from './types.ts';

/**
 * The nine preset themes, matched to the families `fonts/` ships.
 *
 * They are inserted only when `pdf_themes` is created (or is still empty), never
 * updated: an edited preset survives every restart. One preset per delivered family, so
 * no preset depends on a font this bundle does not ship: Inter serves Professional,
 * Modern and Software, Lato serves Editorial and Executive, and the other six families
 * carry one preset each.
 *
 * A preset names a delivered family through the variable the composed `fonts.css`
 * publishes (S13): `--font-<directory>`, for example `--font-inter` for `fonts/inter/`.
 * Every reference carries a quoted fallback family, because a bare `var()` that resolves
 * to nothing makes the whole `font-family` declaration invalid at computed-value time:
 * the text would fall back to the engine default instead of the preset's stack. With the
 * fallback the same declaration is valid whether the operator ships `fonts/inter/` or
 * not, and the family is remappable from theme CSS by declaring `--font-inter` there.
 *
 * A preset sets `:root` custom properties plus the element rules its character needs, and every
 * preset carries a complete print stylesheet over the common HTML elements so a plain document
 * is typeset without any template CSS (S1–S2): body, headings, paragraphs, emphasis, lists,
 * code, blockquotes, figures, images, tables, the two shell wrappers and the optional
 * `.pdf-note`, `.pdf-total` and `.pdf-status` classes. Every token a preset declares is consumed
 * by its own stylesheet, and every legacy token keeps the value it shipped with, so an operator
 * can rewrite any of them in the **CSS** field. `assertPresetSeeds` refuses anything outside
 * that contract — `!important`, `@page`, an id, a class the bundle does not own — at module
 * load, so a bad seed cannot ship.
 */
export const THEME_SEEDS: readonly ThemeSeed[] = [
	{
		name: 'Professional',
		description: 'Sans serif sobria, azul marino y titulares en mayúsculas.',
		css: `:root {
  --pdf-font-family: var(--font-inter, "Inter"), "Helvetica Neue", Arial, sans-serif;
  --pdf-accent: #1f3a5f;
  --pdf-heading-transform: uppercase;
  --pdf-heading-letter-spacing: 0.04em;
  --pdf-table-border: 1px solid #d5dbe3;
  --pdf-ink: #16202e;
  --pdf-muted: #55637a;
  --pdf-rule: #c5d0de;
  --pdf-shade: #eef2f7;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 9.5pt;
  line-height: 1.38;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 14pt 0 6pt;
  color: var(--pdf-accent);
  font-weight: 700;
  line-height: 1.2;
  text-transform: var(--pdf-heading-transform);
  letter-spacing: var(--pdf-heading-letter-spacing);
  break-after: avoid;
}
h1 {
  font-size: 16pt;
  padding-bottom: 4pt;
  border-bottom: 2pt solid var(--pdf-accent);
}
h2 {
  font-size: 12pt;
  padding-bottom: 3pt;
  border-bottom: 1px solid var(--pdf-rule);
}
h3 { font-size: 10.5pt; }
h4, h5, h6 { font-size: 9pt; color: var(--pdf-muted); }
p { margin: 0 0 6pt; orphans: 3; widows: 3; }
strong { font-weight: 700; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 7pt; padding-left: 15pt; }
li { margin: 0 0 2pt; }
blockquote {
  margin: 8pt 0;
  padding: 5pt 9pt;
  border-left: 2pt solid var(--pdf-accent);
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); text-decoration: underline; }
hr { margin: 10pt 0; border: 0; border-top: 1px solid var(--pdf-rule); }
code {
  font-family: var(--pdf-code-family);
  font-size: 8.5pt;
  padding: 1pt 3pt;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
  border-radius: 2px;
}
pre {
  margin: 8pt 0;
  padding: 7pt 9pt;
  font-family: var(--pdf-code-family);
  font-size: 8.5pt;
  line-height: 1.35;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
  border-left: 2pt solid var(--pdf-accent);
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
figure { margin: 9pt 0; break-inside: avoid; }
figcaption { margin-top: 3pt; font-size: 8pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border: 1px solid var(--pdf-rule); }
table {
  width: 100%;
  margin: 8pt 0 10pt;
  border-collapse: collapse;
  font-size: 9pt;
}
thead { display: table-header-group; }
th {
  padding: 4pt 6pt;
  background: var(--pdf-accent);
  color: #ffffff;
  font-weight: 700;
  text-align: left;
  letter-spacing: 0.02em;
  border: var(--pdf-table-border);
  border-color: #ffffff;
  vertical-align: bottom;
}
td {
  padding: 4pt 6pt;
  border: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 7.5pt;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 2pt; }
.pdf-studio-footer { padding-top: 2pt; }
.pdf-note { margin: 6pt 0; font-size: 8pt; color: var(--pdf-muted); }
.pdf-total { margin: 6pt 0; font-size: 10pt; font-weight: 700; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 1pt 5pt;
  border: 1pt solid var(--pdf-accent);
  color: var(--pdf-accent);
  font-size: 7.5pt;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}`,
	},
	{
		name: 'Modern',
		description: 'Sans geométrica, acento violeta y titulares en minúsculas.',
		css: `:root {
  --pdf-font-family: var(--font-inter, "Inter"), system-ui, sans-serif;
  --pdf-accent: #5b21b6;
  --pdf-heading-transform: lowercase;
  --pdf-heading-letter-spacing: 0.01em;
  --pdf-table-border: 1px solid #ddd6fe;
  --pdf-ink: #241a34;
  --pdf-muted: #6b5f80;
  --pdf-rule: var(--pdf-table-border);
  --pdf-stripe: #f3edff;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
/* Modern tables are borderless and striped; the legacy table-border token stays consumed
   as the hairline under rules and around the header and footer blocks. */
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 10.5pt;
  line-height: 1.65;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 20pt 0 10pt;
  color: var(--pdf-accent);
  font-weight: 800;
  line-height: 1.1;
  text-transform: var(--pdf-heading-transform);
  letter-spacing: var(--pdf-heading-letter-spacing);
  break-after: avoid;
}
h1 { font-size: 26pt; }
h2 { font-size: 16pt; padding-left: 10pt; border-left: 4pt solid var(--pdf-accent); }
h3 { font-size: 12.5pt; }
h4, h5, h6 { font-size: 10.5pt; color: var(--pdf-ink); }
p { margin: 0 0 10pt; orphans: 3; widows: 3; }
strong { font-weight: 800; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 10pt; padding-left: 18pt; }
ul { list-style-type: square; }
li { margin: 0 0 4pt; }
blockquote {
  margin: 12pt 0;
  padding: 2pt 0 2pt 14pt;
  border-left: 4pt solid var(--pdf-accent);
  font-size: 11pt;
  color: var(--pdf-muted);
  break-inside: avoid;
}
a {
  color: var(--pdf-accent);
  font-weight: 600;
  text-decoration: none;
  border-bottom: 1pt solid var(--pdf-accent);
}
hr { margin: 16pt 0; border: 0; border-top: var(--pdf-rule); }
code {
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  padding: 1.5pt 4pt;
  background: var(--pdf-stripe);
  color: #4c1d95;
  border-radius: 3px;
}
pre {
  margin: 12pt 0;
  padding: 10pt 12pt;
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  line-height: 1.5;
  background: var(--pdf-stripe);
  border-left: 4pt solid var(--pdf-accent);
  border-radius: 0 6px 6px 0;
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; background: transparent; border-radius: 0; font-size: inherit; }
figure { margin: 14pt 0; break-inside: avoid; }
figcaption { margin-top: 6pt; font-size: 8.5pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border-radius: 4px; }
table {
  width: 100%;
  margin: 12pt 0 16pt;
  border-collapse: collapse;
  border: 0;
  font-size: 9.5pt;
}
thead { display: table-header-group; }
th {
  padding: 0 12pt 8pt;
  border: 0;
  color: var(--pdf-accent);
  font-size: 8pt;
  font-weight: 700;
  letter-spacing: 0.09em;
  text-align: left;
  text-transform: uppercase;
  vertical-align: bottom;
}
td {
  padding: 9pt 12pt;
  border: 0;
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-stripe); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 8pt;
  color: var(--pdf-muted);
}
.pdf-studio-header {
  padding-bottom: 4pt;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.pdf-studio-footer { padding-top: 4pt; }
.pdf-note { margin: 8pt 0; font-size: 8.5pt; color: var(--pdf-muted); }
.pdf-total { margin: 8pt 0; font-size: 12pt; font-weight: 800; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 2pt 8pt;
  border-radius: 999px;
  background: var(--pdf-accent);
  color: #ffffff;
  font-size: 7.5pt;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}`,
	},
	{
		name: 'Corporate',
		description: 'Azul corporativo, filas alternas y encabezado de tabla destacado.',
		css: `:root {
  --pdf-font-family: var(--font-open-sans, "Open Sans"), "Segoe UI", Arial, sans-serif;
  --pdf-accent: #0f62fe;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #c6d3f0;
  --pdf-table-header-background: #eaf0fb;
  --pdf-ink: #161a22;
  --pdf-muted: #52607a;
  --pdf-rule: #d5deee;
  --pdf-shade: #f4f8ff;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 10pt;
  line-height: 1.5;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 16pt 0 7pt;
  color: var(--pdf-accent);
  font-weight: 700;
  line-height: 1.25;
  text-transform: var(--pdf-heading-transform);
  break-after: avoid;
}
h1 {
  font-size: 17pt;
  padding-bottom: 5pt;
  border-bottom: 1px solid var(--pdf-rule);
}
h2 { font-size: 13pt; }
h3 { font-size: 11pt; }
h4, h5, h6 { font-size: 9.5pt; color: var(--pdf-muted); }
p { margin: 0 0 7pt; orphans: 3; widows: 3; }
strong { font-weight: 700; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 8pt; padding-left: 16pt; }
li { margin: 0 0 3pt; }
blockquote {
  margin: 10pt 0;
  padding: 6pt 10pt;
  border-left: 3pt solid var(--pdf-accent);
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); text-decoration: underline; }
hr { margin: 12pt 0; border: 0; border-top: 1px solid var(--pdf-rule); }
code {
  font-family: var(--pdf-code-family);
  font-size: 8.5pt;
  padding: 1pt 3pt;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
  border-radius: 2px;
}
pre {
  margin: 9pt 0;
  padding: 8pt 10pt;
  font-family: var(--pdf-code-family);
  font-size: 8.5pt;
  line-height: 1.4;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
  border-left: 3pt solid var(--pdf-accent);
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
figure { margin: 10pt 0; break-inside: avoid; }
figcaption { margin-top: 4pt; font-size: 8pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border: 1px solid var(--pdf-rule); }
table {
  width: 100%;
  margin: 10pt 0 12pt;
  border-collapse: collapse;
  font-size: 9.5pt;
}
thead { display: table-header-group; }
th {
  padding: 5pt 7pt;
  background: var(--pdf-table-header-background);
  color: var(--pdf-accent);
  font-weight: 700;
  text-align: left;
  border: var(--pdf-table-border);
  border-bottom: 1.5pt solid var(--pdf-accent);
  vertical-align: bottom;
}
td {
  padding: 5pt 7pt;
  border: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 8pt;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 3pt; }
.pdf-studio-footer { padding-top: 3pt; }
.pdf-note { margin: 7pt 0; font-size: 8.5pt; color: var(--pdf-muted); }
.pdf-total { margin: 7pt 0; font-size: 11pt; font-weight: 700; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 1pt 6pt;
  background: var(--pdf-table-header-background);
  color: var(--pdf-accent);
  font-size: 7.5pt;
  font-weight: 700;
  letter-spacing: 0.04em;
}`,
	},
	{
		name: 'Welcoming',
		description: 'Roboto, verde cálido y filas amplias para un tono cercano.',
		css: `:root {
  --pdf-font-family: var(--font-roboto, "Roboto"), "Helvetica Neue", Arial, sans-serif;
  --pdf-accent: #15803d;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #d1e7dd;
  --pdf-ink: #16241b;
  --pdf-muted: #5b6f60;
  --pdf-rule: #dbeade;
  --pdf-shade: #f1f9f2;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 10.5pt;
  line-height: 1.7;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 18pt 0 9pt;
  color: var(--pdf-accent);
  font-weight: 700;
  line-height: 1.25;
  text-transform: var(--pdf-heading-transform);
  break-after: avoid;
}
h1 { font-size: 19pt; }
h2 { font-size: 13.5pt; }
h3 { font-size: 11.5pt; }
h4, h5, h6 { font-size: 10pt; color: var(--pdf-muted); }
p { margin: 0 0 9pt; orphans: 3; widows: 3; }
strong { font-weight: 700; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 10pt; padding-left: 18pt; }
li { margin: 0 0 4pt; }
blockquote {
  margin: 12pt 0;
  padding: 8pt 12pt;
  border-left: 3pt solid var(--pdf-accent);
  border-radius: 0 6px 6px 0;
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); text-decoration: underline; }
hr { margin: 14pt 0; border: 0; border-top: 1px solid var(--pdf-rule); }
code {
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  padding: 1pt 4pt;
  background: var(--pdf-shade);
  border-radius: 3px;
}
pre {
  margin: 10pt 0;
  padding: 9pt 12pt;
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  line-height: 1.45;
  background: var(--pdf-shade);
  border-left: 3pt solid var(--pdf-accent);
  border-radius: 0 6px 6px 0;
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; background: transparent; border-radius: 0; font-size: inherit; }
figure { margin: 12pt 0; break-inside: avoid; }
figcaption { margin-top: 5pt; font-size: 8.5pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border-radius: 6px; }
table {
  width: 100%;
  margin: 11pt 0 14pt;
  border-collapse: collapse;
  font-size: 10pt;
}
thead { display: table-header-group; }
th {
  padding: 9pt 10pt;
  background: var(--pdf-shade);
  color: var(--pdf-accent);
  font-weight: 700;
  text-align: left;
  border: var(--pdf-table-border);
  vertical-align: bottom;
}
td {
  padding: 9pt 10pt;
  border: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 8.5pt;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 3pt; }
.pdf-studio-footer { padding-top: 3pt; }
.pdf-note { margin: 9pt 0; font-size: 9pt; color: var(--pdf-muted); }
.pdf-total { margin: 9pt 0; font-size: 12pt; font-weight: 700; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 2pt 9pt;
  border-radius: 999px;
  background: var(--pdf-shade);
  color: var(--pdf-accent);
  font-size: 8pt;
  font-weight: 700;
}`,
	},
	{
		name: 'Playful',
		description: 'Poppins geométrica, titulares en negrita y ámbar cálido.',
		css: `:root {
  --pdf-font-family: var(--font-poppins, "Poppins"), "Trebuchet MS", sans-serif;
  --pdf-accent: #b45309;
  --pdf-heading-transform: none;
  --pdf-heading-letter-spacing: -0.01em;
  --pdf-table-border: 1px solid #fcd9a8;
  --pdf-ink: #2b1c0c;
  --pdf-muted: #7a5a35;
  --pdf-rule: #f6e2c8;
  --pdf-shade: #fff6ea;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 11pt;
  line-height: 1.6;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 18pt 0 9pt;
  color: var(--pdf-accent);
  font-weight: 700;
  line-height: 1.2;
  text-transform: var(--pdf-heading-transform);
  letter-spacing: var(--pdf-heading-letter-spacing);
  break-after: avoid;
}
h1 { font-size: 22pt; }
h2 { font-size: 15pt; }
h3 { font-size: 12.5pt; }
h4, h5, h6 { font-size: 11pt; color: var(--pdf-muted); }
p { margin: 0 0 9pt; orphans: 3; widows: 3; }
strong { font-weight: 700; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 10pt; padding-left: 18pt; }
ul { list-style-type: circle; }
li { margin: 0 0 4pt; }
blockquote {
  margin: 12pt 0;
  padding: 8pt 12pt;
  border: 1px dashed var(--pdf-accent);
  border-radius: 8px;
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); font-weight: 600; text-decoration: underline; }
hr { margin: 14pt 0; border: 0; border-top: 2pt dotted var(--pdf-rule); }
code {
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  padding: 1.5pt 4pt;
  background: var(--pdf-shade);
  border-radius: 4px;
}
pre {
  margin: 11pt 0;
  padding: 10pt 12pt;
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  line-height: 1.5;
  background: var(--pdf-shade);
  border: 1px dashed var(--pdf-rule);
  border-radius: 8px;
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; background: transparent; border-radius: 0; font-size: inherit; }
figure { margin: 12pt 0; break-inside: avoid; }
figcaption { margin-top: 5pt; font-size: 8.5pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border: 1px solid var(--pdf-rule); border-radius: 8px; }
table {
  width: 100%;
  margin: 12pt 0 14pt;
  border-collapse: separate;
  border-spacing: 0;
  border-radius: 10px;
  overflow: hidden;
  font-size: 10pt;
}
thead { display: table-header-group; }
th {
  padding: 6pt 9pt;
  background: var(--pdf-accent);
  color: #ffffff;
  font-weight: 700;
  text-align: left;
  border: var(--pdf-table-border);
  vertical-align: bottom;
}
td {
  padding: 6pt 9pt;
  border: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 8.5pt;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 3pt; }
.pdf-studio-footer { padding-top: 3pt; }
.pdf-note { margin: 8pt 0; font-size: 9pt; color: var(--pdf-muted); }
.pdf-total { margin: 8pt 0; font-size: 12.5pt; font-weight: 700; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 2pt 9pt;
  border-radius: 999px;
  background: var(--pdf-accent);
  color: #ffffff;
  font-size: 8pt;
  font-weight: 700;
}`,
	},
	{
		name: 'Editorial',
		description: 'Lato humanista, bronce y líneas finas con titulares en cursiva.',
		css: `:root {
  --pdf-font-family: var(--font-lato, "Lato"), Georgia, "Times New Roman", serif;
  --pdf-accent: #7a5c3e;
  --pdf-heading-transform: none;
  --pdf-heading-font-style: italic;
  --pdf-table-border: 1px solid #e4dbd0;
  --pdf-ink: #2b2318;
  --pdf-muted: #6e6154;
  --pdf-rule: #ece5dc;
  --pdf-shade: #faf7f2;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 10.5pt;
  line-height: 1.55;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 15pt 0 7pt;
  color: var(--pdf-accent);
  font-weight: 700;
  font-style: var(--pdf-heading-font-style);
  line-height: 1.25;
  text-transform: var(--pdf-heading-transform);
  break-after: avoid;
}
h1 {
  font-size: 20pt;
  padding-bottom: 4pt;
  border-bottom: 0.5pt solid var(--pdf-rule);
}
h2 { font-size: 14pt; }
h3 { font-size: 11.5pt; }
h4, h5, h6 { font-size: 10pt; color: var(--pdf-muted); }
p { margin: 0 0 8pt; orphans: 3; widows: 3; }
strong { font-weight: 700; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 8pt; padding-left: 16pt; }
li { margin: 0 0 3pt; }
blockquote {
  margin: 12pt 0;
  padding: 0 0 0 12pt;
  border-left: 0.5pt solid var(--pdf-accent);
  color: var(--pdf-muted);
  font-style: italic;
  break-inside: avoid;
}
a { color: var(--pdf-accent); text-decoration: underline; }
hr { margin: 13pt 0; border: 0; border-top: 0.5pt solid var(--pdf-rule); }
code {
  font-family: var(--pdf-code-family);
  font-size: 9pt;
  padding: 1pt 3pt;
  background: var(--pdf-shade);
  border-radius: 2px;
}
pre {
  margin: 10pt 0;
  padding: 9pt 11pt;
  font-family: var(--pdf-code-family);
  font-size: 8.5pt;
  line-height: 1.45;
  background: var(--pdf-shade);
  border-left: 0.5pt solid var(--pdf-accent);
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; background: transparent; font-size: inherit; }
figure { margin: 11pt 0; break-inside: avoid; }
figcaption { margin-top: 4pt; font-size: 8.5pt; color: var(--pdf-muted); font-style: italic; }
img { max-width: 100%; height: auto; border: 0.5pt solid var(--pdf-rule); }
table {
  width: 100%;
  margin: 11pt 0 13pt;
  border-collapse: collapse;
  font-size: 9.5pt;
}
thead { display: table-header-group; }
th {
  padding: 5pt 7pt;
  color: var(--pdf-accent);
  font-weight: 700;
  text-align: left;
  border: 0;
  border-top: 0.5pt solid var(--pdf-accent);
  border-bottom: 0.5pt solid var(--pdf-accent);
  vertical-align: bottom;
}
td {
  padding: 5pt 7pt;
  border: 0;
  border-bottom: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 8pt;
  font-style: italic;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 3pt; }
.pdf-studio-footer { padding-top: 3pt; }
.pdf-note { margin: 8pt 0; font-size: 8.5pt; font-style: italic; color: var(--pdf-muted); }
.pdf-total { margin: 8pt 0; font-size: 12pt; font-weight: 700; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 1pt 6pt;
  border: 0.5pt solid var(--pdf-accent);
  color: var(--pdf-accent);
  font-size: 7.5pt;
  font-weight: 700;
  letter-spacing: 0.06em;
}`,
	},
	{
		name: 'Executive',
		description: 'Lato Black, azul marino profundo y titulares espaciados en mayúsculas.',
		css: `:root {
  --pdf-font-family: var(--font-lato, "Lato"), "Helvetica Neue", Arial, sans-serif;
  --pdf-accent: #14213d;
  --pdf-heading-transform: uppercase;
  --pdf-heading-letter-spacing: 0.1em;
  --pdf-table-border: 1px solid #ccd2e0;
  --pdf-ink: #10141f;
  --pdf-muted: #4d566b;
  --pdf-rule: #c3c9d8;
  --pdf-shade: #f0f2f7;
  --pdf-code-family: "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 9.5pt;
  line-height: 1.32;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 16pt 0 6pt;
  color: var(--pdf-accent);
  font-weight: 900;
  line-height: 1.15;
  text-transform: var(--pdf-heading-transform);
  letter-spacing: var(--pdf-heading-letter-spacing);
  break-after: avoid;
}
h1 {
  font-size: 15pt;
  padding-bottom: 4pt;
  border-bottom: 1.5pt solid var(--pdf-accent);
}
h2 { font-size: 11.5pt; }
h3 { font-size: 10pt; }
h4, h5, h6 { font-size: 8.5pt; color: var(--pdf-muted); }
p { margin: 0 0 6pt; orphans: 3; widows: 3; }
strong { font-weight: 900; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 7pt; padding-left: 14pt; }
li { margin: 0 0 2pt; }
blockquote {
  margin: 9pt 0;
  padding: 5pt 9pt;
  border-left: 3pt solid var(--pdf-accent);
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); font-weight: 700; text-decoration: none; border-bottom: 1pt solid var(--pdf-accent); }
hr { margin: 11pt 0; border: 0; border-top: 1.5pt solid var(--pdf-accent); }
code {
  font-family: var(--pdf-code-family);
  font-size: 8pt;
  padding: 1pt 3pt;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
  border-radius: 2px;
}
pre {
  margin: 9pt 0;
  padding: 7pt 9pt;
  font-family: var(--pdf-code-family);
  font-size: 8pt;
  line-height: 1.35;
  background: var(--pdf-shade);
  border-left: 3pt solid var(--pdf-accent);
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
figure { margin: 9pt 0; break-inside: avoid; }
figcaption { margin-top: 3pt; font-size: 7.5pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border: 1px solid var(--pdf-rule); }
table {
  width: 100%;
  margin: 8pt 0 11pt;
  border-collapse: collapse;
  font-size: 8.5pt;
}
thead { display: table-header-group; }
tbody { border-top: 1.5pt solid var(--pdf-accent); }
th {
  padding: 4pt 6pt;
  background: var(--pdf-accent);
  color: #ffffff;
  font-weight: 900;
  font-size: 7.5pt;
  text-align: left;
  letter-spacing: var(--pdf-heading-letter-spacing);
  text-transform: var(--pdf-heading-transform);
  border: 0;
  vertical-align: bottom;
}
td {
  padding: 4pt 6pt;
  border: 0;
  border-bottom: var(--pdf-table-border);
  vertical-align: top;
}
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 7.5pt;
  font-weight: 700;
  text-transform: var(--pdf-heading-transform);
  letter-spacing: var(--pdf-heading-letter-spacing);
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 2pt; }
.pdf-studio-footer { padding-top: 2pt; }
.pdf-note { margin: 6pt 0; font-size: 8pt; color: var(--pdf-muted); }
.pdf-total {
  margin: 6pt 0;
  font-size: 11pt;
  font-weight: 900;
  color: var(--pdf-accent);
  text-align: right;
  text-transform: var(--pdf-heading-transform);
  letter-spacing: var(--pdf-heading-letter-spacing);
}
.pdf-status {
  display: inline-block;
  padding: 1pt 6pt;
  background: var(--pdf-accent);
  color: #ffffff;
  font-size: 7pt;
  font-weight: 900;
  letter-spacing: var(--pdf-heading-letter-spacing);
  text-transform: var(--pdf-heading-transform);
}`,
	},
	{
		name: 'Technical',
		description: 'Geist y Geist Mono, pizarra fría y bordes de un solo trazo para listas densas.',
		css: `:root {
  --pdf-font-family: var(--font-geist, "Geist"), system-ui, sans-serif;
  --pdf-accent: #334155;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #e2e8f0;
  --pdf-ink: #0f172a;
  --pdf-muted: #64748b;
  --pdf-rule: #e2e8f0;
  --pdf-shade: #f1f5f9;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 9pt;
  line-height: 1.45;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 12pt 0 5pt;
  color: var(--pdf-accent);
  font-weight: 600;
  line-height: 1.2;
  text-transform: var(--pdf-heading-transform);
  break-after: avoid;
}
h1 { font-size: 14pt; }
h2 { font-size: 11pt; }
h3 { font-size: 9.5pt; }
h4, h5, h6 { font-size: 8.5pt; color: var(--pdf-muted); }
p { margin: 0 0 5pt; orphans: 3; widows: 3; }
strong { font-weight: 600; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 5pt; padding-left: 14pt; }
li { margin: 0; }
blockquote {
  margin: 7pt 0;
  padding: 4pt 8pt;
  border-left: 2pt solid var(--pdf-accent);
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); text-decoration: underline; }
hr { margin: 8pt 0; border: 0; border-top: 1px solid var(--pdf-rule); }
code {
  font-family: var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace;
  font-size: 8pt;
  padding: 1pt 3pt;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
}
pre {
  margin: 7pt 0;
  padding: 6pt 8pt;
  font-family: var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace;
  font-size: 8pt;
  line-height: 1.4;
  background: var(--pdf-shade);
  border: 1px solid var(--pdf-rule);
  white-space: pre-wrap;
  break-inside: avoid;
}
pre code { padding: 0; border: 0; background: transparent; font-size: inherit; }
figure { margin: 8pt 0; break-inside: avoid; }
figcaption { margin-top: 3pt; font-size: 7.5pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border: 1px solid var(--pdf-rule); }
table {
  width: 100%;
  margin: 7pt 0 9pt;
  border-collapse: collapse;
  font-size: 9.5pt;
}
thead { display: table-header-group; }
th {
  font-family: var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  text-align: left;
  padding: 2.5pt 5pt;
  background: var(--pdf-shade);
  color: var(--pdf-accent);
  border: var(--pdf-table-border);
  vertical-align: bottom;
}
td {
  padding: 2.5pt 5pt;
  border: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace;
  font-size: 7pt;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 2pt; }
.pdf-studio-footer { padding-top: 2pt; }
.pdf-note { margin: 5pt 0; font-size: 7.5pt; color: var(--pdf-muted); }
.pdf-total { margin: 5pt 0; font-size: 9.5pt; font-weight: 600; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 1pt 4pt;
  border: 1px solid var(--pdf-accent);
  color: var(--pdf-accent);
  font-size: 7pt;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}`,
	},
	{
		name: 'Software',
		description: 'Inter con bloques de código en JetBrains Mono y acento verde azulado.',
		css: `:root {
  --pdf-font-family: var(--font-inter, "Inter"), system-ui, sans-serif;
  --pdf-accent: #0f766e;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #ccfbf1;
  --pdf-ink: #10201f;
  --pdf-muted: #4b6663;
  --pdf-rule: #ccece7;
  --pdf-shade: #effbf9;
}
body {
  margin: 0;
  font-family: var(--pdf-font-family);
  font-size: 9.5pt;
  line-height: 1.62;
  color: var(--pdf-ink);
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3, h4, h5, h6 {
  margin: 16pt 0 8pt;
  color: var(--pdf-accent);
  font-weight: 700;
  line-height: 1.22;
  text-transform: var(--pdf-heading-transform);
  break-after: avoid;
}
h1 {
  font-size: 18pt;
  padding-bottom: 4pt;
  border-bottom: 1px solid var(--pdf-rule);
}
h2 { font-size: 13pt; }
h3 { font-size: 10.5pt; }
h4, h5, h6 { font-size: 9.5pt; color: var(--pdf-muted); }
p { margin: 0 0 8pt; orphans: 3; widows: 3; }
strong { font-weight: 700; color: var(--pdf-accent); }
em { font-style: italic; }
ul, ol { margin: 0 0 8pt; padding-left: 16pt; }
li { margin: 0 0 3pt; }
blockquote {
  margin: 10pt 0;
  padding: 6pt 10pt;
  border-left: 3pt solid var(--pdf-accent);
  background: var(--pdf-shade);
  color: var(--pdf-muted);
  break-inside: avoid;
}
a { color: var(--pdf-accent); text-decoration: underline; }
hr { margin: 12pt 0; border: 0; border-top: 1px solid var(--pdf-rule); }
pre, code {
  font-family: var(--font-jetbrains-mono, "JetBrains Mono"), monospace;
  background: #0f172a;
  color: #e2e8f0;
  font-size: 8.5pt;
  padding: 0.4em;
  border-radius: 4px;
}
pre { margin: 10pt 0; line-height: 1.5; overflow-x: auto; white-space: pre-wrap; break-inside: avoid; }
code { padding: 0.15em 0.35em; }
pre code { padding: 0; background: transparent; color: inherit; border-radius: 0; font-size: inherit; }
figure { margin: 11pt 0; break-inside: avoid; }
figcaption { margin-top: 4pt; font-size: 8pt; color: var(--pdf-muted); }
img { max-width: 100%; height: auto; border: 1px solid var(--pdf-rule); border-radius: 4px; }
table {
  width: 100%;
  margin: 10pt 0 12pt;
  border-collapse: collapse;
  font-size: 9pt;
}
thead { display: table-header-group; }
th {
  padding: 4pt 7pt;
  background: var(--pdf-shade);
  color: var(--pdf-accent);
  font-weight: 700;
  text-align: left;
  border: var(--pdf-table-border);
  vertical-align: bottom;
}
td {
  padding: 4pt 7pt;
  border: var(--pdf-table-border);
  vertical-align: top;
}
tbody tr:nth-child(even) { background: var(--pdf-shade); }
tr { break-inside: avoid; }
.pdf-studio-header, .pdf-studio-footer {
  font-family: var(--pdf-font-family);
  font-size: 8pt;
  color: var(--pdf-muted);
}
.pdf-studio-header { padding-bottom: 3pt; }
.pdf-studio-footer { padding-top: 3pt; }
.pdf-note { margin: 7pt 0; font-size: 8pt; color: var(--pdf-muted); }
.pdf-total { margin: 7pt 0; font-size: 11pt; font-weight: 700; color: var(--pdf-accent); text-align: right; }
.pdf-status {
  display: inline-block;
  padding: 1.5pt 7pt;
  border-radius: 4px;
  background: var(--pdf-accent);
  color: #ffffff;
  font-size: 7.5pt;
  font-weight: 700;
  letter-spacing: 0.05em;
}
/* A numeric cell that should align with its neighbours: <td class="num">. \`.num\` is the
   template's own class, so this preset leaves it alone -- add td.num { text-align: right; }
   to template.css. */`,
	},
];

assertPresetSeeds(THEME_SEEDS);

/**
 * The defaults `pdf_settings` is seeded with on installation (S1).
 *
 * Seeds reach only a collection with no rows: an existing row, edited or partial, is
 * never replaced on a later boot. The literal is parsed through the settings boundary
 * at module load so a malformed seed fails the suite, the build and the hook. These are
 * installation defaults, not generator fallbacks: generation keeps its own fallback
 * for a row that leaves an optional value empty.
 */
export const SETTINGS_SEED: SeedRow = {
	gotenberg_url: 'http://gotenberg:3000',
	filename_prefix: '',
	batch_size: 10,
	timeout_seconds: 30,
	color_mode: 'color',
	optimize: true,
	optimize_passes: [...SEEDED_PASSES],
};

parsePdfSettings(SETTINGS_SEED);

const ES_MX = 'es-MX';
const EN_US = 'en-US';

const FIELD_TRANSLATIONS_EN: Record<string, string> = {
	ID: 'ID',
	'Fecha de creación': 'Created at',
	'Fecha de actualización': 'Updated at',
	'Creado por': 'Created by',
	'Actualizado por': 'Updated by',
	Orden: 'Sort',
	Colección: 'Collection',
	HTML: 'HTML',
	CSS: 'CSS',
	'HTML del encabezado': 'Header HTML',
	'HTML del pie': 'Footer HTML',
	'Marca de agua': 'Watermark',
	'Campo del registro con la contraseña': 'Record field holding the password',
	'Contraseña del PDF': 'PDF password',
	Tema: 'Theme',
	Nombre: 'Name',
	'Nombre de la plantilla': 'Template name',
	Descripción: 'Description',
	'URL de Gotenberg': 'Gotenberg URL',
	'Prefijo de archivo': 'Filename prefix',
	'Tamaño de lote': 'Batch size',
	'Tiempo de espera (segundos)': 'Timeout (seconds)',
	'Modo de color': 'Color mode',
	'Optimizar PDF': 'Optimize PDF',
	'Pases de optimización': 'Optimization passes',
	'Servidor MCP': 'MCP server',
	'Cómo conectar tu agente': 'How to connect your agent',
	Accesibilidad: 'Accessibility',
	'PDF etiquetado': 'Tagged PDF',
	'Marcadores desde los títulos': 'Bookmarks from headings',
	'Aviso de marcadores': 'Bookmarks notice',
	'Idioma del documento': 'Document language',
	'Zona horaria': 'Time zone',
	Archivado: 'Archived',
	'Plantilla PDF': 'PDF Template',
	General: 'General',
	Contenido: 'Content',
	'Opciones del documento': 'Document options',
	Estilos: 'Styles',
	'Conexión': 'Connection',
	Descargas: 'Downloads',
	'Salida PDF': 'PDF output',
	'Agentes de IA (MCP)': 'AI agents (MCP)',
	'Descripción del grupo': 'Group description',
	'Activar PDF Studio': 'Enable PDF Studio',
	'Acciones de PDF Studio': 'PDF Studio actions',
};

function fieldTranslation(translation: string): readonly { language: string; translation: string }[] {
	return [
		{ language: ES_MX, translation },
		{ language: EN_US, translation: FIELD_TRANSLATIONS_EN[translation] ?? translation },
	];
}

/**
 * Translation Strings ($t:) for field notes and placeholders.
 *
 * Directus does not translate a field's `note` or `options.placeholder` through
 * `meta.translations`; those strings have to be translation strings stored in
 * `directus_translations` for the languages the bundle supports. The schema uses the
 * `$t:<key>` form and initialization seeds both rows without replacing edits.
 */
const TRANSLATION_TEXT: Record<string, readonly [es: string, en: string]> = {
	'pdf_studio.collection.templates.note': [
		'Plantillas HTML que convierten registros de una colección en PDF.',
		'HTML templates that turn records from a collection into PDFs.',
	],
	'pdf_studio.collection.themes.note': [
		'Temas reutilizables por las plantillas. Nueve presets sembrados en la primera instalación.',
		'Reusable themes for templates. Nine presets are seeded on first install.',
	],
	'pdf_studio.collection.settings.note': [
		'Configuración global de PDF Studio.',
		'Global PDF Studio settings.',
	],
	'pdf_studio.field.templates.name.required_note': [
		'Nombre visible de la plantilla en los selectores y en la interfaz del elemento. Es obligatorio y no cambia el contenido del PDF.',
		'Visible template name in selectors and the item interface. Required; it does not change the PDF content.',
	],
	'pdf_studio.field.templates.name.placeholder': ['Ej. Facturas', 'e.g. Invoices'],
	'pdf_studio.field.templates.html.note': [
		'HTML de la plantilla, con la sintaxis de PDF Studio.',
		'Template HTML using the PDF Studio syntax.',
	],
	'pdf_studio.field.templates.html.placeholder': ['HTML de la plantilla', 'Template HTML'],
	'pdf_studio.field.templates.css.note': ['CSS propio de la plantilla.', 'Template-specific CSS.'],
	'pdf_studio.field.templates.css.placeholder': ['CSS de la plantilla', 'Template CSS'],
	'pdf_studio.field.templates.header_html.note': [
		'Encabezado opcional, con la misma sintaxis que el cuerpo. Vacío significa sin encabezado.',
		'Optional header using the same syntax as the body. Empty means no header.',
	],
	'pdf_studio.field.templates.header_html.placeholder': ['HTML opcional del encabezado', 'Optional header HTML'],
	'pdf_studio.field.templates.footer_html.note': [
		'Pie opcional, con la misma sintaxis que el cuerpo. Vacío significa sin pie.',
		'Optional footer using the same syntax as the body. Empty means no footer.',
	],
	'pdf_studio.field.templates.footer_html.placeholder': ['HTML opcional del pie', 'Optional footer HTML'],
	'pdf_studio.field.templates.pdf_watermark.note': [
		'Texto en diagonal sobre cada página, con los mismos marcadores de campo que el cuerpo. Vacío significa sin marca de agua.',
		'Diagonal text over every page, using the same field markers as the body. Empty means no watermark.',
	],
	'pdf_studio.field.templates.pdf_watermark.placeholder': ['Ej. CONFIDENCIAL', 'e.g. CONFIDENTIAL'],
	'pdf_studio.field.templates.pdf_password_field.note': [
		'Aquí no va la contraseña, sino el NOMBRE de un campo del registro, por ejemplo rfc: su valor abre el PDF de ese registro. Si tiene valor, el campo del registro manda y «Contraseña del PDF» se ignora.',
		'Not the password itself: the NAME of a record field, for example tax_id, whose value opens the PDF of that record. When set, the record field wins and "PDF password" is ignored.',
	],
	'pdf_studio.field.templates.pdf_password_field.placeholder': ['Ej. rfc', 'e.g. tax_id'],
	'pdf_studio.field.templates.pdf_password.note': [
		'Contraseña fija que abre todos los PDF de esta plantilla. Se guarda cifrada y no se vuelve a mostrar. Vacío significa sin contraseña fija. Si «Campo del registro con la contraseña» tiene valor, el campo del registro manda. Si cambia el SECRET de Directus, escríbela de nuevo.',
		'Fixed password that opens every PDF of this template. Stored encrypted and never shown again. Empty means no fixed password. When "Record field holding the password" is set, the record field wins. Type it again if the Directus SECRET changes.',
	],
	'pdf_studio.field.templates.pdf_password.placeholder': ['Escribe la contraseña', 'Type the password'],
	'pdf_studio.field.templates.theme.note': ['Tema aplicado a la plantilla.', 'Theme applied to the template.'],
	'pdf_studio.field.templates.theme.placeholder': ['Selecciona un tema', 'Select a theme'],
	'pdf_studio.field.templates.logo.note': [
		'Logo opcional de la plantilla, elegido de Directus Files (puede reutilizar un archivo existente). Las plantillas sin logo no cambian.',
		'Optional template logo selected from Directus Files (an existing file can be reused). Templates without a logo are unchanged.',
	],
	'pdf_studio.field.templates.pdf_timezone.note': [
		'Zona en la que date y datetime muestran los valores timestamp. Por defecto UTC. Las fechas sin zona no cambian.',
		'Zone in which date and datetime print timestamp values. Defaults to UTC. Dates without a zone never change.',
	],
	'pdf_studio.field.templates.pdf_timezone.placeholder': ['Ej. America/Mexico_City', 'e.g. America/Mexico_City'],
	'pdf_studio.field.templates.pdf_tagged.note': [
		'Los lectores de pantalla reconocen títulos, listas y tablas. Se conserva al combinar, optimizar y convertir color. No certifica PDF/UA.',
		'Screen readers recognize headings, lists and tables. Kept after merging, optimizing and color conversion. Not a PDF/UA certification.',
	],
	'pdf_studio.field.templates.pdf_bookmarks.note': [
		'Índice navegable a partir de los títulos h1 a h6.',
		'Navigable index built from the h1 to h6 headings.',
	],
	'pdf_studio.field.templates.pdf_bookmarks.notice': [
		'Los marcadores también etiquetan el PDF: se generará etiquetado aunque la casilla esté apagada. Sin títulos h1–h6 en el HTML no habrá marcadores: un texto grande o en negrita no cuenta.',
		'Bookmarks also tag the PDF: it is tagged even with that box off. Without h1–h6 headings in the HTML there are no bookmarks: large or bold text does not count.',
	],
	'pdf_studio.field.templates.pdf_language.note': [
		'Define cómo se escriben fechas, números y monedas, y la voz de los lectores de pantalla si el PDF está etiquetado. Por defecto en-US.',
		'Sets how dates, numbers and currencies are written, and the screen reader voice when the PDF is tagged. Defaults to en-US.',
	],
	'pdf_studio.field.templates.pdf_language.placeholder': ['Ej. es-MX', 'e.g. es-MX'],
	'pdf_studio.field.templates.pdf_language.validation': [
		'Escribe una etiqueta de idioma como es-MX o en-US, o deja el campo vacío.',
		'Enter a language tag such as es-MX or en-US, or leave the field empty.',
	],
	'pdf_studio.field.themes.name.placeholder': ['Ej. Tema corporativo', 'e.g. Corporate theme'],
	'pdf_studio.field.themes.description.placeholder': [
		'Describe cuándo usar este tema',
		'Describe when to use this theme',
	],
	'pdf_studio.field.themes.css.note': ['CSS del tema.', 'Theme CSS.'],
	'pdf_studio.field.themes.css.placeholder': ['CSS del tema', 'Theme CSS'],
	'pdf_studio.field.settings.gotenberg_url.note': [
		'URL base del servicio Gotenberg, por ejemplo http://gotenberg:3000.',
		'Base URL of the Gotenberg service, for example http://gotenberg:3000.',
	],
	'pdf_studio.field.settings.gotenberg_url.placeholder': ['http://gotenberg:3000', 'http://gotenberg:3000'],
	'pdf_studio.field.settings.filename_prefix.note': [
		'Prefijo de los archivos generados.',
		'Prefix for generated filenames.',
	],
	'pdf_studio.field.settings.filename_prefix.placeholder': ['Ej. acme-', 'e.g. acme-'],
	'pdf_studio.field.settings.batch_size.note': [
		'Máximo de registros por ejecución.',
		'Maximum records per run.',
	],
	'pdf_studio.field.settings.batch_size.placeholder': ['Ej. 50', 'e.g. 50'],
	'pdf_studio.field.settings.timeout_seconds.note': [
		'Segundos por conversión, de 1 a 300; vacío usa 30. Gotenberg corta a los 30 s por defecto (--api-timeout): subir este valor no amplía ese límite.',
		'Seconds per conversion, 1 to 300; empty uses 30. Gotenberg stops at 30 s by default (--api-timeout): raising this value does not extend that limit.',
	],
	'pdf_studio.field.settings.timeout_seconds.validation': [
		'Escribe un número entero de segundos, de 1 a 300, o deja el campo vacío para usar 30.',
		'Enter a whole number of seconds from 1 to 300, or leave the field empty to use 30.',
	],
	'pdf_studio.field.settings.gotenberg_url.validation': [
		'Escribe la URL completa, empezando con http:// o https://, sin usuario ni contraseña. Ejemplo: http://gotenberg:3000',
		'Enter the full URL, starting with http:// or https://, without a user name or password. Example: http://gotenberg:3000',
	],
	'pdf_studio.field.settings.timeout_seconds.placeholder': ['30', '30'],
	'pdf_studio.field.settings.color_mode.color': ['Color', 'Color'],
	'pdf_studio.field.settings.color_mode.gray': ['Grises', 'Gray'],
	'pdf_studio.field.settings.color_mode.cmyk': ['CMYK', 'CMYK'],
	'pdf_studio.field.settings.color_mode.rgb': ['RGB', 'RGB'],
	'pdf_studio.field.settings.color_mode.note': [
		'Color conserva los colores del diseño. Grises los convierte a escala de grises. CMYK es para imprenta (los colores vivos pueden verse más apagados; pide una prueba). RGB es para pantalla.',
		'Color keeps the design colors. Gray converts them to grayscale. CMYK is for print (vivid colors may look duller; ask for a proof). RGB is for screens.',
	],
	'pdf_studio.field.settings.optimize.note': [
		'Ejecuta la optimización sin pérdida de Gotenberg sobre cada PDF generado.',
		'Runs Gotenberg lossless optimization on every generated PDF.',
	],
	'pdf_studio.field.settings.optimize_passes.note': [
		'Déjalos todos activos salvo que un PDF salga distinto a lo esperado.',
		'Keep them all on unless a PDF comes out different from what you expect.',
	],
	'pdf_studio.field.settings.optimize_passes.object_streams': ['Agrupar objetos en flujos', 'Pack objects into streams'],
	'pdf_studio.field.settings.optimize_passes.dedup': ['Quitar recursos duplicados', 'Remove duplicate resources'],
	'pdf_studio.field.settings.optimize_passes.recompress_images': ['Recomprimir imágenes sin pérdida', 'Recompress images losslessly'],
	'pdf_studio.field.settings.optimize_passes.compress_streams': ['Comprimir flujos', 'Compress streams'],
	'pdf_studio.field.settings.optimize_passes.subset_fonts': ['Recortar fuentes a lo usado', 'Trim fonts to what is used'],
	// Studio renders Translation Strings through vue-i18n, whose message compiler treats
	// `{` as the start of an interpolation: a raw JSON placeholder raised a SyntaxError
	// that left the whole settings form blank (L38). vue-i18n's literal interpolation
	// ({'{'} / {'}'}) renders the braces as text.
	'pdf_studio.field.settings.optimize_passes.placeholder': ["{'{'}\"dedup\": true{'}'}", "{'{'}\"dedup\": true{'}'}"],
	'pdf_studio.field.settings.mcp_enabled.note': [
		'Permite que un asistente de IA consulte plantillas y temas en /pdf-studio/mcp con el token de un usuario. Solo lee; no guarda nada.',
		'Lets an AI assistant look up templates and themes at /pdf-studio/mcp with a user token. Read only; it saves nothing.',
	],
	'pdf_studio.group.templates.general': [
		'Identifica la plantilla: el nombre con el que se elige y la apariencia que comparte, su tema y su logo.',
		'Identifies the template: the name people pick it by and the look it takes, its theme and logo.',
	],
	'pdf_studio.group.templates.content': [
		'Lo que se imprime. HTML es el cuerpo y CSS sus estilos; el encabezado y el pie, opcionales, se repiten en cada página.',
		'What gets printed. HTML is the body and CSS styles it; the optional header and footer repeat on every page.',
	],
	'pdf_studio.group.templates.document': [
		'Opciones que se aplican a cada PDF de esta plantilla: marca de agua, contraseña para abrirlo y zona horaria de las fechas.',
		'Options applied to every PDF from this template: watermark, password to open it and the time zone of dates.',
	],
	'pdf_studio.group.templates.accessibility': [
		'Ayuda a que el PDF se pueda leer y recorrer con un lector de pantalla, e indica en qué idioma está escrito.',
		'Helps a screen reader read and navigate the PDF, and states which language it is written in.',
	],
	'pdf_studio.group.themes.general': [
		'El nombre con el que las plantillas eligen este tema y para qué sirve.',
		'The name templates pick this theme by, and what it is meant for.',
	],
	'pdf_studio.group.themes.styles': [
		'El CSS que comparten todas las plantillas que usan este tema. Cambiarlo cambia sus próximos PDF.',
		'The CSS shared by every template that uses this theme. Changing it changes their next PDFs.',
	],
	'pdf_studio.group.settings.connection': [
		'Dónde está Gotenberg, el servicio que convierte el HTML en PDF, y cuánto se le espera. Sin él no se genera nada.',
		'Where Gotenberg, the service that turns HTML into PDF, lives and how long to wait for it. Nothing is generated without it.',
	],
	'pdf_studio.group.settings.downloads': [
		'Cómo se descargan los archivos: el prefijo de sus nombres y cuántos registros caben en una descarga.',
		'How files are downloaded: the prefix of their names and how many records fit in one download.',
	],
	'pdf_studio.group.settings.output': [
		'Cómo queda cada PDF generado: sus colores y si se reduce su tamaño.',
		'How every generated PDF comes out: its colors and whether its size is reduced.',
	],
	'pdf_studio.group.settings.ai': [
		'MCP es el protocolo con el que un asistente de IA consulta herramientas. Actívalo para que lea tus plantillas y temas al ayudarte a escribirlas.',
		'MCP is the protocol an AI assistant uses to query tools. Turn it on so the assistant can read your templates and themes while helping you write them.',
	],
	'pdf_studio.field.collections.divider.title': ['Acciones de PDF Studio', 'PDF Studio actions'],
};

export const TRANSLATION_STRINGS: readonly TranslationSeed[] = Object.entries(TRANSLATION_TEXT).flatMap(([key, [es, en]]) => [
	{ key, language: ES_MX, value: es },
	{ key, language: EN_US, value: en },
]);

/**
 * Labels and notes an earlier release seeded and this one rewrote. A stored row is rewritten only
 * while it still holds exactly this text, so operator wording is never replaced.
 */
export const RETIRED_TRANSLATIONS: readonly TranslationSeed[] = [
	// S8: the note did not say that the record field wins over the fixed password.
	{ key: 'pdf_studio.field.templates.pdf_password_field.note', language: ES_MX, value: 'Nombre del campo del registro cuyo valor abre su PDF, por ejemplo rfc. Vacío significa sin contraseña. No escribas aquí la contraseña.' },
	{ key: 'pdf_studio.field.templates.pdf_password_field.note', language: EN_US, value: 'Name of the record field whose value opens its PDF, for example tax_id. Empty means no password. Do not type the password here.' },
	{ key: 'pdf_studio.field.settings.gotenberg_url.validation', language: ES_MX, value: 'Escribe la URL completa, empezando con http:// o https://. Ejemplo: http://gotenberg:3000' },
	{ key: 'pdf_studio.field.settings.gotenberg_url.validation', language: EN_US, value: 'Enter the full URL, starting with http:// or https://. Example: http://gotenberg:3000' },
	{ key: 'pdf_studio.field.settings.color_mode.gray', language: ES_MX, value: 'Blanco/Negro' },
	{ key: 'pdf_studio.field.settings.color_mode.gray', language: EN_US, value: 'White/Black' },
	{ key: 'pdf_studio.field.settings.color_mode.note', language: ES_MX, value: 'Modo de color de los PDF generados. "gray" convierte todos los colores a escala de grises; "color" conserva los colores originales.' },
	{ key: 'pdf_studio.field.settings.color_mode.note', language: EN_US, value: 'Color mode of generated PDFs. "gray" converts every color to grayscale; "color" keeps the original colors.' },
	{ key: 'pdf_studio.field.settings.optimize_passes.note', language: ES_MX, value: 'Pases de optimización: object_streams, dedup, recompress_images, compress_streams y subset_fonts. Un pase ausente se ejecuta; usa false para desactivarlo.' },
	{ key: 'pdf_studio.field.settings.optimize_passes.note', language: EN_US, value: 'Optimization passes: object_streams, dedup, recompress_images, compress_streams and subset_fonts. An absent pass runs; use false to disable it.' },
	{ key: 'pdf_studio.field.settings.timeout_seconds.note', language: ES_MX, value: 'Segundos que puede tardar una conversión individual en Gotenberg.' },
	{ key: 'pdf_studio.field.settings.timeout_seconds.note', language: EN_US, value: 'Seconds a single Gotenberg conversion may take.' },
	{ key: 'pdf_studio.field.templates.pdf_language.note', language: ES_MX, value: 'Define la voz con la que un lector de pantalla pronuncia el texto. Solo queda dentro del PDF si está etiquetado; vacío se escribe como en-US.' },
	{ key: 'pdf_studio.field.templates.pdf_language.note', language: EN_US, value: 'Sets the voice a screen reader uses for the text. It is only stored in the PDF when tagged; left empty, the PDF says en-US.' },
	// T6 (S10/S11): the notes said "empty means" before the fields carried defaults.
	{ key: 'pdf_studio.field.templates.pdf_timezone.note', language: ES_MX, value: 'Zona en la que date y datetime muestran los valores timestamp. Vacío significa UTC. Las fechas sin zona no cambian.' },
	{ key: 'pdf_studio.field.templates.pdf_timezone.note', language: EN_US, value: 'Zone in which date and datetime print timestamp values. Empty means UTC. Dates without a zone never change.' },
	{ key: 'pdf_studio.field.templates.pdf_language.note', language: ES_MX, value: 'Define cómo se escriben fechas, números y monedas, y la voz de los lectores de pantalla si el PDF está etiquetado. Vacío equivale a en-US.' },
	{ key: 'pdf_studio.field.templates.pdf_language.note', language: EN_US, value: 'Sets how dates, numbers and currencies are written, and the screen reader voice when the PDF is tagged. Empty means en-US.' },
];

function urlRule(pattern: string): Record<string, unknown> {
	return { _and: [{ gotenberg_url: { _regex: pattern } }] };
}

function tr(key: string): string {
	if (!(key in TRANSLATION_TEXT)) throw new Error(`missing translation seed for ${key}`);

	return `$t:${key}`;
}

/** A form section of an owned collection; its fields follow it and name it in `group`. */
function groupField(field: string, label: string, headerIcon: string): DesiredField {
	return {
		field,
		type: 'alias',
		interface: 'group-detail',
		special: ['alias', 'no-data', 'group'],
		options: { start: 'open', headerIcon },
		translations: fieldTranslation(label),
	};
}

/** The first field of a section: what the section is for. */
function groupNotice(field: string, group: string, key: string): DesiredField {
	return {
		field,
		type: 'alias',
		interface: 'presentation-notice',
		special: ['alias', 'no-data'],
		options: { color: 'normal', text: tr(key) },
		group,
		translations: fieldTranslation('Descripción del grupo'),
	};
}

/** The audit and ordering fields every owned collection carries, hidden from the form. */
function auditFields(): readonly DesiredField[] {
	return [
		{
			field: 'date_created',
			type: 'timestamp',
			interface: 'datetime',
			special: ['date-created'],
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			translations: fieldTranslation('Fecha de creación'),
		},
		{
			field: 'date_updated',
			type: 'timestamp',
			interface: 'datetime',
			special: ['date-updated'],
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			translations: fieldTranslation('Fecha de actualización'),
		},
		{
			field: 'user_created',
			type: 'uuid',
			interface: 'select-dropdown-m2o',
			special: ['user-created'],
			options: { template: '{{ first_name }} {{ last_name }}' },
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			indexed: true,
			translations: fieldTranslation('Creado por'),
		},
		{
			field: 'user_updated',
			type: 'uuid',
			interface: 'select-dropdown-m2o',
			special: ['user-updated'],
			options: { template: '{{ first_name }} {{ last_name }}' },
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			indexed: true,
			translations: fieldTranslation('Actualizado por'),
		},
		{
			field: 'sort',
			type: 'integer',
			interface: 'input',
			hidden: true,
			searchable: false,
			nullable: true,
			translations: fieldTranslation('Orden'),
		},
	];
}

function userAuditRelations(collection: string): readonly DesiredRelation[] {
	return [
		{ collection, field: 'user_created', relatedCollection: 'directus_users', onDelete: 'SET NULL', onUpdate: 'NO ACTION' },
		{ collection, field: 'user_updated', relatedCollection: 'directus_users', onDelete: 'SET NULL', onUpdate: 'NO ACTION' },
	];
}

/**
 * The boolean column the collection's native Archive action manages (S10). The form hides
 * it, as Directus does for a managed archive field; existing rows take `false`, so nothing
 * is archived by the upgrade itself.
 */
function archivedField(): DesiredField {
	return {
		field: 'archived',
		type: 'boolean',
		interface: 'boolean',
		special: ['cast-boolean'],
		defaultValue: false,
		nullable: false,
		hidden: true,
		searchable: false,
		translations: fieldTranslation('Archivado'),
	};
}

/** The native archive configuration the collection is managed with (S10). */
function archiveSettings(): DesiredArchive {
	return { field: 'archived', value: 'true', unarchiveValue: 'false', appFilter: true };
}

/**
 * The schema S3 requires, and nothing more.
 *
 * Three collections, named fields only, the theme relation (`pdf_templates.theme` →
 * `pdf_themes`), the optional logo relation (`pdf_templates.logo` → `directus_files`,
 * SET NULL on delete) and the user audit relations; no approval workflow, no per-user
 * settings, no history collection. A field the bundle needs later is a deliberate
 * change to this constant, not a silent extension of it.
 */
export const PDF_STUDIO_SCHEMA: DesiredSchema = [
	{
		collection: 'pdf_templates',
		singleton: false,
		icon: 'description',
		note: tr('pdf_studio.collection.templates.note'),
		translations: [
			{ language: ES_MX, translation: 'Plantillas PDF', singular: 'Plantilla PDF', plural: 'Plantillas PDF' },
			{ language: EN_US, translation: 'PDF Templates', singular: 'PDF Template', plural: 'PDF Templates' },
		],
		sortField: 'sort',
		archive: archiveSettings(),
		fields: [
			{
				field: 'id',
				type: 'integer',
				interface: 'input',
				primaryKey: true,
				autoIncrement: true,
				hidden: true,
				readonly: true,
				nullable: false,
				searchable: false,
				translations: fieldTranslation('ID'),
			},
			groupField('group_general', 'General', 'description'),
			groupNotice('notice_general', 'group_general', 'pdf_studio.group.templates.general'),
			{
				field: 'name',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'label', placeholder: tr('pdf_studio.field.templates.name.placeholder') },
				required: true,
				nullable: false,
				searchable: true,
				note: tr('pdf_studio.field.templates.name.required_note'),
				translations: fieldTranslation('Nombre de la plantilla'),
				group: 'group_general',
			},
			{
				field: 'theme',
				type: 'integer',
				interface: 'select-dropdown-m2o',
				options: {
					template: '{{ name }}',
					iconRight: 'palette',
					placeholder: tr('pdf_studio.field.templates.theme.placeholder'),
					// Archived themes leave the selector, but a theme already in use keeps generating (L15).
					filter: { _or: [{ archived: { _eq: false } }, { archived: { _null: true } }] },
				},
				 special: ['m2o'],
				nullable: true,
				indexed: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.theme.note'),
				translations: fieldTranslation('Tema'),
				group: 'group_general',
				width: 'half',
			},
			{
				field: 'logo',
				type: 'uuid',
				interface: 'file-image',
				special: ['file'],
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.logo.note'),
				translations: fieldTranslation('Logo'),
				group: 'group_general',
				width: 'half',
			},
			groupField('group_content', 'Contenido', 'code'),
			groupNotice('notice_content', 'group_content', 'pdf_studio.group.templates.content'),
			{
				field: 'html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.html.placeholder') },
				searchable: false,
				note: tr('pdf_studio.field.templates.html.note'),
				translations: fieldTranslation('HTML'),
				group: 'group_content',
			},
			{
				field: 'css',
				type: 'text',
				interface: 'input-code',
				options: { language: 'css', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.css.placeholder') },
				searchable: false,
				note: tr('pdf_studio.field.templates.css.note'),
				translations: fieldTranslation('CSS'),
				group: 'group_content',
			},
			{
				field: 'header_html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.header_html.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.header_html.note'),
				translations: fieldTranslation('HTML del encabezado'),
				group: 'group_content',
			},
			{
				field: 'footer_html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.footer_html.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.footer_html.note'),
				translations: fieldTranslation('HTML del pie'),
				group: 'group_content',
			},
			groupField('group_document', 'Opciones del documento', 'tune'),
			groupNotice('notice_document', 'group_document', 'pdf_studio.group.templates.document'),
			{
				field: 'pdf_watermark',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'branding_watermark', placeholder: tr('pdf_studio.field.templates.pdf_watermark.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.pdf_watermark.note'),
				translations: fieldTranslation('Marca de agua'),
				group: 'group_document',
				width: 'half',
			},
			{
				field: 'pdf_password_field',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'lock', placeholder: tr('pdf_studio.field.templates.pdf_password_field.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.pdf_password_field.note'),
				translations: fieldTranslation('Campo del registro con la contraseña'),
				retiredTranslations: [
					{ language: ES_MX, translation: 'Campo de contraseña' },
					{ language: EN_US, translation: 'Password field' },
				],
				group: 'group_document',
				width: 'half',
			},
			{
				// The host encrypts it with its SECRET and answers the mask to every identity.
				// `text`, because the stored ciphertext is longer than the password.
				field: 'pdf_password',
				type: 'text',
				interface: 'input',
				special: ['encrypt'],
				options: { iconRight: 'password', masked: true, placeholder: tr('pdf_studio.field.templates.pdf_password.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.pdf_password.note'),
				translations: fieldTranslation('Contraseña del PDF'),
				group: 'group_document',
				width: 'half',
			},
			{
				field: 'pdf_timezone',
				type: 'string',
				interface: 'select-dropdown',
				options: {
					allowOther: true,
					allowNone: true,
					placeholder: tr('pdf_studio.field.templates.pdf_timezone.placeholder'),
					choices: [
						'UTC', 'America/Mexico_City', 'America/Cancun', 'America/Tijuana', 'America/New_York', 'America/Chicago',
						'America/Los_Angeles', 'America/Bogota', 'America/Argentina/Buenos_Aires', 'America/Sao_Paulo', 'Europe/Madrid',
						'Europe/London',
					].map((zone) => ({ text: zone, value: zone })),
				},
				defaultValue: 'UTC',
				retiredDefault: null,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.pdf_timezone.note'),
				translations: fieldTranslation('Zona horaria'),
				group: 'group_document',
			},
			{
				field: 'pdf_accessibility',
				type: 'alias',
				interface: 'group-detail',
				special: ['alias', 'no-data', 'group'],
				options: { start: 'open', headerIcon: 'accessibility_new' },
				translations: fieldTranslation('Accesibilidad'),
			},
			groupNotice('notice_accessibility', 'pdf_accessibility', 'pdf_studio.group.templates.accessibility'),
			...(['pdf_tagged', 'pdf_bookmarks'] as const).map((field): DesiredField => ({
				field,
				type: 'boolean',
				interface: 'boolean',
				special: ['cast-boolean'],
				defaultValue: false,
				nullable: false,
				searchable: false,
				group: 'pdf_accessibility',
				width: 'half',
				note: tr(`pdf_studio.field.templates.${field}.note`),
				translations: fieldTranslation(field === 'pdf_tagged' ? 'PDF etiquetado' : 'Marcadores desde los títulos'),
			})),
			{
				field: 'pdf_bookmarks_notice',
				type: 'alias',
				interface: 'presentation-notice',
				special: ['alias', 'no-data'],
				options: { color: 'info', text: tr('pdf_studio.field.templates.pdf_bookmarks.notice') },
				conditions: [{ name: 'pdf_studio_bookmarks_off', rule: { pdf_bookmarks: { _neq: true } }, hidden: true }],
				group: 'pdf_accessibility',
				translations: fieldTranslation('Aviso de marcadores'),
			},
			{
				field: 'pdf_language',
				type: 'string',
				interface: 'select-dropdown',
				options: {
					allowOther: false,
					allowNone: false,
					placeholder: tr('pdf_studio.field.templates.pdf_language.placeholder'),
					choices: [
						{ text: 'Español (México) · es-MX', value: 'es-MX' },
						{ text: 'English (United States) · en-US', value: 'en-US' },
					],
				},
				// What earlier releases shipped: a host still holding exactly this takes the two languages.
				retiredChoices: [
					{ text: 'Español (México) · es-MX', value: 'es-MX' },
					{ text: 'English (United States) · en-US', value: 'en-US' },
					{ text: 'Português (Brasil) · pt-BR', value: 'pt-BR' },
				],
				defaultValue: 'en-US',
				retiredDefault: null,
				nullable: true,
				searchable: false,
				group: 'pdf_accessibility',
				note: tr('pdf_studio.field.templates.pdf_language.note'),
				validation: { _and: [{ _or: [{ pdf_language: { _null: true } }, { pdf_language: { _regex: LANGUAGE_TAG_PATTERN } }] }] },
				validationMessage: tr('pdf_studio.field.templates.pdf_language.validation'),
				// Formats use the language too, so it always shows. Earlier releases stored this
				// condition as hidden; stored conditions merge by name, so it stays to replace it.
				conditions: [{
					name: 'pdf_studio_untagged',
					rule: { _and: [{ pdf_tagged: { _neq: true } }, { pdf_bookmarks: { _neq: true } }] },
					hidden: false,
					clear_hidden_value_on_save: false,
				}],
				translations: fieldTranslation('Idioma del documento'),
			},
			archivedField(),
			...auditFields(),
		],
		relations: [
			{ collection: 'pdf_templates', field: 'theme', relatedCollection: 'pdf_themes' },
			{
				collection: 'pdf_templates',
				field: 'logo',
				relatedCollection: 'directus_files',
				onDelete: 'SET NULL',
				onUpdate: 'NO ACTION',
			},
			...userAuditRelations('pdf_templates'),
		],
	},
	{
		collection: 'pdf_themes',
		singleton: false,
		icon: 'palette',
		note: tr('pdf_studio.collection.themes.note'),
		translations: [
			{ language: ES_MX, translation: 'Temas PDF', singular: 'Tema PDF', plural: 'Temas PDF' },
			{ language: EN_US, translation: 'PDF Themes', singular: 'PDF Theme', plural: 'PDF Themes' },
		],
		sortField: 'sort',
		archive: archiveSettings(),
		fields: [
			{
				field: 'id',
				type: 'integer',
				interface: 'input',
				primaryKey: true,
				autoIncrement: true,
				hidden: true,
				readonly: true,
				nullable: false,
				searchable: false,
				translations: fieldTranslation('ID'),
			},
			groupField('group_general', 'General', 'palette'),
			groupNotice('notice_general', 'group_general', 'pdf_studio.group.themes.general'),
			{
				field: 'name',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'label', placeholder: tr('pdf_studio.field.themes.name.placeholder') },
				required: true,
				nullable: false,
				unique: true,
				translations: fieldTranslation('Nombre'),
				group: 'group_general',
			},
			{
				field: 'description',
				type: 'text',
				interface: 'input-multiline',
				options: { iconRight: 'notes', placeholder: tr('pdf_studio.field.themes.description.placeholder') },
				nullable: true,
				translations: fieldTranslation('Descripción'),
				group: 'group_general',
			},
			groupField('group_styles', 'Estilos', 'code'),
			groupNotice('notice_styles', 'group_styles', 'pdf_studio.group.themes.styles'),
			{
				field: 'css',
				type: 'text',
				interface: 'input-code',
				options: { language: 'css', iconRight: 'code', placeholder: tr('pdf_studio.field.themes.css.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.themes.css.note'),
				translations: fieldTranslation('CSS'),
				group: 'group_styles',
			},
			archivedField(),
			...auditFields(),
		],
		relations: [...userAuditRelations('pdf_themes')],
		seeds: THEME_SEEDS,
	},
	{
		collection: 'pdf_settings',
		singleton: true,
		icon: 'settings',
		note: tr('pdf_studio.collection.settings.note'),
		translations: [
			{ language: ES_MX, translation: 'Configuración PDF Studio', singular: 'Configuración PDF Studio', plural: 'Configuración PDF Studio' },
			{ language: EN_US, translation: 'PDF Studio Settings', singular: 'PDF Studio Settings', plural: 'PDF Studio Settings' },
		],
		sortField: 'sort',
		fields: [
			{
				field: 'id',
				type: 'integer',
				interface: 'input',
				primaryKey: true,
				autoIncrement: true,
				hidden: true,
				readonly: true,
				nullable: false,
				searchable: false,
				translations: fieldTranslation('ID'),
			},
			groupField('group_connection', 'Conexión', 'link'),
			groupNotice('notice_connection', 'group_connection', 'pdf_studio.group.settings.connection'),
			{
				field: 'gotenberg_url',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'link', placeholder: tr('pdf_studio.field.settings.gotenberg_url.placeholder') },
				required: true,
				nullable: false,
				searchable: false,
				note: tr('pdf_studio.field.settings.gotenberg_url.note'),
				// The host excludes `@` and `:`, so a user name or password cannot be saved.
				validation: urlRule('^https?://([^\\s/?#@:\\[\\]]+|\\[[0-9A-Fa-f:.]+\\])(:[0-9]{0,5})?([/?#].*)?\\s*$'),
				retiredValidation: urlRule('^https?://[^\\s/]+'),
				validationMessage: tr('pdf_studio.field.settings.gotenberg_url.validation'),
				translations: fieldTranslation('URL de Gotenberg'),
				group: 'group_connection',
			},
			{
				field: 'timeout_seconds',
				type: 'integer',
				interface: 'input',
				options: { iconRight: 'timer', placeholder: tr('pdf_studio.field.settings.timeout_seconds.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.timeout_seconds.note'),
				// Bounded when saving only: a longer value already stored keeps generating.
				validation: { _and: [{ _or: [{ timeout_seconds: { _null: true } }, { timeout_seconds: { _between: [1, 300] } }] }] },
				validationMessage: tr('pdf_studio.field.settings.timeout_seconds.validation'),
				translations: fieldTranslation('Tiempo de espera (segundos)'),
				group: 'group_connection',
			},
			groupField('group_downloads', 'Descargas', 'download'),
			groupNotice('notice_downloads', 'group_downloads', 'pdf_studio.group.settings.downloads'),
			{
				field: 'filename_prefix',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'tag', placeholder: tr('pdf_studio.field.settings.filename_prefix.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.filename_prefix.note'),
				translations: fieldTranslation('Prefijo de archivo'),
				group: 'group_downloads',
				width: 'half',
			},
			{
				field: 'batch_size',
				type: 'integer',
				interface: 'input',
				options: { iconRight: 'numbers', placeholder: tr('pdf_studio.field.settings.batch_size.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.batch_size.note'),
				translations: fieldTranslation('Tamaño de lote'),
				group: 'group_downloads',
				width: 'half',
			},
			groupField('group_output', 'Salida PDF', 'picture_as_pdf'),
			groupNotice('notice_output', 'group_output', 'pdf_studio.group.settings.output'),
			{
				field: 'color_mode',
				type: 'string',
				interface: 'select-radio',
				options: {
					choices: [
						{ text: tr('pdf_studio.field.settings.color_mode.color'), value: 'color' },
						{ text: tr('pdf_studio.field.settings.color_mode.gray'), value: 'gray' },
						{ text: tr('pdf_studio.field.settings.color_mode.cmyk'), value: 'cmyk' },
						{ text: tr('pdf_studio.field.settings.color_mode.rgb'), value: 'rgb' },
					],
				},
				defaultValue: null,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.color_mode.note'),
				translations: fieldTranslation('Modo de color'),
				group: 'group_output',
			},
			{
				field: 'optimize',
				type: 'boolean',
				interface: 'boolean',
				defaultValue: true,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.optimize.note'),
				translations: fieldTranslation('Optimizar PDF'),
				group: 'group_output',
			},
			{
				field: 'optimize_passes',
				type: 'json',
				interface: 'select-multiple-checkbox',
				retiredInterface: 'input-code',
				options: { choices: OPTIMIZE_PASSES.map((value) => ({ text: tr(`pdf_studio.field.settings.optimize_passes.${value}`), value })) },
				conditions: [
					{ name: 'pdf_studio_optimize_off', rule: { optimize: { _eq: false } }, hidden: true, clear_hidden_value_on_save: false },
				],
				defaultValue: null,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.optimize_passes.note'),
				translations: fieldTranslation('Pases de optimización'),
				group: 'group_output',
			},
			groupField('group_ai', 'Agentes de IA (MCP)', 'smart_toy'),
			groupNotice('notice_ai', 'group_ai', 'pdf_studio.group.settings.ai'),
			{
				field: 'mcp_enabled',
				type: 'boolean',
				interface: 'boolean',
				special: ['cast-boolean'],
				defaultValue: false,
				nullable: false,
				searchable: false,
				note: tr('pdf_studio.field.settings.mcp_enabled.note'),
				translations: fieldTranslation('Servidor MCP'),
				group: 'group_ai',
			},
			{
				field: 'mcp_guide',
				type: 'alias',
				interface: 'pdf-studio-mcp-guide',
				special: ['alias', 'no-data'],
				translations: fieldTranslation('Cómo conectar tu agente'),
				group: 'group_ai',
			},
			...auditFields(),
		],
		relations: [...userAuditRelations('pdf_settings')],
		seeds: [SETTINGS_SEED],
	},
];

/**
 * The fields Directus's own collection metadata carries (S1–S2).
 *
 * They live on `directus_collections` rather than in an owned collection because the
 * toggle and assignment belong to the collection: Studio shows them in "Collection
 * Settings" and the native Guardar button persists them with the rest of the collection
 * meta. The divider groups the toggle and the selector under the PDF Studio icon.
 */
export const COLLECTION_DIVIDER_FIELD = 'pdf_studio_divider';
export const COLLECTION_ENABLED_FIELD = 'pdf_studio_enabled';
export { COLLECTION_TEMPLATE_FIELD, LEGACY_COLLECTION_TEMPLATE_FIELD };

/** Directus's own item selector edits the assignment (S1). */
export const COLLECTION_TEMPLATE_INTERFACE = 'collection-item-dropdown';

/**
 * The bundle's part of a collection Directus owns.
 *
 * A system collection is never created, recreated or described by initialization: the
 * planner only adds the missing fields or adopts existing ones, keeping every other
 * metadata value and the stored assignment. The selector is disabled natively while the
 * toggle is off, which leaves the saved assignment untouched. There is no relation and
 * no foreign key, so an assignment pointing at a deleted template is refused at
 * generation time instead of vanishing silently (S2).
 */
export const SYSTEM_SCHEMA: DesiredSchema = [
	{
		collection: 'directus_collections',
		system: true,
		singleton: false,
		fields: [
			{
				field: COLLECTION_DIVIDER_FIELD,
				type: 'alias',
				interface: 'presentation-divider',
				special: ['alias', 'no-data'],
				options: { icon: 'picture_as_pdf', title: tr('pdf_studio.field.collections.divider.title') },
				translations: fieldTranslation('Acciones de PDF Studio'),
				sort: 100,
			},
			{
				field: COLLECTION_ENABLED_FIELD,
				type: 'boolean',
				interface: 'boolean',
				special: ['cast-boolean'],
				defaultValue: false,
				nullable: false,
				translations: fieldTranslation('Activar PDF Studio'),
				sort: 101,
			},
			{
				// The column earlier releases assigned into: hidden where it exists, never
				// created and never dropped. Initialization moves its values (S2).
				field: LEGACY_COLLECTION_TEMPLATE_FIELD,
				type: 'integer',
				interface: 'input',
				hidden: true,
				nullable: true,
				onlyExisting: true,
			},
			{
				field: COLLECTION_TEMPLATE_FIELD,
				type: 'json',
				interface: COLLECTION_TEMPLATE_INTERFACE,
				special: ['cast-json'],
				options: {
					selectedCollection: 'pdf_templates',
					template: '{{name}}',
					// Archived templates leave the selector; an assigned one keeps generating (L15).
					filter: { _or: [{ archived: { _eq: false } }, { archived: { _null: true } }] },
				},
				nullable: true,
				translations: fieldTranslation('Plantilla PDF'),
				sort: 102,
				conditions: [
					{
						name: COLLECTION_ENABLED_FIELD,
						rule: { [COLLECTION_ENABLED_FIELD]: { _neq: true } },
						readonly: true,
					},
				],
			},
		],
	},
];
