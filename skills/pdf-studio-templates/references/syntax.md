# Template syntax

Applies to `html`, `header_html`, `footer_html` and `pdf_watermark`. Paths are case-sensitive field names.

## Values

`$` reads the current record; a dot walks into a relation or JSON object, across as many relations as written.

```html body
<h1>Order {{ $number }}</h1>
{{#if $customer}}<p>{{ $customer.name }}</p>{{/if}}
{{#if $customer}}{{#if $customer.address}}<p>{{ $customer.address.city }}</p>{{/if}}{{/if}}
{{#if $meta}}{{#if $meta.shipping}}<p>{{ $meta.shipping.city }}</p>{{/if}}{{/if}}
```

- Values are HTML-escaped; stored HTML prints as text, newlines do not become line breaks (use `white-space: pre-line`).
- `null` prints nothing.
- Failing with `PDF_STUDIO_FIELD_UNAVAILABLE`: a field the record lacks or the user cannot read; a path through a `null` parent (also inside `{{#if}}`); printing a list or object.

## Format helpers

Closed list; any other name is an error. Text positions only, never in attributes or `<style>`.

```html body
{{#if $total}}<p>{{money $total "MXN"}}</p>{{/if}}
<ul>{{#each $lines}}<li>{{number @item.quantity 2}} × {{ @item.product }}</li>{{/each}}</ul>
<p>{{percent $rate}}</p>
<p>{{date $issued_on long}} · {{datetime $created_at short}}</p>
```

- `money`: quoted ISO 4217 code in capitals. `number`: decimals 0–20, required. `percent`: `0.16` prints `16%`, up to two decimals. Numbers or numeric strings; rounding is half away from zero.
- `date`, `datetime`: style `short`, `medium` (default), `long` or `full`.
- Language from `pdf_language`, else `en-US`. A `timestamp` is converted to `pdf_timezone`, else UTC; `date` and `dateTime` never shift.
- `null` or empty prints nothing. Errors: a value of the wrong type, a time-only value, an impossible day, `datetime` on a date-only value.

## Labels and badges

`label` prints the text of a dropdown's choice, `badge` the same inside
`<span class="pdf-badge pdf-badge--<value>">` with the choice's hex color. One field, text
positions only.

```html body
<p>{{label $title}}</p>
<p>{{badge $tags}}</p>
<ul>{{#each $lines}}<li>{{badge @item.product}}</li>{{/each}}</ul>
```

- Multi-value fields print every value. No matching choice, or unreadable field metadata, prints
  the stored value. Empty prints nothing.
- `$t:` choice texts follow `pdf_language`, then `en-US`.
- Restyle with `.pdf-badge` and `.pdf-badge--<value>` (lower case, other characters become `-`).
- Comparisons use the stored value, not the label.

## Conditionals

```html body
{{#if $notes}}<p style="white-space: pre-line">{{ $notes }}</p>{{else}}<p>No notes</p>{{/if}}
{{#if $paid}}<p>Paid</p>{{/if}}
```

Hidden: `null`, `false`, empty or blank string, empty list. Shown: anything else, including `0`. There is no `else if`, negation or grouping of tests.

## Comparisons

```html body
{{#if $paid == false and $total > 0}}<p>Due: {{ $total }}</p>{{/if}}
{{#if $number == 'OS-104' or $notes == null}}<p>{{ $number }}</p>{{/if}}
<ul>{{#each $lines}}{{#if @item.quantity >= 2}}<li>{{ @item.product }}</li>{{/if}}{{/each}}</ul>
{{#if $customer != null and $customer.name != ""}}<p>{{ $customer.name }}</p>{{/if}}
```

- `== != > >= < <=`, joined with `and` / `or` (`and` first). Operands: `$path`, `@item.path`, a quoted string, a number, `true`, `false`, `null`.
- Numbers and numeric strings (decimal fields) compare as exact decimals: `"5" == 5`.
- Other text is case-sensitive; ordering two strings is character by character, so ISO dates work.
- `null` equals only `null`, booleans only booleans; neither is ordered. A list or object compares only with `null`.
- Evaluation stops early; a missing or unreadable field that is read is an error.

