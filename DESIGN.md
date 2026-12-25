# Design

The visual system of a PDF Studio document: what the bundle owns, what a theme owns, and what a
template owns.

## Who owns what

| Layer | Owns | Changed by |
| --- | --- | --- |
| Shell (`index.html`, `global.css`) | metas, stylesheet order, the `@page` defaults, the fixed header/footer placement | nobody — it is code in `src/generate/document.ts` |
| Theme (`theme.css`) | `:root` custom properties and typographic rules | editing `pdf_themes.css` in the Studio |
| Template (body, header, footer, `template.css`) | markup, layout, `@page` overrides, optional logo and its placement | editing a `pdf_templates` row |

A template that omits `@page` inherits the A4 portrait / 12 mm defaults; a theme can never
define page geometry. The [`{{logo}}` marker](docs/template-syntax.md#template-logo) emits a
fixed `.pdf-logo` image. The server validates and embeds the selected file once per request,
using the caller's Directus file permissions.

## The nine seeded presets

`pdf_themes` is seeded on first install with nine presets over the eight families `fonts/`
delivers, so no preset depends on a font this bundle does not ship: Inter serves Professional,
Modern and Software, Lato serves Editorial and Executive, and Open Sans, Roboto, Poppins, Geist,
Geist Mono and JetBrains Mono appear once each — the two monospace families inside Technical's
labels and Software's code blocks. They are ordinary rows: editable, copyable, deletable, and
only inserted while the collection is empty. Their `description` field carries a one-line summary
in Spanish as stored data.

| Theme | Font stack | Accent | Headings | Table border | Fits |
| --- | --- | --- | --- | --- | --- |
| Professional | `var(--font-inter, "Inter"), "Helvetica Neue", Arial, sans-serif` | navy `#1f3a5f` | uppercase, `0.04em` tracking | `1px solid #d5dbe3` | Neutral business documents: invoices, order confirmations, statements. |
| Modern | `var(--font-inter, "Inter"), system-ui, sans-serif` | violet `#5b21b6` | lowercase, `0.01em` tracking | `1px solid #ddd6fe` | Contemporary product material: spec sheets, changelogs, marketing-adjacent reports. |
| Corporate | `var(--font-open-sans, "Open Sans"), "Segoe UI", Arial, sans-serif` | azure `#0f62fe` | unchanged case | `1px solid #c6d3f0`, header row on `#eaf0fb` | Client-facing reports where a banded table header helps scanning long line-item tables. |
| Welcoming | `var(--font-roboto, "Roboto"), "Helvetica Neue", Arial, sans-serif` | green `#15803d` | unchanged case, airy rows (`9pt 10pt` cell padding) | `1px solid #d1e7dd` | Customer letters, notices and onboarding documents that should not read as bureaucratic. |
| Playful | `var(--font-poppins, "Poppins"), "Trebuchet MS", sans-serif` | amber `#b45309` | `700`, `-0.01em` tracking, rounded table corners | `1px solid #fcd9a8` | Campaign one-pagers, event handouts, anything with an informal audience. |
| Editorial | `var(--font-lato, "Lato"), Georgia, "Times New Roman", serif` | bronze `#7a5c3e` | italic | `1px solid #e4dbd0` | Editorial output: certificates, letters, quotes with fine rules. |
| Executive | `var(--font-lato, "Lato"), "Helvetica Neue", Arial, sans-serif` | deep navy `#14213d` | `900`, uppercase, `0.1em` tracking | `1px solid #ccd2e0` | High-contrast formal documents: board proposals, contracts, cover statements. |
| Technical | `var(--font-geist, "Geist"), system-ui, sans-serif`, Geist Mono on labels and `code` | slate `#334155` | unchanged case, uppercase mono `th` at `0.08em`, `9.5pt` tables | `1px solid #e2e8f0` | Dense data appendices, logs and inventories where every row must be scannable. |
| Software | `var(--font-inter, "Inter"), system-ui, sans-serif`, JetBrains Mono in `pre`/`code` | teal `#0f766e` | unchanged case, code blocks on `#0f172a` | `1px solid #ccfbf1` | Developer documentation, release notes and runbooks that carry code samples. |

A preset that names a delivered family reads it through the `--font-*` variable `fonts.css`
publishes (see [Fonts](#fonts)) and always carries a fallback family beside it. A bare `var()`
that resolves to nothing invalidates the whole `font-family` declaration, so the fallback is what
keeps a stack usable on a host where that family was never installed. Editorial and Executive
keep `Georgia` inside their own stacks rather than as their primary family: `fonts/` ships no
serif, and the delivered `Lato` carries the character instead.

### What a preset may style

All nine presets contain their own editable typography, spacing, tables and block
styles. They apply directly to the document's HTML. No wrapper or template CSS is required.

| May appear | Selectors |
| --- | --- |
| Yes | `:root` and the closed list of HTML elements in `src/shared/schema/preset-css.ts`, including headings, lists, tables, quotations, figures and code |
| Yes | optional emphasis classes `.pdf-note`, `.pdf-status`, `.pdf-total` |
| Yes | the two wrapper classes the bundle emits, `.pdf-studio-header` and `.pdf-studio-footer` |
| No | `!important` |
| No | `@page` (page geometry belongs to the template) |
| No | any id, and any class the bundle does not own — a template's classes are its own business |

The rule is enforced in code, not only here: `presetCssViolations` in
[`src/shared/schema/preset-css.ts`](src/shared/schema/preset-css.ts) masks comments and quoted
strings, then checks `!important`, `@page` (CSS escapes decoded, so `@p\61 ge` is caught), and
every selector of every rule. The seeds are asserted at module load, so a preset that breaks the
contract cannot ship, and `test/shared/preset-css.test.js` pins both directions. This pass covers
the seeds only: a theme row an operator edited is ordinary theme CSS and is not validated, beyond
the `@page` guard the render path applies.

| Variable | Set by |
| --- | --- |
| `--pdf-font-family` | all nine |
| `--pdf-accent` | all nine |
| `--pdf-heading-transform` | all nine (`uppercase`, `lowercase` or `none`) |
| `--pdf-table-border` | all nine |
| `--pdf-heading-letter-spacing` | Professional `0.04em`, Executive `0.1em`, Modern `0.01em`, Playful `-0.01em` |
| `--pdf-heading-font-style` | Editorial only (`italic`) |
| `--pdf-table-header-background` | Corporate only (`#eaf0fb`) |

The presets keep header and footer spacing and typography but add no separator rules.
`global.css` ships page rules and the fixed header/footer placement, **not** typography: it
never consumes these variables. Each preset consumes its tokens in its own stylesheet.
For older variable-only themes, template CSS can supply those rules. This example is not
needed for the bundled presets and would override parts of their designs:

```css
/* template.css */
body { font-family: var(--pdf-font-family); color: #1b1b1b; }

h1, h2 {
  color: var(--pdf-accent);
  text-transform: var(--pdf-heading-transform, none);
  letter-spacing: var(--pdf-heading-letter-spacing, normal);
  font-style: var(--pdf-heading-font-style, normal);
}

table { width: 100%; border-collapse: collapse; }
th { background: var(--pdf-table-header-background, transparent); }
td, th { border: var(--pdf-table-border); padding: 4pt 6pt; text-align: left; }
```

## Delivered families (`--font-*`)

`fonts.css`, composed from the operator's `fonts/` directory and linked **after** every other
stylesheet, publishes one variable per delivered family plus one `@font-face` per file:

| Directory | Variable | Family |
| --- | --- | --- |
| `fonts/inter/` | `--font-inter` | `Inter` |
| `fonts/open-sans/` | `--font-open-sans` | `Open Sans` |
| `fonts/roboto/` | `--font-roboto` | `Roboto` |
| `fonts/poppins/` | `--font-poppins` | `Poppins` |
| `fonts/lato/` | `--font-lato` | `Lato` |
| `fonts/geist/` | `--font-geist` | `Geist` |
| `fonts/geist-mono/` | `--font-geist-mono` | `Geist Mono` |
| `fonts/jetbrains-mono/` | `--font-jetbrains-mono` | `JetBrains Mono` |

Inside the document a font is addressed by its bare file name — the name the engine writes the
part under — so a theme or template stylesheet writes `url("inter-variable.ttf")`. File names must
therefore be unique across family directories.

The variable name is `--font-` plus the directory name, unchanged otherwise. It exists only
while that family ships with the request, which is why a consumer writes
`var(--font-inter, "Inter")`: the fallback keeps the declaration valid when the family is absent,
but a theme cannot remap a delivered family by redeclaring the variable: `fonts.css` is linked
later and redefines it on `:root`.

## Page geometry (`@page`)

`global.css`, the first stylesheet in every document, carries the `@page` rule below plus the
fixed-block placement described further down. The converter is called with
`preferCssPageSize=true`, so a stylesheet `@page` rule wins over the engine's own default and
the last one wins in cascade order:

| Stylesheet | May define `@page` | Effect |
| --- | --- | --- |
| `global.css` | yes (bundle) | A4 portrait, 12 mm on every side |
| `theme.css` | **no** | The generation fails with `PDF_STUDIO_TEMPLATE_INVALID`: "Theme CSS cannot define @page; set print page rules in template CSS." |
| `template.css` | yes | Overrides the defaults for that template, for example `@page { size: A4 landscape; margin: 20mm 15mm; }` |

The theme guard reads the theme CSS with comments and quoted strings masked and CSS escapes
decoded, so `@p\61 ge` is caught while `/* @page */` in a comment is not a false positive.
Page geometry belongs to the template because a theme is shared by templates with different
layouts.

## Fixed header and footer

`pdf_templates.header_html` and `footer_html` are rendered with the same record and the same
syntax as the body, then wrapped in the only classes PDF Studio ever adds:

```html
<div class="pdf-studio-header">…header_html…</div>
…rendered body…
<div class="pdf-studio-footer">…footer_html…</div>
```

`global.css` positions both:

```css
.pdf-studio-header,
.pdf-studio-footer { position: fixed; left: 0; right: 0; z-index: -1; }
.pdf-studio-header { top: 0; }
.pdf-studio-footer { bottom: 0; }
```

`z-index: -1` keeps a body that grows past the margins from covering them. They are not
Gotenberg header/footer parts: a run stays one conversion per record, and the `@page` margins
keep control of the content area — so reserve room in those margins for the blocks yourself.
Page counters ("page X of Y") come from `@page` margin boxes in the template CSS.

## Naming

| Name | Convention | Meaning |
| --- | --- | --- |
| Custom properties | `--pdf-<role>`, on `:root` only | The bundle's theme contract. `--pdf-` is reserved for it: never repurpose one of these names for a value a preset does not set. |
| Wrapper classes | `pdf-studio-<part>` | Emitted by the shell: `pdf-studio-header`, `pdf-studio-footer`. Do not reuse them for template content. |
| Utility classes | `pdf-<purpose>` | Prefix of the Studio UI utility classes in `src/styles/globals.css`, so the injected stylesheet cannot collide with Directus Studio. |

Use English class names. Apart from `.pdf-note`, `.pdf-status` and `.pdf-total`, template
content classes belong to the template author, not to the shipped themes.

## Composition order

`composeDocument` writes one `index.html` and sends the stylesheets beside it under the names
that document links:

```
index.html
├── <head>
│   ├── <meta charset="utf-8">
│   ├── head metas        viewport, HandheldFriendly, MobileOptimized,
│   │                     responsive-embedded-sizing, format-detection
│   ├── link global.css   @page defaults + fixed header/footer placement
│   ├── link theme.css    the template's readable theme, when it has one
│   └── link template.css the template's own CSS, when it is not empty
└── <body>
    ├── <div class="pdf-studio-header">   rendered header_html, when set
    ├── rendered body                     the template's html, scripts stripped
    └── <div class="pdf-studio-footer">   rendered footer_html, when set
```

Cascade follows that link order, so `template.css` is last of the three and wins over
`theme.css`, which wins over `global.css`. An absent theme or an empty template CSS removes its
link instead of sending an empty file. `fonts.css` follows all three, and carries only
`@font-face` rules and the `--font-*` variables, so it changes no style of its own.

## Fonts

The bundle never fetches a font at runtime: the engine gets what the request carries, and remote
references are refused. The operator's font files are scanned once per generation request, and
the families the CSS or markup names are sent as binary parts beside `fonts.css`, so a family is delivered with the document rather than
installed into the engine. The layout, the naming rules and the `--font-*` contract are in
[fonts/README.md](fonts/README.md).

## Document safety, in design terms

Markup is output as written, so a template author cannot inject a script even by rendering a
field: field values are escaped, `<script>` elements and inline `on*` handlers are stripped,
and every reference is resolved against the assets the request sends — a remote URL, or a local
file that is not one of those three stylesheets, `fonts.css` or a delivered font file, fails the generation instead of being loaded.
