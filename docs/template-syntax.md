# Template syntax

A template is the HTML body of one document. PDF Studio owns everything around it: the
`<!DOCTYPE>`, the `<head>` with `<meta charset="utf-8">`, the stylesheet links (`global.css`,
`theme.css`, `template.css`, then `fonts.css` when fonts are delivered) and the `<body>` wrapper.

So a template contains body markup, not a page. A template that ships a full HTML document is
not rejected, but its `<html>`, `<head>` and `<body>` wrappers are dropped and the remaining
content is flattened into the body, which produces broken output. Do not paste a whole page in;
paste what belongs in the body.

Every form on this page is rendered as-is by the test suite, and the complete example below is
the fixture the tests use.

## A complete template

```html
<h1>Order {{ $number }}</h1>
<p>{{ $customer.name }}</p>
{{#if $notes}}<p class="notes">{{ $notes }}</p>{{else}}<p class="notes">Sin notas</p>{{/if}}
<table>
<thead><tr><th>Product</th><th>Quantity</th></tr></thead>
<tbody>
{{#each $lines padTo=4}}<tr><td>{{ @item.product }}</td><td>{{ @item.quantity }}</td></tr>
{{blank}}<tr><td>—</td><td></td></tr>
{{/each}}</tbody>
</table>
```

With the record `{ number: 'OS-104', customer: { name: 'Alicia' }, notes: '', lines: [...] }` and
two related lines, this renders two real rows and two blank rows, and the notes paragraph comes
from the `{{else}}` branch.

## Header and footer

A template carries two optional blocks beside the body: `header_html` and `footer_html`. Both
use exactly the syntax on this page, are rendered with the same record as the body, and are
placed before and after it in every document. An empty field means "no header" or "no footer".

```html
<header>
  <strong>{{ $company }}</strong> · {{ $number }}
</header>
```

- They are fixed to the top and bottom edge of every page and stay below the content, so a
  long body never covers them. The body margins still come from the `@page` rule in the
  template CSS.
- `@item` needs a loop, so a header or footer that uses it outside one is rejected, exactly as
  in the body.
- Page numbers do not go in these fields; see below.

### Page numbers

Write them in the **template CSS**, in a margin box of the `@page` rule:

```css
@page {
  margin: 20mm;
  @bottom-center { content: "Page " counter(page) " of " counter(pages); }
}
```

- The number is printed inside the page margin, so the margin must leave room for it.
- Write `size` and `margin` before the margin boxes; the HTML preview reads its page size only
  up to the first `}`.
- The template CSS takes no markers, so a margin box cannot print a record value.
- The HTML preview does not show margin boxes; check the PDF.
- In a merged PDF of several records, each record is numbered on its own: a two-page record
  followed by a three-page one prints 1 of 2, 2 of 2, 1 of 3, 2 of 3, 3 of 3.

## Watermark

`pdf_templates.pdf_watermark` is one line of text stamped over every page of the PDF. It takes the
value markers, conditionals and loops of this page, with the same record and permissions as the
body:

```html
COPY {{ $number }}
```

The result is plain text, not HTML: a value prints exactly as stored, with no escaping and no
second reading of markers inside it, and `{{logo}}` prints nothing. The engine draws the text
literally. Surrounding blank space is removed; a blank result means no watermark. The HTML
preview does not show it.

## Markers

### Field values

| Form | Meaning |
| --- | --- |
| `{{ $number }}` | A field of the selected record. |
| `{{ $customer.name }}` | A dotted path into a nested object. |

- Values print as text. `<`, `&` and `"` are escaped, so field content can never become
  executable HTML.
- Inside a `<style>` element, values are escaped for CSS instead (see below).
- A field that exists and is `null` prints nothing.
- A field that the record does not carry is an error. So is a path through a parent that is
  `null`, missing or not an object: with `customer: null`, `{{ $customer.name }}` fails, and so
  does `{{#if $customer.name}}`. Test the parent first:
  `{{#if $customer}}{{ $customer.name }}{{/if}}`.
- Numbers and booleans print as text (`3`, `true`).
- An object or a list does not print; it is a template error.
- A dotted path follows nested objects, such as a JSON field or a relation, to any depth.
- A dotted path also follows relations, to the depth the template writes. PDF Studio reads the
  record with `fields: ['*', '*.*']` (one related hop) plus each longer path the body, header,
  footer and watermark name, with the requesting user's permissions. Only relations are asked
  for: inside a JSON field the path is read from the value itself. A many-to-any target is not
  followed.

Example:

```html
<p>{{ $customer.name }}</p>
```

A second relation, or more:

```html
<p>{{ $order.customer.address.city }}</p>
```