## Calculations and totals

```html body
<ul>{{#each $lines}}<li>{{number (@item.quantity * 2) 0}}</li>{{/each}}</ul>
<p>{{money sum($lines, quantity * 12.50) "MXN"}} · {{count $lines}} · {{ (count($lines) + 1) }}</p>
<p>{{avg($lines, quantity)}} {{min($lines, quantity)}} {{max($lines, quantity)}}</p>
{{#if sum($lines, quantity) > 2}}<p>Large order</p>{{/if}}
```

- `+ - * /`, leading minus and parentheses; spaces around operators are required (`$unit-price` is a field name).
- `sum`, `avg`, `min`, `max` take a list (`$list` or `@item.list`) and a calculation where bare names are row fields; `count` takes a list.
- Outside a total, a calculation goes in parentheses: `{{money ($total - $paid) "MXN"}}`.
- `null`, non-numeric operands and division by zero are errors; guard nullable fields with `{{#if}}`. Empty list: `sum` and `count` give `0`, the others print nothing.
- Exact decimals; rounding only when a helper prints (half away from zero).

## Loops

`@item` is the current element and exists only in the loop body. `$field` still reads the root record. `{{else}}` renders when the list is empty.

```html body
<ul>
{{#each $lines}}<li>{{ $number }}: {{ @item.product }} × {{ @item.quantity }}{{#if @item.active}} (active){{/if}}</li>
{{else}}<li>No lines</li>
{{/each}}</ul>
<p>{{#each $tags}}[{{ @item }}]{{/each}}</p>
```

