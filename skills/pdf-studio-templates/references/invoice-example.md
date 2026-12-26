# Complete example: invoice

Verified on Directus 12. Replace every field with verified ones from the user's schema.

Schema used: `orders` (`number`, `status` dropdown with choice colors, `issued_on` date,
`confirmed_at` timestamp, `discount` decimal, `customer` m2o → `customers.address` m2o,
`lines` o2m, `tags` m2m through `tags_id`). Each line: `position`, `active`, `qty`, `unit_price`,
`tax_amount`, `product` m2o (`sku`, `photo` file, `translations.name`), `taxes` o2m
(`name`, `rate`, `amount`).

Set `pdf_language` `es-MX`, `pdf_timezone` `America/Mexico_City`. A total over the invoice's lines cannot read the taxes list
inside each line, and there is no total of computed totals, so each line stores its `tax_amount`.
Each line amount is rounded before it is summed, so the printed lines add up to the subtotal. (Inside a line's loop, a total of its own list works: `{{sum(@item.taxes, amount)}}`.) Fixed text stays as written in every language.

```html body
<table class="frame">
<thead><tr><td><div class="head-space"></div></td></tr></thead>
<tbody><tr><td>
<h1>Factura {{ $number }} {{badge $status}}</h1>
<p>Emisión: {{date $issued_on long}} · Confirmada: {{datetime $confirmed_at short}}</p>
{{#if $customer}}<p><strong>{{ $customer.name }}</strong>
{{#if $customer.address}}<br>{{ $customer.address.street }}, {{ $customer.address.city }} {{ $customer.address.zip }}{{/if}}</p>{{/if}}
<p>{{#each $tags}}{{#if @item.tags_id}}<span class="tag">{{ @item.tags_id.name }}</span> {{/if}}{{/each}}</p>
{{#if $status == "overdue" or $status == "draft" and $discount > 0}}<p class="notice">Revisar antes de enviar</p>{{/if}}
<table class="lines">
<thead><tr><th>Foto</th><th>Producto</th><th>Cant.</th><th>Precio</th><th>Importe</th></tr></thead>
<tbody>
{{#each $lines where(active == true) sort(position)}}<tr>
<td>{{#if @item.product}}{{image @item.product.photo width=60 height=45}}{{/if}}</td>
<td>{{#if @item.product}}{{ @item.product.translations.name }}<br><small>{{ @item.product.sku }}</small>{{/if}}
<ul class="taxes">{{#each @item.taxes}}<li>{{ @item.name }} {{percent @item.rate}}: {{money @item.amount "MXN"}}</li>{{else}}<li>Exento</li>{{/each}}</ul></td>
<td>{{number @item.qty 0}}</td>
<td>{{money @item.unit_price "MXN"}}</td>
<td>{{money round(@item.qty * @item.unit_price, 2) "MXN"}}</td>
</tr>
{{else}}<tr><td colspan="5">Sin partidas</td></tr>
{{/each}}</tbody>
</table>
<table class="totals">
<tr><th>Partidas</th><td>{{ count($lines where(active == true)) }}</td></tr>
<tr><th>Subtotal</th><td>{{money sum($lines where(active == true), round(qty * unit_price, 2)) "MXN"}}</td></tr>
<tr><th>Impuestos</th><td>{{money sum($lines where(active == true), tax_amount) "MXN"}}</td></tr>
{{#if $discount != null}}<tr><th>Descuento</th><td>{{money $discount "MXN"}}</td></tr>
<tr><th>Total</th><td>{{money (sum($lines where(active == true), round(qty * unit_price, 2) + tax_amount) - $discount) "MXN"}}</td></tr>
{{else}}<tr><th>Total</th><td>{{money sum($lines where(active == true), round(qty * unit_price, 2) + tax_amount) "MXN"}}</td></tr>{{/if}}
</table>
</td></tr></tbody>
<tfoot><tr><td><div class="foot-space"></div></td></tr></tfoot>
</table>
```

```html header
<div class="page-head">Comercial Ejemplo · Factura {{ $number }}</div>
```

```html footer
<div class="page-foot">Gracias por su compra, {{#if $customer}}{{ $customer.name }}{{/if}}</div>
```

```css css
@page { size: A4; margin: 15mm; @bottom-right { content: "Página " counter(page) " de " counter(pages); font-family: Arial, sans-serif; font-size: 9px; } }
.head-space { height: 12mm; }
.foot-space { height: 10mm; }
.page-head, .page-foot { font-size: 10px; color: #555; }
table { width: 100%; border-collapse: collapse; }
table.frame, table.frame > * > tr > td { margin: 0; border: 0; padding: 0; background: none; }
table.frame > * > tr { break-inside: auto; background: none; }
.lines th, .lines td { border-bottom: 1px solid #ddd; padding: 4px 6px; text-align: left; vertical-align: top; }
.lines tr, .totals { break-inside: avoid; }
.taxes { margin: 2px 0 0; padding-left: 14px; font-size: 10px; color: #555; }
.tag { border: 1px solid #999; border-radius: 3px; padding: 1px 6px; font-size: 10px; }
.notice { color: #b91c1c; font-weight: bold; }
.totals { width: 55%; margin-left: auto; }
.totals th { text-align: left; }
.totals td { text-align: right; }
```