- A field the collection does not have fails at its marker with `PDF_STUDIO_FIELD_UNAVAILABLE`.
  A field hidden from the user on a deeper path gives the same code only if the template
  evaluates it. No deeper field is read in that case, so evaluating any path past the first
  relation hop fails too, and a relation such as `{{ $customer.address }}` prints its key.
  When a whole related collection is not readable, the relation arrives as its bare key and the
  path fails at its marker.
- A relation that is also read deeper is an object: with `{{ $customer.address.city }}` in the
  template, `{{ $customer.address }}` can be tested with `{{#if}}` but no longer prints.

### Translations

A field of a Directus translations relation reads one row: the one of the active language.

```html
<h2>{{ $translations.name }}</h2>
<p>{{ @item.product.translations.name }}</p>
```

The second form is for a loop body; through a relation outside a loop, write
`{{ $product.translations.name }}`.

- It applies to any field whose interface is Directus **Translations**, whatever its name, and
  works in helpers (`{{money $translations.price "MXN"}}`), conditions, calculations, totals,
  `where`, `sort`, `{{label}}`, `{{badge}}` and `{{image}}`.
- The active language is the `lang` query parameter of the request, else the template's
  `pdf_language`, else `en-US`.
- The row is the one with exactly that code, then one with the same base language (`es` for
  `es-MX` and the reverse; the bare `es` wins, else the first code in alphabetical order), then
  the same two tests with the template's `pdf_language`. Case and `_` / `-` do not matter.
- When no row matches, or the record has none, evaluating the field fails with
  `PDF_STUDIO_FIELD_UNAVAILABLE`, naming the field and the language. Another language is never
  printed instead. A `null` field of the matching row prints nothing, even if another row has a
  value.
- Every other form sees all rows, as before: `{{#each $translations}}`,
  `{{#if $translations}}`, `{{count $translations}}`, `{{ $translations.0.name }}` and
  `{{ $translations.length }}`. So a translated field named `length`, or named as a number, is
  only reachable inside a loop.
- Fixed text in the template is not translated.

### Format helpers

Five helpers print a value formatted. The list is closed: any other helper name is a syntax error.

```html
<p>{{money $total "MXN"}}</p>
<p>{{number $qty 2}}</p>
<p>{{percent $rate}}</p>
<p>{{date $due}} · {{date $due short}} · {{date $due medium}} · {{date $due long}} · {{date $due full}}</p>
<p>{{datetime $date_created}} · {{datetime $date_created long}}</p>
```

With `{ total: '1250.50', qty: 3, rate: '0.16', due: '2026-03-04', date_created: '2026-03-05T00:00:00.000Z' }`,
the language `en-US` and the time zone `America/Mexico_City`:

```text
MX$1,250.50
3.00
16%
Mar 4, 2026 · 3/4/26 · Mar 4, 2026 · March 4, 2026 · Wednesday, March 4, 2026
Mar 4, 2026, 6:00 PM · March 4, 2026 at 6:00 PM
```

