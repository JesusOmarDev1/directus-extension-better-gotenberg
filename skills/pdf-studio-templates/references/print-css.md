# Print CSS, template fields and layout

## Template fields

| Field | Value |
| --- | --- |
| `name` | Required |
| `html` | Body markup, required to render |
| `css` | Template CSS; no markers |
| `header_html`, `footer_html` | Optional, same syntax |
| `pdf_watermark` | One line of text, gray diagonal on every page; empty = none |
| `pdf_password` | Fixed password for every PDF of the template; masked and stored encrypted. The user types it in Studio: never ask for it or print it |
| `pdf_password_field` | Name of a record field (not a path, not the password) whose text or number value opens that record's PDF |
| `theme` | Id in `pdf_themes`; required to render |
| `logo` | Id of a PNG or JPEG in Directus Files, at most 512 KiB; then place `{{logo}}` |
| `pdf_tagged` | Tagged PDF for screen readers |
| `pdf_bookmarks` | Outline from `h1`–`h6`; implies tagging |
| `pdf_language` | `es-MX` or `en-US` (default `en-US`); the default language of the document and format helpers (`?lang=` overrides it) |
| `pdf_timezone` | IANA zone such as `America/Mexico_City` for timestamps in `date`/`datetime`; default `UTC` |

Use real headings, `thead`/`th` and `lang`-appropriate text for accessibility. Tagging is not a PDF/UA certification.

With a password field, the value must be non-blank text or a number; single PDFs and ZIP entries are encrypted, the Studio preview is not, and a merged PDF of several records is refused. A template that prints the field prints the password. When both are set the record field wins; with only `pdf_password`, a merged PDF is encrypted with it.

The PDF's title is the download filename without `.pdf`; no template field sets it.

## Page setup

Default: A4 portrait, 12mm margins. Override with `@page` in **template CSS only**.

`size: 80mm auto` is not refused but silently prints A4: give both dimensions, as in `size: 80mm 200mm`.

```css css
@page { size: A4 landscape; margin: 15mm; }
.pdf-logo { max-height: 18mm; border: 0; }
h2 { break-after: avoid; }
.new-page { break-before: page; }
.keep { break-inside: avoid; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
```

```html body
<h1>{{ $title }}</h1>
<div class="keep"><p class="pdf-total">Total: {{ $total }}</p></div>
<div class="new-page"><h2>Terms</h2></div>
```

### Totals or signature alone on a page

Put the block in one `break-inside: avoid` wrapper together with what explains it (closing remarks, a short summary, or a reference line), so a page that receives it still makes sense. Nothing can select the last printed row of a loop, so check the pages of a short and a long record.

```html body
<div class="keep">
<p>Order {{ $number }}{{#if $total}} · Total {{number $total 2}}{{/if}}</p>
{{#if $notes}}<p>{{ $notes }}</p>{{/if}}
<p class="signature">Signature: ______________</p>
</div>
```

## Header and footer

`header_html` and `footer_html` repeat on every page, fixed to the top and bottom of the content area, painted **behind** the body. They reserve no space, and `@page` margins move them together with the body.

```html footer
<div>Order {{ $number }}</div>
```

### Page numbers

Use a margin box of `@page` in the **template CSS**, never a marker or the footer field. Write `size` and `margin` first.

```css css
@page {
  margin: 20mm;
  @bottom-center { content: "Page " counter(page) " of " counter(pages); font-family: Arial, sans-serif; font-size: 9px; }
}
```

A margin box does not inherit the body font, so without `font-family` it prints in a serif fallback: set family and size in each box, matching the body.

Limits: no record values inside margin boxes; the HTML preview does not show them; in a merged PDF each record restarts at page 1 with its own total.

To reserve space on every page, wrap the body in a frame table whose empty `thead`/`tfoot` repeat. Set heights to the header and footer height, and check the generated PDF.

```html body
<table class="frame">
<thead><tr><td><div class="head-space"></div></td></tr></thead>
<tbody><tr><td><h1>{{ $title }}</h1></td></tr></tbody>
<tfoot><tr><td><div class="foot-space"></div></td></tr></tfoot>
</table>
```

```css css
.head-space { height: 18mm; }
.foot-space { height: 10mm; }
table.frame { width: 100%; margin: 0; border: 0; border-collapse: collapse; }
table.frame > * > tr { break-inside: auto; background: none; }
table.frame > * > tr > td { border: 0; padding: 0; }
```

## Themes

A theme is reusable CSS; template CSS loads after it, so use template CSS for exceptions. A theme cannot define `@page`.

Seeded presets (if the installation kept them): Professional, Modern, Corporate, Welcoming, Playful, Editorial, Executive, Technical, Software. They style plain HTML elements: headings (some upper- or lower-case them), `strong`, `th`, striped even `tbody` rows, full-width tables, and `img` (`max-width: 100%; height: auto`, most with a border or rounded corners). Read the chosen theme's `css` in `pdf_themes` and override in template CSS what the design does not want and offer the classes `.pdf-note`, `.pdf-status`, `.pdf-total`. Their variables include `--pdf-accent` and `--pdf-font-family`. Choose from the themes that actually exist; do not edit a shared theme unasked.

```css theme
:root { --pdf-accent: #1f3a5f; }
h1 { color: var(--pdf-accent); }
```

## Directus MCP

- MCP must be enabled in the project's settings.
- Default mode: call `schema` with `{"keys":["orders"]}` and `items` with `{"action":"read","collection":"pdf_themes"}`.
- With `?tool_mode=registry`: `search` with `{"query":"…"}` or `{"names":["items"]}` (never both), then `execute` with `{"name":"items","input":{…}}`; `schema` stays direct.
- `schema` gives dropdown values without labels or colors and may not show how a translations field is related. Read those with `fields` and `relations` (`{"action":"read","collection":"…","field":"…"}`), if the connected user may use them.

## Fonts

Fonts are files the server operator installed, one directory per family; nothing is downloaded. Always give a fallback. `--font-<directory>` exists only for installed families. The HTML preview does not show them.

```css css
body { font-family: var(--font-inter, "Inter"), Arial, sans-serif; }
```

## Images and links

Only literal base64 `data:` images (PNG, JPEG, GIF, WEBP, AVIF), plus the logo and `{{image}}` (class `pdf-image`). Any URL with a scheme (`https:`, `mailto:`) or starting with `//` in `href`, `src`, `url()` or `@import` is refused; `#anchor` links are fine. Print addresses as text.

```html body
<img alt="" src="data:image/png;base64,iVBORw0KGgo=">
<a href="#end">Go to end</a>
<p id="end">www.example.com</p>
```

`<script>` and `on*` handlers are silently removed. `svg`, `math`, `iframe`, `object`, `embed`, `base`, `noscript` and meta refresh are refused. Invalid CSS is refused too.
