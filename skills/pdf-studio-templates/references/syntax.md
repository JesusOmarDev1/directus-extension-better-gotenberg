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

- `money`: the currency is a quoted ISO 4217 code in capitals, or a field holding one. `number`: decimals 0–20, required. `percent`: `0.16` prints `16%`, up to two decimals. Numbers or numeric strings; rounding is half away from zero.
- `date`, `datetime`: style `short`, `medium` (default), `long` or `full`.
- Language: `?lang=` when it is a language tag, else `pdf_language`, else `en-US` (also used when the tag is unknown). A `timestamp` is converted to `pdf_timezone`, else UTC; `date` and `dateTime` never shift.
- `null` or empty prints nothing. Errors: a value of the wrong type, a time-only value, an impossible day, `datetime` on a date-only value.
- Per-record currency: `$field`, `@item.field` or a to-one path (`$currency.code`). The stored value must be three capitals; `null`, empty, lower case, spaces or an unknown code fail the document, even when the amount is empty, and no other currency is used instead. Guard an optional one with `{{#if}}`.

```html body
{{#if $currency}}<p>{{money $total $currency}}</p>{{else}}{{#if $total}}<p>{{number $total 2}}</p>{{/if}}{{/if}}
```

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
- A choice text written as `$t:key` is looked up for `?lang=`, then `pdf_language`, then `en-US`. A plain choice text prints in the one language it was written in. For another language, ask an administrator to use `$t:` keys, or write your own words from the stored value:

```html body
{{#if $status == 'paid'}}<p>Paid</p>{{else}}{{#if $status}}<p>{{badge $status}}</p>{{/if}}{{/if}}
```

- Restyle with `.pdf-badge` and `.pdf-badge--<value>` (lower case, other characters become `-`).
- Comparisons use the stored value, not the label.

## Conditionals

```html body
{{#if $notes}}<p style="white-space: pre-line">{{ $notes }}</p>{{else}}<p>No notes</p>{{/if}}
{{#if $paid}}<p>Paid</p>{{/if}}
```

Hidden: `null`, `false`, empty or blank string, empty list. Shown: anything else, including `0`. There is no `else if` (nest an `{{#if}}` in `{{else}}`), negation or grouping of tests.

There is no default value for `null`; write both branches:

```html body
<p>{{#if $total != null}}{{number $total 2}}{{else}}—{{/if}}</p>
{{#if $paid}}<p>Paid</p>{{else}}{{#if $total > 0}}<p>Due</p>{{else}}<p>Nothing due</p>{{/if}}{{/if}}
```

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
- A total reads one list: inside a loop `{{sum(@item.taxes, amount)}}` works, but a row calculation cannot go through a list (`sum($lines, taxes.amount)`, `count $lines.taxes`). A total cannot contain another total, so there is no grand total over computed rows: ask for a stored total field and sum that.
- Outside a total, a calculation goes in parentheses: `{{money ($total - $paid) "MXN"}}`.
- `null`, non-numeric operands and division by zero are errors; guard nullable fields with `{{#if}}`. Empty list: `sum` and `count` give `0`, the others print nothing.
- Exact decimals; a helper rounds what it prints (half away from zero). `round(calculation, 0–20)` rounds inside a calculation, the same way. Line amounts rounded only when printed can differ by a cent from the sum; if the lines must add up, round each one: `sum($lines, round(quantity * unit_price, 2))`.

```html body
<ul>{{#each $lines}}<li>{{number round(@item.quantity * 12.505, 2) 2}}</li>{{/each}}</ul>
<p>{{money sum($lines, round(quantity * 12.505, 2)) "MXN"}}</p>
```
- There is no time-only format: `{{ }}` prints a time field as stored, and `datetime` always includes the date.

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
- `sort` takes row fields separated by commas, `-` for descending, dotted through a many-to-one (`course.code`); no `$`, `@item` or calculation. Numeric strings compare as numbers, text by the document language (`?lang=`, else `pdf_language`); numbers, then text, then booleans; empty values last either way.
- Each at most once, any order, with `padTo` (counts the rows that pass). Totals accept `where`, not `sort`.
- Dotted names also work in totals and `where` (`sum($lines, product.price)`). A `null` relation on the way is an error, in `sort` too: filter those rows out with `where` (they are then not printed) or sort by the row's own field.

```html body
<ul>{{#each $lines where(course) sort(term, -course.code)}}<li>{{ @item.term }} {{ @item.course.code }}</li>{{/each}}</ul>
```

```html body rejected=PDF_STUDIO_FIELD_UNAVAILABLE
<ul>{{#each $lines sort(course.code)}}<li>{{ @item.term }}</li>{{/each}}</ul>
```

## Grouping

A list cannot be grouped by a field value. Either sort by that field and print it in a column, or, when the values are known in advance, write one loop per value (rows with any other value do not print):

```html body
{{#if count($lines where(term == 'Fall')) > 0}}<h2>Fall</h2>
<ul>{{#each $lines where(term == 'Fall')}}<li>{{ @item.product }}</li>{{/each}}</ul>{{/if}}
{{#if count($lines where(term == 'Spring')) > 0}}<h2>Spring</h2>
<ul>{{#each $lines where(term == 'Spring')}}<li>{{ @item.product }}</li>{{/each}}</ul>{{/if}}
```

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

## Limits

Fixed, per template field: a dotted path has at most 20 names (`PDF_STUDIO_TEMPLATE_INVALID`); a render prints at most 10,000,000 characters (`{{logo}}` copies and padded rows count, `{{image}}` data does not) and its totals and `where` filters read at most 5,000,000 rows (both `PDF_STUDIO_FIELD_UNAVAILABLE`). A literal `<` directly before a marker or block prints as `&lt;`.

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

A record's file field (also `@item.photo`, `$a.photo`) or a quoted file id. `width` and `height` are CSS pixels, 1 to 2000, optional; both fit the image inside that box. They become an inline `style`, so template CSS needs `!important` to change the size; without them the image is at most as wide as its container and CSS sizes it freely (class `pdf-image`). Empty prints nothing. PNG, JPEG, GIF, WEBP or AVIF; no SVG. The reader needs read access to the file. Not allowed in attributes or `<style>`. Limits: 4 MiB per image after resizing, 16 MiB per document, 64 MiB per request.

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

Calculations and totals are refused inside `<style>`. A record value that is not valid CSS where it stands (a lone `:` as a color) fails the whole document.

```html body rejected=PDF_STUDIO_TEMPLATE_INVALID
<style>p { order: {{count $lines}}; }</style>
```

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

### Fixed labels per language

Test the language code of the active row, with the default language in `{{else}}`:

```html body
<h2>{{#if $translations.languages_code == 'es-MX'}}Agenda{{else}}Schedule{{/if}}</h2>
```

- It needs a Translations field with at least one matching row; with none, rendering fails as above. A collection without one has no way to read the language.
- Verify the junction's language field name (often `languages_code`) and the exact codes: the comparison is case-sensitive.
- The row can be a fallback (`?lang=es` reads `es-MX`; an untranslated language reads the `pdf_language` row). Labels then match the translated content, while dates and numbers still follow `?lang=`.
