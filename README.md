# directus-extension-better-gotenberg

[![Directus ^12.2.0](https://img.shields.io/badge/directus-%5E12.2.0-6644ff)](#requirements)
[![Gotenberg 9.x](https://img.shields.io/badge/gotenberg-9.x-orange)](#requirements)
[![tests: Node test suite](https://img.shields.io/badge/tests-node%3Atest-blue)](CONTRIBUTING.md)
[![license: MIT](https://img.shields.io/badge/license-MIT-green)](package.json)
[![docs: 7 pages](https://img.shields.io/badge/docs-7%20pages-informational)](docs/)

The badges are static, not a CI result.

A Directus extension bundle that turns collection records into PDF documents through
[Gotenberg](https://gotenberg.dev). Rather than adding a Studio module, it ships a Flow
operation for administrators and automation, plus an HTTP endpoint that content editors
call with their own identity.

Both paths run the same generation pipeline: same template resolution, same permission
checks, same diagnostics.

## Requirements

| Component | Version |
| --- | --- |
| Directus | `^12.2.0` (tested floor: 12.2.0) |
| Database | PostgreSQL only |
| Gotenberg | 9.x, pinned |
| Web SQL engines | not supported |

## What the bundle contains

| Entry | Type | Purpose |
| --- | --- | --- |
| `generate-document` | operation | Renders records, converts them with Gotenberg, uploads the result to Directus Files. |
| `preview` | endpoint | Mounted at `/pdf-studio`: `GET /preview/:collection/:id` returns HTML for one record, `GET /document/:collection/:id` returns one PDF, `GET /document/:collection?id=…` returns one PDF or a batch ZIP; add `output=merged` for one merged PDF. Nothing is persisted. |
| `initialize` | hook | Creates the three collections on startup and gates readiness. |
| `pdf-studio-actions` | interface | Optional alias presentation field with authenticated record preview and PDF download actions. |
| `pdf-sidebar` | layout | Adds the PDF section to the native collection sidebar: merge-download and ZIP-download for selected records. |

## Collections

The hook creates them on startup and never replaces existing data or edited presets.

| Collection | Purpose | Fields |
| --- | --- | --- |
| `pdf_templates` | HTML body, optional fixed header and footer, and CSS of one template, bound to one collection | `collection`, `html`, `css`, `header_html`, `footer_html`, `theme` → `pdf_themes`, plus hidden audit fields |
| `pdf_themes` | Reusable CSS; nine presets are seeded on first install, one per delivered font family | `name`, `description`, `css`, plus hidden audit fields |
| `pdf_settings` | Singleton operational configuration | `gotenberg_url`, `filename_prefix`, `batch_size`, `timeout_seconds`, plus hidden audit fields |

All three collections carry hidden `date_created`, `date_updated`, `user_created`, `user_updated` and `sort` fields. `user_created` and `user_updated` are relations to `directus_users` with `SET NULL` on delete, and `sort` is configured as each collection's sort field. Collections and fields include es-MX and en-US labels, Spanish placeholders and input icons. Field notes and placeholders use Directus Translation Strings (`$t:pdf_studio.…`) seeded in `directus_translations` for both languages; existing operator translations are preserved.

## Installing

The extension is not sandboxed: it uses Directus services, the database, and server-side
HTTP to your Gotenberg instance.

**Mounted build** — the supported path for this cycle:

```sh
npm install
npm run build
docker compose up -d
```

`docker-compose.yml` runs Directus 12.2.0, PostgreSQL 16 and Gotenberg 9 (`GOTENBERG_VERSION`,
default `9`), and mounts `package.json` and `dist/` at
`/directus/extensions/directus-extension-better-gotenberg/`. It requires `SECRET`,
`ADMIN_EMAIL` and `ADMIN_PASSWORD` in the environment or in a local `.env` file.

**Marketplace** — installing this package from the Marketplace requires
`MARKETPLACE_TRUST=all`. The default, `sandbox`, only admits sandboxed API extensions, and
this handler cannot be sandboxed because the Gotenberg URL is instance configuration, not a
URL fixed at publish time. `MARKETPLACE_TRUST` is **instance-wide**: it is not trust granted
to this package, it is trust granted to every non-sandboxed extension installed later on that
instance.

**Fonts** — the bundle never fetches a font at runtime. Drop the files you download into
`fonts/<family>/` (`.ttf`, `.otf`, `.woff`, `.woff2`) and every generation sends them inside the
request: a `fonts.css` part with one `@font-face` per file and a `--font-<family>` variable per
family, plus the binaries. Inside the document each font is addressed by its bare file name, so
file names must be unique across families. Presets that name a delivered family read it through that variable —
`var(--font-inter, "Inter")` — so the stack stays valid when the family is not installed. See
[fonts/README.md](fonts/README.md).

On a Windows host, `EXTENSIONS_AUTO_RELOAD` does not pick up a rebuilt `dist/` unless
`CHOKIDAR_USEPOLLING=true` is set; without it, a rebuild is only loaded on restart.

## Getting a PDF out

### Editor path: the endpoint

A signed-in editor can call the endpoint directly or add the optional **PDF Studio actions** alias presentation field to a collection. Every read uses that editor's permissions; setup and removal are documented in [Item actions](docs/item-actions.md).

```sh
# HTML preview of one record, no Gotenberg call
curl -H "Authorization: Bearer $TOKEN" \
  "https://directus.example.com/pdf-studio/preview/invoices/42" > preview.html

# One PDF
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices/42"

# A batch, as one ZIP
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices?id=42&id=43"
```

`?template=<id>` selects a template; without it the template is resolved from the record's
collection. A selection larger than `pdf_settings.batch_size` is refused with
`PDF_STUDIO_BATCH_TOO_LARGE` (413). Nothing is written to Directus Files.

Failures answer JSON in the Directus error shape:

```json
{ "errors": [ { "message": "…", "extensions": { "code": "PDF_STUDIO_BATCH_TOO_LARGE" } } ] }
```

### Admin path: a Flow

1. Create a Manual Flow whose trigger is bound to the collection; Directus shows a button
   on the collection page with multi-record selection.
2. Add the **PDF Studio: generate** operation and map the trigger payload:
   `Collection` = `{{ $trigger.body.collection }}`, `Record IDs` = `{{ $trigger.body.keys }}`.
   The bare `{{ $trigger }}` is the whole trigger object and yields no ids.
3. The operation renders each record, converts it with Gotenberg and uploads the result to
   Files in a folder owned by the bundle, one folder per run.
4. It returns `{ file_id, filename, count }` (no `file_id` when the `Store output` option is `None`).
   Separate PDFs in one ZIP by default; the `Batch output` option selects one merged PDF instead.

The flow needs no license feature. Its reads and the upload use the triggering user's
accountability.

## Template syntax

A template provides the body only: PDF Studio owns the document head, the `<meta charset>`,
the stylesheet links and the `<body>` wrapper. A template that ships a full HTML document is
nested inside that wrapper.

This is a complete template, and the exact fixture the tests render:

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

| Form | Meaning |
| --- | --- |
| `{{ $number }}` | A field of the selected record; a dot walks into nested values. |
| `{{ $customer.name }}` | Nested value, same scope. |
| `{{#if $value}}shown{{else}}hidden{{/if}}` | Renders the first branch when the value is present and not empty; `{{else}}` is optional. |
| `{{#each $lines}}[{{ @item.product }}]{{/each}}` | Repeats the body per related item; `{{ @item.product }}` reads the current item. |
| `<tbody>{{#each $lines padTo=4}}<tr>{{ @item.n }}</tr>{{blank}}<tr>-</tr>{{/each}}</tbody>` | Pads the loop: the `{{blank}}` branch renders `4 − items` times after the real rows. |

Full reference: [docs/template-syntax.md](docs/template-syntax.md).

## Themes and settings

- `pdf_themes.css` is editable CSS. A saved change applies to the next generation, because the
  theme is read per run. Editing a seeded preset survives restarts. Copying a theme creates a
  new row and does not reassign the templates that point at the original. Preview and generation
  require a readable theme; referenced themes cannot be deleted.
- PDF printing defaults to A4 portrait and 12 mm margins. Override page settings with
  `@page` in template CSS, not in theme CSS.
- `pdf_settings` is a singleton: the Gotenberg URL, the filename prefix, the batch cap and the
  timeout. All four are read per run, so a change applies to the next generation.

Details: [docs/configuration.md](docs/configuration.md).

## Permissions

| Who | Path | Needs |
| --- | --- | --- |
| Content editor | endpoint | read on the record collection, `pdf_templates` and `pdf_themes` |
| Admin / automation | Flow | the same reads as the triggering user, plus create on `directus_files` and `directus_folders` |
| Nobody | `pdf_settings` | never granted: generation reads it as system |

No content role is granted `directus_flows`. Permission filters are license-gated, so granting
read on `directus_flows` exposes every flow on the instance, and a user who can read flows can
trigger them.

Details: [docs/permissions.md](docs/permissions.md).

## Retention

Generated files are **never deleted automatically**. Each run writes to its own folder under
the bundle's `PDF Studio` folder in Directus Files, and cleanup belongs to the operator: the
folder accumulates for as long as the Flow keeps running. An upload that fails after the run
folder was created can leave that folder, empty, behind; the bundle does not remove it.

## Status and limitations

Not in this cycle:

- **No image markers.** There is no syntax for images of a record; a template can only embed a
  literal `data:` image.
- **No generation history.** Nothing is stored beyond the Flow log.

## Documentation

- [Installation](docs/installation.md) — compose host, build, mounts, Marketplace trust, recovery
- [Configuration](docs/configuration.md) — settings, themes, filenames
- [Permissions](docs/permissions.md) — roles, collections, the `directus_flows` exposure
- [Usage](docs/usage.md) — the Flow path and the endpoint path
- [Template syntax](docs/template-syntax.md) — every supported form
- [Troubleshooting](docs/troubleshooting.md) — error codes, trace ids, recovery
- [Item actions](docs/item-actions.md) — optional alias field setup, authenticated preview and download

## Development

```sh
npm install
npm test                        # node --test test/
npm run build                   # dist/
npx directus-extension validate
```

`src/` and `test/` are the source of truth. `npm run dev` rebuilds on change; `npm run add`
scaffolds a new bundle entry.