- The first argument is a field (`$path`, or `@item.path` inside a loop) or, except for `date`
  and `datetime`, a [calculation or a total](#calculations).
- Helpers work where a value prints as text: body, header, footer and watermark. They are refused
  inside HTML attributes and inside `<style>`. The output is escaped like any value.
- The language is the request's `?lang=` when it is a language tag, else the template's
  `pdf_language`; `en-US` when that is empty or unknown.
- `null` and an empty string print nothing. A missing field is an error, and so is a value the
  helper cannot read (`PDF_STUDIO_FIELD_UNAVAILABLE`).
- `money`, `number` and `percent` read numbers and numeric strings such as Directus decimals
  (digits, an optional leading `-` and decimal part; no exponent, separators or spaces). Strings
  keep every digit. Rounding is half away from zero.
- `money` needs a currency: a quoted ISO 4217 code in capitals that the server knows (`"MXN"`,
  `"USD"`), or a [field that holds one](#currency-per-record). The currency decides the decimals.
- `number` needs its number of decimals, from 0 to 20, and prints exactly that many.
- `percent` reads a fraction: `0.16` prints `16%`. It shows up to two decimals.
- Date styles are `short`, `medium` (default), `long` and `full`. `datetime` uses the style for the
  date and always prints hours and minutes.
- `date` and `dateTime` values have no time zone and never shift. A `timestamp` (with `Z` or an
  offset) is converted to `pdf_templates.pdf_timezone`, an IANA name such as
  `America/Mexico_City`, or UTC when empty; `date` then prints the day in that zone.
- `datetime` on a date-only value is an error, and so are a time-only value and a day that does
  not exist, such as `2026-02-31`.
- A plain marker such as `{{ $due }}` still prints the value as stored.

### Currency per record

The second argument of `money` may be a field with the record's own currency code:

```html
<p>{{money $total $currency}} · {{money $total $customer.currency}}</p>
<ul>{{#each $lines}}<li>{{money (@item.quantity * @item.unit_price) @item.currency}}</li>{{/each}}</ul>
<p>{{money sum($lines, round(quantity * unit_price, 2)) $currency}}</p>
```

With `total: '1250.50'`, `currency: 'MXN'`, `customer: { currency: 'USD' }`, one line of
`{ quantity: 2, unit_price: '10', currency: 'JPY' }` and `en-US`:

```text
<p>MX$1,250.50 · $1,250.50</p>
<ul><li>¥20</li></ul>
<p>MX$20.00</p>
```

- The field is `$path` or `@item.path` inside a loop, through to-one relations. A relation to a
  currencies collection is not a code: name its code field (`$currency.code`).
- The value must be exactly what a quoted code would be: three capitals the server knows.
  `mxn` or `MXN ` are refused rather than adjusted; fix the stored value.
- `null`, empty or any other value fails with `PDF_STUDIO_FIELD_UNAVAILABLE`, also when the
  amount is empty. No other currency is ever used instead. A missing or unreadable field is an
  error as everywhere.

### Labels and badges

For a field with choices (a dropdown, radio buttons, checkboxes), these print the text of the
choice instead of the stored value:

```html
<p>{{label $status}}</p>
<p>{{badge $status}}</p>
<p>{{label $channels}}</p>
<ul>{{#each $lines}}<li>{{badge @item.status}}</li>{{/each}}</ul>
```

With `status: 'paid'` (choice "Pagado", color `#2e7d32`), `channels: ['web', 'store']` (choices
"Web" and "Tienda") and one line whose `status` is `'En proceso'` with no matching choice:

```html
<p>Pagado</p>
<p><span class="pdf-badge pdf-badge--paid" style="--pdf-badge-bg:#2e7d32;--pdf-badge-fg:#ffffff">Pagado</span></p>
<p>Web, Tienda</p>
<ul><li><span class="pdf-badge pdf-badge--en-proceso">En proceso</span></li></ul>
```

- The argument is one field: `$path`, or `@item.path` inside a loop, through relations and
  junctions. They work where a value prints as text, never in attributes or `<style>`. In
  `pdf_watermark` both print the text alone.
- Texts and colors come from the field's configuration: the choices of its interface
  (`select-dropdown`, `select-radio`, `select-multiple-*`) and of its `labels` display.
- A value matches a choice by its text, so `1` matches `"1"` and `true` matches `"true"`.
  `1.50` does not match `1.5`.
- A value with no matching choice prints as stored. So do fields without choices (such as
  `tags`) and values inside a JSON field.
- A list (checkboxes, tags, CSV or JSON arrays) prints every value: `label` joins them with
  `, `, `badge` prints one badge each. `null`, an empty string and an empty list print
  nothing.
- A missing field is an error, and so is an object or a relation
  (`PDF_STUDIO_FIELD_UNAVAILABLE`): name the field of the related record.
- `{{#if}}` still compares the stored value: `$status == "paid"`, not `"Pagado"`.
- A text written as `$t:key` is looked up in the translation strings for `?lang=`,
  then `pdf_language`, then `en-US`; with neither, the stored value prints.
- The field configuration and the translation strings are read with the requesting user's
  permissions. What cannot be read prints the stored value, without color, and is logged.

**Classes.** A badge has `pdf-badge` and `pdf-badge--<value>`: the stored value in lower case,
keeping letters and digits of any alphabet, `_` and `-`, with every other run turned into one
`-` and none at the ends. `En proceso` gives `pdf-badge--en-proceso` and `50%` gives
`pdf-badge--50`. Values that reduce to the same name share the class; a value with nothing
left (`%`) has only `pdf-badge`.

**Colors.** A `labels` display background (with its foreground) wins over the interface choice
color. Only hex colors are used; anything else, including theme variables such as
`var(--theme--primary)`, stays neutral gray. Without a foreground the text is black or white,
whichever reads better. Theme or template CSS restyles any badge, over the field's colors too:

```css
.pdf-badge { border-radius: 2px; }
.pdf-badge--paid { background: #dcfce7; color: #14532d; }
```

### Calculations

A calculation goes in parentheses, as the value a helper prints, on its own, or as an operand of
a condition. Totals run over a list.

```html
{{money (@item.qty * @item.price) "MXN"}}
{{number ($a + $b) 2}}
{{ ($a - $b) }}
{{#if ($a + $b) > 100}}large{{/if}}
{{money sum($lines, qty * price) "MXN"}}
{{count $lines}}
{{avg($lines, qty)}} {{min($lines, price)}} {{max($lines, price)}}
{{round($a / 3, 2)}}
```

The first line needs a loop. With `{ a: '80', b: '40.5', lines: [{ qty: 2, price: '10.50' }, { qty: 3, price: '0.10' }] }`
and `en-US`, the lines print `MX$21.00` and `MX$0.30` (one per row), `120.50`, `39.5`, `large`,
`MX$21.30`, `2`, `2.5 0.1 10.5` and `26.67`.

**Operators.** `+`, `-`, `*`, `/`, a leading minus (`-$a`) and parentheses. `*` and `/` bind
tighter than `+` and `-`; operators of the same level apply left to right.

**Spaces are required** around `+ - * /`, because these characters can be part of a field name:
`$unit-price` is one field, `$price - $discount` subtracts. `$a-$b` or `$a*2` are syntax errors,
and `$a-1` names a field called `a-1`.

**Operands** are `$path`, `@item.path` inside a loop, and numbers such as `12.50`. Strings,
`true`, `false` and `null` cannot be calculated.

**Totals.** `sum`, `avg`, `min` and `max` take a list and a calculation for each row;
`count` takes a list, and may also be written `{{count $lines}}`. The list may carry a
[filter](#filtering-and-sorting).

- The list is `$path`, or `@item.path` inside a loop (`{{sum(@item.lines, qty)}}`).
- Inside the total, a bare name (`qty`, `product.price`) is a field of the row, also when it is
  called `sum` or `count`. `$path` still reads the record and `@item` the enclosing loop.
- A total reads one list. Inside a loop, `@item.list` totals that row's list, but a calculation
  cannot go through a list: `sum($lines, taxes.amount)` and `count $lines.taxes` are not supported.
- There is no grand total over computed rows. Store the row's total in a field and sum that.
- A total cannot hold another total. A total can be calculated with:
  `(sum($lines, qty) * 2)`. As a helper value or a condition operand it needs no parentheses.
- All rows of the list are read, as for a loop. Rows that the user's permissions filter out are
  not in the list, so they are not totalled or counted. A hidden list is an error.
- Over an empty list `sum` and `count` are `0`; `avg`, `min` and `max` print nothing and equal
  `null` in a condition. Using one of those empty results in a further calculation is an error.

**Numbers and rounding.**

- Operands are numbers or numeric strings (digits, an optional leading `-` and decimal part).
- `+`, `-` and `*` are exact. A division keeps 40 decimal places, and a result that involved a
  division (`avg` included) is rounded to 20, so `(0.005 / 7 * 7)` is `0.005`.
- Otherwise nothing is rounded until it is printed: `money` and `number` round half away from
  zero. Each printed row is rounded on its own, so printed rows may not add up to the printed
  total; [`round`](#rounding) makes them add up.
- Without a helper the exact result prints as a plain number (`21.3`, not `21.30`).
- A calculation as a condition operand compares as a number.

### Rounding

`round(calculation, decimals)` rounds half away from zero, on exact decimals. Round each line
inside the total when the printed lines must add up to it:

```html
<ul>{{#each $lines}}<li>{{money round(@item.qty * @item.price, 2) "USD"}}</li>{{/each}}</ul>
<p>Lines rounded first: {{money sum($lines, round(qty * price, 2)) "USD"}}</p>
<p>Sum rounded once: {{money sum($lines, qty * price) "USD"}}</p>
```

With three lines of `{ qty: 1, price: '0.335' }`:

```text
<ul><li>$0.34</li><li>$0.34</li><li>$0.34</li></ul>
<p>Lines rounded first: $1.02</p>
<p>Sum rounded once: $1.01</p>
```

- It works wherever a calculation does: on its own, in helpers and parentheses, in totals and
  their rows, in `#if` and `where`, and inside another `round`.
- `decimals` is a whole number from 0 to 20, written in the template.
- Without a helper the result prints as a plain number (`2.5`, not `2.50`).
- `round` alone is still a field name: `$round`, `@item.round`, or `round` inside a total.

**Errors.** `null`, an empty or non-numeric operand, and division by zero fail the document with
`PDF_STUDIO_FIELD_UNAVAILABLE`; inside a total the message names the row by its position. So does
a total over something that is not a list, and an operand or result over 1000 digits.

**Limits.** Parentheses, `round` included, nest 20 levels at most and one calculation holds at
most 100 operations.
Calculations and totals are refused inside `<style>` and HTML attributes.

### Values inside `<style>`

```html
<style>h1 { color: {{ $color }}; } h1::after { content: "{{ $note }}"; }</style>
```

- Outside a string or comment, a value prints as written (`12px/1.5 Georgia`,
  `"Helvetica Neue", Arial`) unless it has ``{ } ; < > \ ` @``, a newline, `/*`, `*/`, an
  unpaired quote or unbalanced parentheses or brackets.
- Inside a string or comment, only a color, a number with an optional unit, a plain word, or a
  list of these (`1px solid #000`) prints as written.
- Any other value is written with CSS escapes, so it cannot add a declaration or a rule. Inside
  a quoted string it reads as the original text (`O'Brien & <x>`); outside one it is a single
  inert name.
- A remote URL from a record is still refused.
- The stylesheet is parsed after values are printed: a value that is not valid CSS where it
  stands (a lone `:` as a color) fails the whole document with `PDF_STUDIO_TEMPLATE_INVALID`.
- Calculations and totals are refused inside `<style>`.
- Markers are not allowed in `style` attributes.

### HTML comments

```html
<!-- don't edit: {{ $number }} -->
```

A comment is preserved, and its quotes and tags are ignored. Markers inside it are still read:
they are validated and rendered like anywhere else, with `>` escaped, so a value cannot close
the comment.

### Images

A file field of the record, or one fixed file of Directus Files, can be printed as an image:

```html
{{image $photo width=200}}
{{#each $lines}}<td>{{image @item.photo width=60 height=60 alt="Product"}}</td>{{/each}}
{{image $product.photo}}
{{image "b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f" width=120}}
```

- The first argument is a field (`$photo`, `@item.photo`, through relations) or a quoted file id.
  An empty field prints nothing; a value that is not a file is a value error, and so is a
  missing or unreadable field.
- `width` and `height` are CSS pixels, whole numbers from 1 to 2000, both optional. One of them
  sets that side and keeps the proportions. Both make a box of that size that the image fits
  inside without distortion. With neither, the image shows at its own size, at most the width of
  its container. `alt="…"` is quoted text; without it the image is decorative.
- The marker prints one `<img class="pdf-image">` with a `data:` source. It works in text
  positions of the body, header and footer, never inside an HTML attribute or `<style>`, and
  prints nothing in `pdf_watermark`.
- The file is read with the requesting user's permissions and resized by Directus to fit inside
  twice the box (1600 × 1600 pixels with neither side), never enlarged. The format is kept, so
  PNG and WEBP keep transparency. A phone photo is turned upright from its EXIF data. GIF is
  embedded as stored and prints its first frame, as does an animation in another format; so is
  a file for which Directus stores no dimensions.
- PNG, JPEG, GIF, WEBP and AVIF, checked against the file's signature. SVG and everything else
  is refused.
- Limits, counting every printed copy of the resized bytes: 4 MiB per image, 16 MiB per
  document, 64 MiB per request. Directus by default refuses to resize a source over 6000
  pixels on a side (`ASSETS_TRANSFORM_IMAGE_MAX_DIMENSION`).
- Only a marker that is actually printed reads its file: one in an untaken branch or a filtered
  row is neither read nor an error. Each file and size is read once per request.
- A failure is `PDF_STUDIO_ASSET_INVALID` and names the record, the column, line and column of
  the marker. A file that does not exist and one you may not read get the same message.

### Template logo

A template can carry one optional logo selected in Directus Files on `pdf_templates.logo`.
Write `{{logo}}` in the body, header or footer where the logo should appear:

```html
<header>
  {{logo}}
  <strong>{{ $company }}</strong>
</header>
```

- `{{logo}}` is allowed in text positions of the body, header and footer, never inside an HTML
  attribute. `{{ $logo }}` is still a record field, not the template logo.
- A template with no logo renders the marker empty; a template without the marker keeps its
  layout unchanged. A configured logo is still validated once per request even when the
  marker is absent.
- When a logo is configured, the marker renders the fixed decorative
  `<img class="pdf-logo" src="data:image/…;base64,…" alt="">` element. Only PNG or JPEG
  files up to 512 KiB whose declared MIME matches the image signature are accepted, read with
  the requesting user's permissions. No filename, public asset URL or other operator data
  enters the markup.
- A missing, unreadable or invalid logo fails with the localized
  `PDF_STUDIO_INVALID_CONFIGURATION` (500) diagnostic. The HTML preview, single PDF, merged PDF
  and ZIP all use the same validated logo read.

### Conditionals

```html
{{#if $value}}shown{{else}}hidden{{/if}}
```

- The first branch renders when the value is present and not empty. Hidden: `null`, `false`,
  the empty string, whitespace-only strings, and empty lists. Shown: `0`, `true`, non-empty
  strings, non-empty lists, objects.
- `{{else}}` is optional:

  ```html
  {{#if $value}}shown{{/if}}
  ```

- The condition accepts a dotted path, or comparisons.

### Comparisons

```html
{{#if $status == "paid"}}Paid{{/if}}
{{#if $status == "paid" and $total > 0}}Paid {{ $total }}{{else}}Pending{{/if}}
{{#each $lines}}{{#if @item.quantity >= 10 or @item.product == 'Gift'}}{{ @item.product }};{{/if}}{{/each}}
{{#if $customer != null and $customer.name != ""}}{{ $customer.name }}{{/if}}
```

- Operators: `==`, `!=`, `>`, `>=`, `<`, `<=`. Join tests with `and` and `or`; `and` binds tighter.
- Operands: `$path`, `@item.path` inside a loop, a string in double or single quotes, a number
  (`-12.50`), `true`, `false` or `null`. A string stays on one line and has no escapes: to hold one
  kind of quote, wrap it in the other. It may contain `and`, `>` or `}}`.
- A path on its own, also next to `and` / `or`, follows the presence rule above.
- **Numbers**: when both sides are numbers or numeric strings (digits, an optional leading `-` and
  decimal part), they compare as exact decimals, so `"5" == 5` and `"1250.50" == 1250.5` hold.
  This applies to two strings too: `"007" == "7"` holds.
- **Text**: otherwise `==` and `!=` compare exactly, case and spaces included. `>`, `<` and the
  like order two strings character by character, which orders ISO dates written the same way
  (`$date >= "2026-01-01"`); time zones are not converted.
- **`null`** equals only `null` (an empty string is not `null`). **Booleans** equal only booleans
  (`"true" == true` does not hold). Ordering `null`, a boolean, or a number against other text is
  false.
- A list or an object can only be compared with `null`; anything else is a template error.
- Tests are read left to right and stop as soon as the result is known. A missing or unreadable
  field that is read is an error, never false; `null == null` needs the field to exist.
- Every path in a condition is requested with the record, also one that is never reached.
- Parentheses hold a [calculation](#calculations) or surround nothing: tests cannot be grouped,
  and there is no negation. An operand may also be a calculation or a total.
- `&gt;`, `&lt;`, `&quot;`, `&#39;` and `&amp;`, as an HTML editor may store them, are read as the
  characters they stand for, also inside a string. `&nbsp;` is read as a space, except inside a
  string, where it stays as written.

### Loops

```html
{{#each $lines}}[{{ @item.product }}]{{/each}}
```

- The body repeats once per related item. All related items are read: the host's default row
  limit for related lists is lifted for the lists a template loops over. A relation whose name,
  or a parent's name, starts with `_` keeps the host's limit (100 by default).
- `{{ @item.product }}` reads the current item. It exists only in the loop body: outside a loop,
  and inside the `{{else}}` or `{{blank}}` branches, it is rejected.
- The root record stays reachable with `$field` inside the loop:

  ```html
  {{#each $lines}}{{ $number }}:{{ @item.product }};{{/each}}
  ```

- An `{{else}}` branch renders once when the list is empty:

  ```html
  {{#each $lines}}[{{ @item.n }}]{{else}}empty{{/each}}
  ```

- An `#if` may sit inside a loop and still sees both `@item` and the root record:

  ```html
  {{#each $lines}}{{#if @item.active}}{{ $number }}/{{ @item.product }}{{/if}}{{/each}}
  ```

- A many-to-many field is a list of junction rows; the target's fields are one step further,
  through the junction's relation field (here `tags_id`):

  ```html
  {{#each $tags}}{{ @item.tags_id.name }}{{/each}}
  ```

- One loop may sit inside another; a third level is rejected. Inside the inner loop `@item` is
  the innermost item, and there is no way to name the outer one; `$field` still reads the root
  record.

  ```html
  {{#each $lines}}{{ @item.name }}{{#each @item.taxes}}{{ @item.rate }}{{/each}}{{/each}}
  ```

- `{{else}}`, `padTo` and `{{blank}}` belong to the loop they are written in. The rows of loops
  inside another loop are limited to 100000 per rendered field; above that the document fails
  with `PDF_STUDIO_FIELD_UNAVAILABLE`.

### Filtering and sorting

```html
{{#each $lines where(active == true) sort(-amount, name)}}[{{ @item.name }}]{{else}}none{{/each}}
{{#each $lines where(category == $category)}}[{{ @item.name }}]{{/each}}
{{#each $lines where(product and product.active == true) sort(product.name)}}[{{ @item.product.name }}]{{/each}}
{{#each $groups}}{{#each @item.lines where(category == @item.id) sort(name)}}[{{ @item.name }}]{{/each}}{{/each}}
{{money sum($lines where(active == true), amount) "USD"}} / {{count($lines where(active == true))}}
```

With `category: 'y'`, the lines `{ name: 'b', category: 'x', amount: '9', active: true, product: { name: 'Zed', active: true } }`,
`{ name: 'a', category: 'y', amount: '10.50', active: false, product: null }` and
`{ name: 'c', category: 'y', amount: '9.00', active: true, product: { name: 'Ant', active: false } }`,
and one group `{ id: 'y' }` holding the same lines, the five rows print:

```text
[b][c]
[a][c]
[Zed]
[a][c]
$18.00 / 2
```

- `where(…)` keeps the rows that pass, `sort(…)` orders them. Both are optional, in any order,
  once each, and combine with `padTo=N`, which counts the rows that pass. `{{else}}` renders
  when none passes.
- They work on a copy: the record keeps its order, so one list can be looped twice with
  different options.
- All rows are read before filtering, and every field named in `where` or `sort` is requested
  with the record.

**`where`** takes a condition as in [Comparisons](#comparisons), with `and`, `or` and
calculations.

- A bare name (`active`, `product.name`, `unit-price`) is a field of the row. `$path` reads the
  record. `@item` is the row of the enclosing loop, so it works only in a nested loop.
- `true`, `false`, `null`, `and` and `or` are never field names, and neither is a number. A bare
  name cannot start with `-`.
- A calculation may use row fields (`where((qty * price) > 100)`) but no total.
- A field a row does not have is an error when it is read, and so is a dotted name through a
  `null` relation. Guard it first: `where(product and product.active == true)` stops at
  `product` when it is empty.
- Rows that are bare keys (a relation the user cannot read) or plain values have no fields:
  naming one is an error.

**`sort`** takes field names separated by commas; `-` in front of a name sorts it descending.

- Later fields break ties; rows that still tie keep the record's order.
- Numbers and numeric strings compare as exact decimals. Other text follows the collation of the
  document's language (`?lang=`, else `pdf_language`; `en-US` when empty or unknown). ISO dates are text, so they order by
  date when written the same way; time zones are not converted.
- Ascending, numbers come before text and text before booleans (`false`, then `true`);
  descending reverses this.
- `null`, empty and blank strings are last in both directions.
- A missing field is an error. So is a list, an object or a non-finite number as a value.
- `$path` and `@item` cannot be sort fields, and a field whose name starts with `-` cannot be
  named.

**Totals** take the same `where` after the list, without `sort`:
`sum($lines where(active == true), qty * price)`, `count($lines where(active == true))`.
`{{count $lines}}` without parentheses takes no filter. A row number in an error message is the
row's position in the unfiltered list.

### Padding a table

```html
<tbody>{{#each $lines padTo=4}}<tr>{{ @item.n }}</tr>{{blank}}<tr>-</tr>{{/each}}</tbody>
```

- `padTo=N` with a `{{blank}}` branch renders the blank branch `N − items` times, after the real
  rows. It never truncates: with `padTo=4`, zero items render four blank rows, two render two,
  four render none, and six render six real rows and no blank row.
- With both `{{else}}` and `{{blank}}`, zero items render the `{{else}}` branch once and then
  the `N` blank rows.
- `{{blank}}` belongs to the loop body: it is written inside `{{#each}}…{{/each}}`, after the
  rows.
- `padTo` is a whole number from 0 to 1000 inclusive. `padTo=0` is accepted and adds no blank
  row; a value above 1000 is rejected when the template is validated, before any record is
  read.
- `padTo` without `{{blank}}` is rejected.

### Literal braces

Every `{{` in the source starts a marker, including in comments and `<style>`, and there is no
escape. To show braces in body text, write them as character references: `&#123;&#123;`.

## Limits

These are fixed; none is a setting.

| What | Limit | Above it |
| --- | --- | --- |
| Names in one dotted path (`$a.b.c` has three), in any marker, condition, total, `where` or `sort` | 20 | `PDF_STUDIO_TEMPLATE_INVALID` |
| Characters printed by one field (body, header, footer and watermark count apart), padded rows and every `{{logo}}` copy included; the image data of `{{image}}` has its own [limits](#images) | 10,000,000 | `PDF_STUDIO_FIELD_UNAVAILABLE` |
| Rows read by the totals and `where` filters of one field; a total that does not read `@item` is computed, and counted, once per list | 5,000,000 | `PDF_STUDIO_FIELD_UNAVAILABLE` |
| Rows of loops inside another loop, per field | 100,000 | `PDF_STUDIO_FIELD_UNAVAILABLE` |
| Nodes and nested elements of the parsed markup of one field | 500,000 and 512 | `PDF_STUDIO_TEMPLATE_INVALID` |
| Sizes of the same image file, per request | 10 | `PDF_STUDIO_ASSET_INVALID` |

## Whitespace

The rendered output keeps the template's whitespace exactly: spaces, tabs and newlines around
markers are preserved. If a line must disappear when a value is empty, put the marker and its
markup on the same line, inside the conditional branch.

One character is not kept: a literal `<` written directly before a marker or a block
(`<{{ $code }}`) prints as `&lt;`, so a record value can never open a tag. It reads the same on
the page. The watermark is plain text and keeps the `<`.

## What is rejected, and when

A template is validated **before any record is read**, so a structural mistake costs nothing:

- a marker inside an HTML attribute — `<a href="{{ $name }}">x</a>` and
  `<img src="{{logo}}">` are not supported in this cycle, because a marker cannot choose a
  value inside a tag;
- a block that is opened and not closed, or closed with the wrong tag;
- a duplicated `{{else}}`;
- `{{blank}}` outside a loop with `padTo`;
- a dotted path with more than 20 names (see [Limits](#limits));
- a `padTo` value above 1000 (the maximum is inclusive);
- an unknown marker or block type;
- an unreadable condition: a missing operand, an unknown operator, an unclosed string, a value
  on its own, or two tests without `and` / `or`;
- a marker with no field name (`{{ $ }}`);
- `{{logo}}`, `{{image}}`, `{{label}}`, `{{badge}}`, a format helper or a calculation inside a `<style>` element;
- `{{label}}` or `{{badge}}` with anything but one field;
- an unreadable image marker: a first argument that is neither a field nor a quoted file id,
  an unknown or repeated option, or a `width` or `height` that is not a whole number from 1 to 2000;
- an unreadable calculation: a missing space around an operator, unbalanced or too deeply nested
  parentheses, parentheses around only a field or a number (`($a)`; around a total, as in
  `(count($lines))`, they are accepted), or a total without its list;
- `round` outside a calculation form, or without decimals from 0 to 20;
- an unreadable or repeated `where` or `sort`, including an empty one;
- an unknown helper name, or a helper with arguments it cannot use (such as a missing or unknown
  currency code, or a currency that is neither quoted nor a field);
- a block that opens or closes a `<style>` element without containing all of it;
- `@item` outside the real branch of a loop;
- loops nested more than one level;
- `{{#if}}` or `{{#each}}` without a path.

An invalid `pdf_timezone` is refused at the same point.

A syntax error answers `PDF_STUDIO_TEMPLATE_INVALID` (500) and reports its line and column
within the field that holds it.

Errors that depend on the record are found only when the document is rendered, and answer
`PDF_STUDIO_FIELD_UNAVAILABLE` (500): `#each` over something that is not a list, printing a list
or an object, a value a format helper cannot read, a calculation that cannot be done, a path the record cannot supply,
and a translated field with no row for the active language.

An empty `html` field is rejected too: a template needs a body.

## Content safety

Before the document is sent to Gotenberg, body, header and footer markup is parsed and
re-serialized as well-formed HTML, and every stylesheet is parsed as CSS:

- `<script>` elements and inline `on*` handlers are removed from the template markup. The
  `<template>` element's content is checked too;
- foreign content (SVG and MathML) and opaque or embedded markup (`iframe`, `object`, `embed`,
  `applet`, `base`, `meta` refresh, `noscript` and raw-text containers such as `xmp`) is
  refused with `PDF_STUDIO_TEMPLATE_INVALID`. The template is body HTML, not an embedded
  document. If the element also has a remote or missing reference, the code of that error
  (`PDF_STUDIO_REMOTE_RESOURCE` or `PDF_STUDIO_ASSET_MISSING`) is the one answered;
- any reference that would make the engine fetch something is refused: a remote URL or a
  missing asset in reference-bearing attributes (`src`, `href`, `poster`, `data`, `action`,
  `formaction`, `background`, `srcset` and the other HTML URL attributes), in a `style`
  attribute, or in a `<style>` element. This includes links the engine would not load: any
  `href` with a scheme or starting with `//`, such as `https:` or `mailto:`, is refused. A
  fragment (`href="#total"`) is allowed. Remote `url()` or `@import` in template CSS, theme
  CSS, fonts CSS or an embedded stylesheet is refused the same way;
- inside `image()`, `image-set()`, `cross-fade()` and `src()`, a `var()`, `env()`, `attr()`
  or other substitution is refused as a remote resource, because it can carry a URL written
  elsewhere. Write the `url()` or gradient there directly; `var()` inside a gradient is fine;
- CSS that cannot be parsed safely is refused with `PDF_STUDIO_TEMPLATE_INVALID` instead of
  being sent to the engine. Keep template and theme CSS to valid standard CSS;
- a `data:` image is allowed once its media type and base64 payload are validated: PNG, JPEG,
  GIF, WEBP or AVIF. The template logo uses the same validator: its PNG or JPEG bytes are read
  under the request's accountability, capped at 512 KiB, checked against the declared MIME and
  embedded only as a `data:` URI.

A `@page` `size` with `auto`, such as `80mm auto`, is not refused but prints A4: give both
dimensions (`size: 80mm 200mm`).

The template `@page` rule still controls page geometry; the theme CSS may not define `@page`.
HTML comments and the template's own whitespace are preserved by the re-serialization.

