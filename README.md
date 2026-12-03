# directus-extension-better-gotenberg

A Directus extension bundle that turns records into PDFs, rendered by Gotenberg.

## Requirements

- Directus `>=12.2.0 <13.0.0` (major 12 only)
- PostgreSQL
- Gotenberg 9.x

## Template syntax

Templates are HTML with markers written as `{{ … }}` in element content. The
reference document below is a service order; `test/fixture.test.js` stores this
same template and asserts its complete output for zero, two, four and six lines.

```html
<section>
<h1>Order {{ $number }}</h1>
{{#if $notes}}<p>{{ $customer.name }} — {{ $notes }}</p>{{else}}<p>Sin observaciones.</p>{{/if}}
<table>
<thead><tr><th>Product</th><th>Quantity</th></tr></thead>
<tbody>
{{#each $lines padTo=4}}<tr><td>{{ @item.product.name }}</td><td>{{ @item.quantity }}</td></tr>{{blank}}<tr><td>—</td><td>—</td></tr>{{/each}}
</tbody>
</table>
</section>
```

### Read a template in four rules

- `$` always means the selected record: `{{ $number }}` and `{{ $customer.name }}`
  read that record wherever they appear, inside a loop body included.
- `@item` means the current related item, and only exists in the repeating body
  of an `#each` block.
- `#` opens a block and `/` closes it: `{{#if $notes}}` … `{{/if}}`,
  `{{#each $lines}}` … `{{/each}}`. A block left open is a validation error.
- `{{else}}` is a block's alternate branch, chosen by its condition.
  `{{blank}}` is not a data branch: it is the filler row a padded table repeats
  until `padTo` items are accounted for.

### Print a field

`{{ $number }}` prints `OS-104`. A dot path follows a relation, so
`{{ $customer.name }}` prints `Alicia`. A field key is the key used by the API,
not the label configured for it in Studio. A `null` value prints nothing; a
field the record cannot supply rejects the render instead. Field content prints
as text, so a value `Mouse & Pad` appears as `Mouse &amp; Pad`.

### Show or hide a section

`{{#if $notes}}` … `{{else}}` … `{{/if}}` renders one branch and drops the other,
literal markup included. The reference document shows a paragraph with the
customer and notes when notes exist, and `Sin observaciones.` when they do not.

| Value of the condition field | Renders |
| ---------------------------- | ------- |
| `null`, `false`, empty text, whitespace-only text, empty list | the else branch |
| numeric `0`, `true`, non-blank text, non-empty list | the if branch |

### Repeat related items

`{{#each $lines}}` … `{{/each}}` repeats its body once per item, in list order;
`{{ @item.product.name }}` reads the current item. `$` keeps reading the root
record inside the body, which is why the padded row below can still print
`{{ $number }}`-style root fields. For a many-to-many relation, iterate the list
field of the junction collection, whose items carry the related record. Without
`padTo`, an `{{else}}` branch inside the loop renders once when the list is
empty. Nested `#each` blocks are not supported and are rejected.

### Padding a table

Add `padTo=4` to the loop and give it a `{{blank}}` branch. These are the table
lines of the reference document:

```html
<tbody>
{{#each $lines padTo=4}}<tr><td>{{ @item.product.name }}</td><td>{{ @item.quantity }}</td></tr>{{blank}}<tr><td>—</td><td>—</td></tr>{{/each}}
</tbody>
```

`padTo=4` is the only accepted form, and `{{blank}}` is only valid inside such a
loop, which then rejects `{{else}}`. `{{blank}}` and `{{else}}` are mutually
exclusive because the blank branch already owns the empty state. A blank row may
print `$` fields but not `@item`, which only exists in the real branch.

| Lines | Real rows | Blank rows |
| ----- | --------- | ---------- |
| 0     | 0         | 4          |
| 2     | 2         | 2          |
| 4     | 4         | 0          |
| 6     | 6         | 0          |

Padding never truncates data: every real item always renders. It counts list
items, not rows emitted by the body, so a body that emits several rows per item
is still filled by item count. Two lines of the reference document render:

```html
<tr><td>Teclado</td><td>2</td></tr><tr><td>Mouse &amp; Pad</td><td>1</td></tr><tr><td>—</td><td>—</td></tr><tr><td>—</td><td>—</td></tr>
```

### Editing and validation

An incomplete template can be saved; validation happens when a document is
rendered, before any output is produced, and a rejected template produces no
partial HTML. Markers are only allowed in element content, never inside an HTML
attribute, and a marker in an attribute is rejected before field data is read.
Visual editing of these table markers in Studio is not yet verified and remains
pending.

## Contributing

```sh
pnpm install      # install dependencies
pnpm run build    # build the bundle into dist/
pnpm run validate # validate the extension package
pnpm run test     # run the whole test suite
```

See [docs/contributing.md](docs/contributing.md) for mounted development details.
