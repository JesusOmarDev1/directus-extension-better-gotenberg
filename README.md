# directus-extension-better-gotenberg

[![Directus ^12.2.0](https://img.shields.io/badge/directus-%5E12.2.0-6644ff)](#requirements)
[![Gotenberg 9.x](https://img.shields.io/badge/gotenberg-9.x-orange)](#requirements)
[![tests: Node test suite](https://img.shields.io/badge/tests-node%3Atest-blue)](CONTRIBUTING.md)
[![license: MIT](https://img.shields.io/badge/license-MIT-green)](package.json)
[![docs: 7 pages](https://img.shields.io/badge/docs-7%20pages-informational)](docs/)

The badges are static, not a CI result.

A Directus extension bundle that turns collection records into PDF documents through
[Gotenberg](https://gotenberg.dev) and delivers them as downloads from Directus Studio or the
HTTP endpoint. It is download-only: there is no Flow operation, and no code path creates or
uploads anything in Directus Files or Directus Folders.

Every path runs the same generation pipeline: same template resolution, same permission
checks, same diagnostics.

## Requirements

| Component | Version |
| --- | --- |
| Directus | `^12.2.0` (tested on 12.2.0 and 12.6.1) |
| Database | PostgreSQL only |
| Gotenberg | 9.x, pinned |
| Web SQL engines | not supported |

## What the bundle contains

| Entry | Type | Purpose |
| --- | --- | --- |
| `preview` | endpoint | Mounted at `/pdf-studio`: `GET /preview/:collection/:id` returns HTML for one record, `GET /document/:collection/:id` returns one PDF, `GET /document/:collection?id=…` returns one PDF or a batch ZIP, and `output=merged` returns one merged PDF; `?template=<id>` selects a template. Nothing is persisted. |
| `initialize` | hook | Creates the three collections on startup, gates readiness and guards referenced themes from deletion. |
| `pdf-studio-actions` | interface | Optional alias presentation field with authenticated record preview and PDF download actions, and the collection's readable templates listed by name. |
| `pdf-sidebar` | layout | Adds the PDF section to the native collection sidebar: merged-PDF and ZIP downloads for selected records, with the collection's template selector. |

## Collections

The hook creates them on startup and never replaces existing data or edited presets.

| Collection | Purpose | Fields |
| --- | --- | --- |
| `pdf_templates` | HTML body, optional fixed header and footer, and CSS of one template, bound to one collection | `name` (required, non-null, searchable), `collection`, `html`, `css`, `header_html`, `footer_html`, `theme` → `pdf_themes`, plus hidden audit fields |
| `pdf_themes` | Reusable CSS; nine presets are seeded on first install, one per delivered font family | `name`, `description`, `css`, plus hidden audit fields |
| `pdf_settings` | Singleton operational configuration | `gotenberg_url`, `filename_prefix`, `batch_size`, `timeout_seconds`, `color_mode`, `optimize`, `optimize_passes`, plus hidden audit fields |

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

### In the Studio

Two app entries add authenticated actions to Directus Studio; every read they trigger uses the
signed-in user's permissions:

- **Item actions** — add the optional **PDF Studio actions** alias presentation field to a
  record page for **Preview** and **Download PDF**. The interface lists the readable templates
  of the record's collection by name (`pdf_templates.name`, falling back to `Template {id}`),
  and a selection made while editing is stored as the field default when the user is permitted
  to write field configuration. Setup and removal are documented in [Item actions](docs/item-actions.md).
- **Collection sidebar** — the **PDF** section of the native collection sidebar downloads the
  selected records as one merged PDF or as a ZIP. It fetches the collection's readable templates,
  uses the only one automatically, asks you to choose when several are readable, and passes the
  choice as `?template=<id>`. It shows the selection count and what each action produces, and
  disables downloads above the hard ceiling of 100 records.

Both entries send `Directus-Locale` from the resolved Studio language and show the endpoint's
own localized message (`errors[0].message`) when a request fails, including a failed download.
A 404 explains that Studio may still be running a cached app extension and asks for a hard
refresh (`Ctrl+Shift+R`, or `Cmd+Shift+R` on macOS) before retrying.

### Editor path: the endpoint

A signed-in editor can call the endpoint directly. Nothing is written to Directus Files or
Directus Folders.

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

# A batch, as one merged PDF
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices?id=42&id=43&output=merged"

# Select a template for one request
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices/42?template=7"
```

`?template=<id>` selects a template; without it the template is resolved from the record's
collection. `output=merged` combines a multi-record selection into one PDF; the default is a ZIP
of one PDF per record. The effective batch limit is `pdf_settings.batch_size` when set, otherwise
the hard ceiling of 100 (`MAX_BATCH_RECORDS`); `batch_size` can only lower that ceiling. A
larger selection is refused before any template or record is read with
`PDF_STUDIO_BATCH_TOO_LARGE` (413).

Filenames: a single-record PDF keeps the readable record suffix (`{prefix}{title}.pdf`); a
multi-record merged PDF is `{prefix}{count}-documents.pdf`; a ZIP is
`{prefix}{count}-documents.zip`.

Failures answer JSON in the Directus error shape:

```json
{ "errors": [ { "message": "…", "extensions": { "code": "PDF_STUDIO_BATCH_TOO_LARGE" } } ] }
```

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
- `pdf_settings` is a singleton: the Gotenberg URL, the filename prefix, the batch limit, the
  timeout, the color mode and the lossless optimizer. All are read per run, so a change applies to
  the next generation. `batch_size` must be between 1 and 100 and can only lower the hard ceiling
  of 100 records per request. `color_mode: gray` converts the whole document to grayscale through
  the engine's convert-colors stage; `optimize` runs Gotenberg's lossless optimizer (never lowers
  image quality). Both are editable from the collection sidebar's Advanced section; see
  [configuration](docs/configuration.md).

Details: [docs/configuration.md](docs/configuration.md).

## Permissions

| Who | Path | Needs |
| --- | --- | --- |
| Content editor | endpoint, item interface, collection sidebar | read on the record collection, `pdf_templates` and `pdf_themes` |
| Nobody | `pdf_settings` | never granted: generation reads it as system |

No content role is granted `directus_flows`, `directus_files` or `directus_folders`: there is no
Flow operation and nothing is uploaded, so none of those grants are needed. Permission filters
are license-gated, so granting read on `directus_flows` exposes every flow on the instance, and a
user who can read flows can trigger them.

Details: [docs/permissions.md](docs/permissions.md).

## Nothing is stored

The bundle is download-only: every document is built in memory and returned in the response. No
code path creates anything in `directus_files` or `directus_folders`, and no retention sweep
exists because there is nothing to clean up. Save the downloaded file yourself.

## Status and limitations

Not in this cycle:

- **No image markers.** There is no syntax for images of a record; a template can only embed a
  literal `data:` image.
- **No generation history.** Nothing is stored: a download is built on request and returned.

## Documentation

- [Installation](docs/installation.md) — compose host, build, mounts, Marketplace trust, recovery
- [Configuration](docs/configuration.md) — settings, batch limit, themes, filenames
- [Permissions](docs/permissions.md) — roles, collections, schema initialization, theme references
- [Usage](docs/usage.md) — the endpoint, Studio actions and sidebar, template names, error codes
- [Template syntax](docs/template-syntax.md) — every supported form
- [Troubleshooting](docs/troubleshooting.md) — error codes, trace ids, recovery
- [Item actions](docs/item-actions.md) — optional alias field and collection sidebar, preview and download

## Development

```sh
npm install
npm test                        # node --test test/
npm run typecheck               # npx tsc --noEmit
npm run build                   # dist/
npx directus-extension validate
npm run test:e2e                # Playwright E2E against a disposable host
```

`src/` and `test/` are the source of truth. `npm run dev` rebuilds on change; `npm run add`
scaffolds a new bundle entry. The Playwright suite covers multi-record merged and ZIP downloads,
template selection, localized copy, endpoint error surfacing, and zero `directus_files` or
`directus_folders` mutations on a disposable host; run `npx playwright install chromium` once, then set `PDF_STUDIO_E2E_URL` (default `http://127.0.0.1:8066`), `PDF_STUDIO_E2E_EMAIL` and
`PDF_STUDIO_E2E_PASSWORD` before running it. `PDF_STUDIO_E2E_GOTENBERG_URL` overrides the
`http://gotenberg:3000` value used only when a fresh host has no `pdf_settings` row yet. See
[CONTRIBUTING.md](CONTRIBUTING.md).
