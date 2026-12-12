# Design

The visual system of a PDF Studio document: what the bundle owns, what a theme owns, and what a
template owns.

## Who owns what

| Layer | Owns | Changed by |
| --- | --- | --- |
| Shell (`index.html`, `global.css`) | metas, stylesheet order, the `@page` defaults, the fixed header/footer placement | nobody — it is code in `src/generate/document.ts` |
| Theme (`theme.css`) | `:root` custom properties and typographic rules | editing `pdf_themes.css` in the Studio |
| Template (body, header, footer, `template.css`) | markup, layout, `@page` overrides | editing a `pdf_templates` row |

A template that omits `@page` inherits the A4 portrait / 12 mm defaults; a theme can never
define page geometry.

## The six seeded presets

`pdf_themes` is seeded on first install with six presets. They are ordinary rows: editable,
copyable, deletable, and only inserted while the collection is empty. Their `description` field
carries a one-line summary in Spanish as stored data.

| Theme | Font stack | Accent | Headings | Table border | Fits |
| --- | --- | --- | --- | --- | --- |
| Professional | `var(--font-inter, "Inter"), "Helvetica Neue", Arial, sans-serif` | navy `#1f3a5f` | uppercase, `0.04em` tracking | `1px solid #d5dbe3` | Neutral business documents: invoices, order confirmations, statements. |
| Corporate | `var(--font-open-sans, "Open Sans"), "Segoe UI", Arial, sans-serif` | azure `#0f62fe` | unchanged case | `1px solid #c6d3f0`, header row on `#eaf0fb` | Client-facing reports where a banded table header helps scanning long line-item tables. |
| Elegant | `Georgia, "Times New Roman", serif` | bronze `#7a5c3e` | italic | `1px solid #e4dbd0` | Editorial output: certificates, letters, quotes with fine rules. |
| Executive | `Georgia, "Times New Roman", serif` | deep navy `#14213d` | uppercase, `0.1em` tracking | `1px solid #ccd2e0` | High-contrast formal documents: board proposals, contracts, cover statements. |
| Minimal | `system-ui, -apple-system, sans-serif` | ink `#111111` | unchanged case | `1px solid #e5e5e5` | The least opinionated base; anything where the template's own layout should carry the design. |
| Modern | `var(--font-inter, "Inter"), system-ui, sans-serif` | violet `#5b21b6` | lowercase, `0.01em` tracking | `1px solid #ddd6fe` | Contemporary product material: spec sheets, changelogs, marketing-adjacent reports. |

A preset that names a delivered family reads it through the `--font-*` variable `fonts.css`
publishes (see [Fonts](#fonts)) and always carries a fallback family beside it. A bare `var()`
that resolves to nothing invalidates the whole `font-family` declaration, so the fallback is what
keeps a stack usable on a host where that family was never installed. Serif presets keep
`Georgia`, which the engine's Chromium carries; `fonts/` ships no serif family.

### What a preset actually sets

Only `:root` custom properties. Nothing else, and no selector of its own — which is why editing
a preset can never break a template that references the variables:

| Variable | Set by |
| --- | --- |
| `--pdf-font-family` | all six |
| `--pdf-accent` | all six |
| `--pdf-heading-transform` | all six (`uppercase`, `lowercase` or `none`) |
| `--pdf-table-border` | all six |
| `--pdf-heading-letter-spacing` | Professional `0.04em`, Executive `0.1em`, Modern `0.01em` |
| `--pdf-heading-font-style` | Elegant only (`italic`) |
| `--pdf-table-header-background` | Corporate only (`#eaf0fb`) |

`global.css` ships page rules and the fixed header/footer placement, **not** typography: it
never consumes these variables. The template CSS does, which is what makes one template usable
with six themes. Optional variables need a fallback, because not every preset sets them:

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
| `fonts/geist-mono/` | `--font-geist-mono` | `Geist Mono` |

Inside the document a font is addressed by its bare file name — the name the engine writes the
part under — so a theme or template stylesheet writes `url("inter-variable.ttf")`. File names must
therefore be unique across family directories.

The variable name is `--font-` plus the directory name, unchanged otherwise. It exists only
while that family ships with the request, which is why a consumer writes
`var(--font-inter, "Inter")`: the fallback keeps the declaration valid when the family is absent,
and the variable lets an operator remap the family from theme CSS without editing a preset.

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
Page counters ("page X of Y") are not available in this cycle.

## Naming

| Name | Convention | Meaning |
| --- | --- | --- |
| Custom properties | `--pdf-<role>`, on `:root` only | The bundle's theme contract. `--pdf-` is reserved for it: never repurpose one of these names for a value a preset does not set. |
| Wrapper classes | `pdf-studio-<part>` | Emitted by the shell: `pdf-studio-header`, `pdf-studio-footer`. Do not reuse them for template content. |
| Utility classes | `go-<purpose>` | Reserved prefix for utility classes in this repository's own CSS (`go-stack`, `go-row`, `go-muted`). No utility class ships in this cycle — `src/` contains none — so the prefix only reserves the namespace. |

Class names in a template are the template author's business; the shell styles nothing they
write, and a template's own classes are not part of any contract.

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
references are refused. The operator's font files are scanned once per generation request and
sent as binary parts beside `fonts.css`, so a family is delivered with the document rather than
installed into the engine. The layout, the naming rules and the `--font-*` contract are in
[fonts/README.md](fonts/README.md).

## Document safety, in design terms

Markup is output as written, so a template author cannot inject a script even by rendering a
field: field values are escaped, `<script>` elements and inline `on*` handlers are stripped,
and every reference is resolved against the assets the request sends — a remote URL, or a local
file that is not one of those three stylesheets, fails the generation instead of being loaded.