- The path must be a list; looping a `null` value fails, so wrap a nullable JSON list in `{{#if}}`.
- All related items are read (a relation named `_…` stops at the host's limit, 100 by default). Order is as Directus returns it, unless `sort` is given.

## Filtering and sorting

```html body
<ul>{{#each $lines where(active == true) sort(-quantity, product)}}<li>{{ @item.product }}</li>{{else}}<li>Nothing active</li>{{/each}}</ul>
<p>{{sum($lines where(active == true), quantity)}} of {{count $lines}}</p>
```

- Inside `where` and `sort` a bare name is a field of the row. In `where`, `$field` reads the record and `@item` the enclosing loop's row; `true`, `false`, `null`, `and`, `or` are not field names.
- `where` takes comparisons with `and` / `or` and calculations, but no total. Guard a nullable relation first: `where(product and product.active == true)`.
- `sort` takes fields, `-` for descending. Numeric strings compare as numbers, text by `pdf_language`; numbers, then text, then booleans; empty values last either way.
- Each at most once, any order, with `padTo` (counts the rows that pass). Totals accept `where`, not `sort`.

## Many-to-many and one nested loop

A many-to-many item is a junction row; reach the target through the junction's relation field (check its name, often `<collection>_id`).

```html body
<p>{{#each $labels}}{{#if @item.labels_id}}[{{ @item.labels_id.name }}]{{/if}}{{/each}}</p>
```

One loop may sit inside another. In the inner loop `@item` is the inner element only; there is no syntax for the outer one, so print outer values before or after it. Each loop takes its own `{{else}}`, `padTo` and `{{blank}}`. Rows of an inner loop are limited to 100000 per field.

```html body
{{#each $lines}}<p>{{ @item.product }}{{#each @item.taxes}} {{ @item.rate }}%{{else}} exempt{{/each}}</p>
{{/each}}
```

## Padded tables

`padTo=N` (0–1000) requires `{{blank}}` inside the loop and renders that branch until there are N rows. It never truncates.

```html body
<table>
<thead><tr><th>Product</th><th>Quantity</th></tr></thead>
<tbody>
{{#each $lines padTo=4}}<tr><td>{{ @item.product }}</td><td>{{ @item.quantity }}</td></tr>
{{blank}}<tr><td>—</td><td></td></tr>
{{/each}}</tbody>
</table>
```

`@item` is not available in `{{blank}}`.

## Images

```html body
<div>{{image $photo width=200 alt="Photo"}}</div>
```

A record's file field (also `@item.photo`, `$a.photo`) or a quoted file id. `width` and `height` are CSS pixels, 1 to 2000, optional; both fit the image inside that box. Empty prints nothing. PNG, JPEG, GIF, WEBP or AVIF; no SVG. The reader needs read access to the file. Not allowed in attributes or `<style>`. Limits: 4 MiB per image after resizing, 16 MiB per document, 64 MiB per request.

## Logo

```html header
<div>{{logo}} <strong>{{ $title }}</strong></div>
```

Renders `<img class="pdf-logo" alt="">` from the template's `logo` file, or nothing without one. Not allowed in attributes or `<style>`. `{{ $logo }}` is a record field.

## Watermark

Plain text, not HTML. Values, conditionals and loops work; `{{logo}}` prints nothing.

```text watermark
COPY {{ $number }}
```

## Values inside `<style>`

Allowed in a `<style>` element of body, header or footer. Guard empty values so no declaration is left blank.

```html body
{{#if $color}}<style>h1 { color: {{ $color }}; }</style>{{/if}}
<h1>{{ $title }}</h1>
```

A block must open and close on the same side of `<style>`.

## Literal braces

Every `{{` starts a marker, also in comments; there is no escape. Write character references:

```html body
<p>&#123;&#123; not a marker }}</p>
```

## Field types

| Field type | How to use |
| --- | --- |
| string, text, integer | Print directly |
| boolean | Prints `true`/`false`; prefer `{{#if}}` with your own words |
| decimal, float | Raw with `{{ }}`; format with `money`, `number` or `percent` |
| date, dateTime, timestamp | Raw stored/API value with `{{ }}`; format with `date` or `datetime` |
| dropdown, radio, checkboxes | `{{ }}` prints the stored value; `{{label}}` or `{{badge}}` print the choice text |
| JSON object / array, CSV | Dotted path / `{{#each}}` |
| many-to-one | `{{#if $rel}}{{ $rel.field }}{{/if}}` |
| one-to-many | `{{#each $rel}}{{ @item.field }}{{/each}}` |
| many-to-many | `{{#each $rel}}{{ @item.target_id.field }}{{/each}}` |
| many-to-any | Junction rows: only their own columns; target fields are not supported |
| second level and deeper | `$a.b.c`; guard each nullable parent |
| file or image | `{{image $photo width=200}}` for an image; metadata such as `{{ $doc.filename_download }}` behind `{{#if}}` |

## Rejected

```html body rejected=PDF_STUDIO_TEMPLATE_INVALID
<a title="{{ $number }}">marker in an attribute</a>
```

```html body rejected=PDF_STUDIO_TEMPLATE_INVALID
{{#each $lines}}{{#each @item.taxes}}{{#each @item.rules}}third level{{/each}}{{/each}}{{/each}}
```

```html body rejected=PDF_STUDIO_TEMPLATE_INVALID
{{#each $lines padTo=3}}<p>padTo without blank</p>{{/each}}
```

```html body rejected=PDF_STUDIO_TEMPLATE_INVALID
{{ @item.product }}
```

```html body rejected=PDF_STUDIO_FIELD_UNAVAILABLE
<p>{{ $customer }}</p>
```

Also rejected: unclosed or mismatched blocks, a second `{{else}}`, unknown markers such as `{{ number }}` or `{{#unless}}`.

## Translations

For a field whose interface is Directus Translations (verify it in the schema), a member reads
only the row of the active language: `{{ $translations.name }}`,
`{{ @item.product.translations.name }}`, also in helpers, conditions and totals.

- Active language: the `?lang=` query parameter, else `pdf_language`, else `en-US`.
- Match: exact code, then same base language, then `pdf_language`. No match is
  `PDF_STUDIO_FIELD_UNAVAILABLE`.
- `{{#each $translations}}`, `count($translations)` and `$translations.0.name` see every row.
- In Studio, the preview dialog and the collection sidebar offer a language selector (default "Template language") when the assigned template prints translated fields.
- Fixed text of the template is not translated.
