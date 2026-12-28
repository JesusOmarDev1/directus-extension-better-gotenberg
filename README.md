# directus-extension-better-gotenberg

[![Directus ^12.2.0](https://img.shields.io/badge/directus-%5E12.2.0-6644ff)](#requirements)
[![Gotenberg 9.16.0](https://img.shields.io/badge/gotenberg-9.16.0-orange)](#requirements)
[![tests: Node test suite](https://img.shields.io/badge/tests-node%3Atest-blue)](CONTRIBUTING.md)
[![license: MIT](https://img.shields.io/badge/license-MIT-green)](package.json)
[![docs: 8 pages](https://img.shields.io/badge/docs-8%20pages-informational)](docs/)

The badges are static, not a CI result.

A Directus extension bundle that turns collection records into PDF documents through
[Gotenberg](https://gotenberg.dev) and delivers them as downloads from Directus Studio or the
HTTP endpoint. It is download-only: there is no Flow operation, and no code path creates or
uploads anything in Directus Files or Directus Folders.

Every path runs the same generation pipeline: same template resolution, same permission
checks, same diagnostics.

## Features

- One PDF, a merged PDF or a ZIP from the records of any collection, from Studio or the HTTP endpoint.
- HTML templates with field markers, conditionals, loops, calculations and totals; editable themes; header, footer and logo.
- PDF metadata title, and optionally tags, bookmarks and a language for accessibility.
- A per-template [watermark, and a password that is fixed (stored encrypted) or taken from each record](docs/usage.md#watermark-and-password).
- Color conversion and lossless optimization.
- Preview in Studio; messages in English and Spanish.
- An optional, read-only [MCP server](#mcp-server) for AI assistants that write templates.

## Requirements

| Component | Version |
| --- | --- |
| Directus | `^12.2.0` (tested on every release from 12.2.0 to 12.8.0) |
| Database | PostgreSQL only |
| Gotenberg | 9.16.0, pinned |
| SQLite, MySQL, MS SQL | not supported |

## What the bundle contains

| Entry | Type | Purpose |
| --- | --- | --- |
| `preview` | endpoint | Mounted at `/pdf-studio`: `GET /preview/:collection/:id` returns HTML for one record, `GET /document/:collection/:id` returns one PDF, `GET /document/:collection?id=…` returns one PDF or a batch ZIP, and `output=merged` returns one merged PDF; `GET /languages/:collection` lists the languages of the Studio selector; `POST /mcp` is the [MCP server](#mcp-server); `?template=<id>` only restates the collection's assigned template. Nothing is persisted. |
| `initialize` | hook | Creates the three collections on startup, adds the collection configuration metadata (the PDF Studio toggle and the template assignment), gates readiness and guards referenced themes from deletion. |
| `pdf-studio-actions` | interface | Optional alias presentation field with authenticated record preview (PDF.js continuous scroll with selectable text, text search, thumbnail rail and floating dock) and PDF download actions; the template comes from the collection configuration. |
| `pdf-studio-mcp-guide` | interface | Setup guide in PDF Studio Settings: the MCP configuration to copy for each AI agent. |
| `pdf-sidebar` | layout | Adds the PDF section to the native collection sidebar: merged-PDF and ZIP downloads for selected records using the collection's assigned template. |

## Collections

The hook creates them on startup and never replaces existing data or edited presets.

| Collection | Purpose | Fields |
| --- | --- | --- |
| `pdf_templates` | HTML body, optional fixed header and footer, optional logo, and CSS of one template; a template can be assigned to any collection | `name` (required, non-null, searchable), `html`, `css`, `header_html`, `footer_html`, `pdf_watermark`, `pdf_password_field`, `pdf_password`, `pdf_tagged`, `pdf_bookmarks`, `pdf_language`, `pdf_timezone`, `theme` → `pdf_themes`, `logo` → `directus_files` (nullable UUID, optional), plus hidden audit fields |
| `pdf_themes` | Reusable CSS; nine complete, editable presets over eight bundled font families | `name`, `description`, `css`, plus hidden audit fields |
| `pdf_settings` | Singleton operational configuration | `gotenberg_url`, `filename_prefix`, `batch_size`, `timeout_seconds`, `color_mode`, `optimize`, `optimize_passes`, `mcp_enabled`, plus hidden audit fields |

In **Settings → Data Model → [collection] → Collection Configuration**, open **PDF Studio actions**,
turn on **Enable PDF Studio**, choose a readable template, and save. Studio is off by default,
including after upgrade; existing assignments are retained. This does not disable the API.
See [Configuration](docs/configuration.md#enable-pdf-studio-for-a-collection) for raw ID editing
and setup details.

All three collections carry hidden `date_created`, `date_updated`, `user_created`, `user_updated` and `sort` fields. `user_created` and `user_updated` are relations to `directus_users` with `SET NULL` on delete, and `sort` is configured as each collection's sort field. Collections and fields include es-MX and en-US labels, Spanish placeholders and input icons. Field notes and placeholders use Directus Translation Strings (`$t:pdf_studio.…`) seeded in `directus_translations` for both languages; existing operator translations are preserved; a renamed label is updated only while the row still holds the earlier seeded text.

## Installing

The extension is not sandboxed: it uses Directus services, the database, and server-side
HTTP to your Gotenberg instance.

**Mounted build** — the supported path for this cycle:

```sh
npm install
npm run build
docker compose up -d
```

`docker-compose.yml` runs Directus 12.8.0, PostgreSQL 16 and Gotenberg (`GOTENBERG_VERSION`,
default `9.16.0`). It mounts `package.json` and `dist/` at
`/directus/extensions/directus-extension-better-gotenberg/`, and `fonts/` at `/directus/fonts`. It requires `SECRET`,
`ADMIN_EMAIL` and `ADMIN_PASSWORD` in the environment or in a local `.env` file.

**Marketplace** — installing this package from the Marketplace requires
`MARKETPLACE_TRUST=all`. The default, `sandbox`, only admits sandboxed API extensions, and
this handler cannot be sandboxed because the Gotenberg URL is instance configuration, not a
URL fixed at publish time. `MARKETPLACE_TRUST` is **instance-wide**: it is not trust granted
to this package, it is trust granted to every non-sandboxed extension installed later on that
instance. The compose file defaults it to `all`; the environment can override it.

**Fonts** — the bundle never fetches a font at runtime. Drop the files you download into
`fonts/<family>/` (`.ttf`, `.otf`, `.woff`, `.woff2`) and every generation sends the families the CSS or markup names
inside the request: a `fonts.css` part with one `@font-face` per file and a `--font-<family>` variable per
family, plus the binaries. Inside the document each font is addressed by its bare file name, so
file names must be unique across families. Presets that name a delivered family read it through that variable —
`var(--font-inter, "Inter")` — so the stack stays valid when the family is not installed. See
[fonts/README.md](fonts/README.md).

On a Windows host, `EXTENSIONS_AUTO_RELOAD` does not pick up a rebuilt `dist/` unless
`CHOKIDAR_USEPOLLING=true` is set; without it, a rebuild is only loaded on restart.

## Getting a PDF out

### In the Studio

Two app entries add authenticated actions to Directus Studio, and Directus's own item dropdown
assigns the collection's template in its native configuration
(**Settings → Data Model → [collection] → Collection Configuration → PDF Template**). Every read
they trigger uses the signed-in user's permissions. Both record entries use the assigned template
and show no template picker; the assignment applies to every user, respecting permissions. They
offer their actions only for a collection an administrator turned on (`pdf_studio_enabled`) and
that has a valid template assignment; otherwise the buttons are disabled with a localized
explanation of what an administrator has to change:

- **Item actions** — add the optional **PDF Studio actions** alias presentation field to a
  record page for **Preview** and **Download PDF**. Preview renders the generated PDF in the
  dialog with a local PDF.js viewer: every page in one continuous scroll with selectable text,
  a thumbnail rail, and a floating dock with page navigation, zoom and a Page|Width fit switch,
  plus 90-degree rotation, text search, and download and new tab over the same blob; the server HTML
  preview route stays available to API clients. A PDF protected with a password is previewed
  unencrypted, **Download PDF** fetches the encrypted file, and there is no new-tab link. The interface declares no field options and
  writes nothing. Setup and removal are documented in [Item actions](docs/item-actions.md).
- **Collection sidebar** — the **PDF** section of the native collection sidebar downloads the
  selected records as one merged PDF or as a ZIP, using the collection's assigned template. It
  shows the selection count and what each action produces, and disables downloads above the hard
  ceiling of 100 records.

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

# Restate the collection's assigned template id (any other value is refused)
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices/42?template=7"
```

Every route renders with the template assigned to the collection in its configuration.
`?lang=es-MX` chooses the document language and the row of
[translated fields](docs/template-syntax.md#translations); without it the template's
`pdf_language` applies ([Usage](docs/usage.md#document-language)).

`?template=<id>` only restates that assignment: a matching id behaves like omitting it, and any
other value is `PDF_STUDIO_REQUEST_INVALID` (400). `output=merged` combines a multi-record
selection into one PDF; the default is a ZIP
of one PDF per record. The effective batch limit is `pdf_settings.batch_size` when set, otherwise
the hard ceiling of 100 (`MAX_BATCH_RECORDS`); `batch_size` can only lower that ceiling.
Installation seeds it as `10`. A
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
the stylesheet links and the `<body>` wrapper. A template that ships a full HTML document has
its `<html>`, `<head>` and `<body>` wrappers dropped and the remaining content flattened into that
wrapper.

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
| `{{ $customer.name }}` | Nested value, same scope; longer paths follow further relations. |
| `{{money $total "MXN"}}` | Format helpers `money`, `number`, `percent`, `date`, `datetime`; see [Format helpers](docs/template-syntax.md#format-helpers). |
| `{{logo}}` | Optional template logo in body, header or footer text; renders empty when no logo is configured. |
| `{{label $status}}`, `{{badge $status}}` | The text of a dropdown choice, plain or as a colored badge; see [labels and badges](docs/template-syntax.md#labels-and-badges). |
| `{{image $photo width=200}}` | A Directus Files image of a record field, or of a quoted file id; see [images](docs/template-syntax.md#images). |
| `{{#if $value}}shown{{else}}hidden{{/if}}` | Renders the first branch when the value is present and not empty; `{{else}}` is optional. |
| `{{#if $status == "paid" and $total > 0}}…{{/if}}` | Compares values (`== != > >= < <=`, `and`, `or`); see [Comparisons](docs/template-syntax.md#comparisons). |
| `{{#each $lines}}[{{ @item.product }}]{{/each}}` | Repeats the body per related item; `{{ @item.product }}` reads the current item. |
| `{{#each $lines where(active == true) sort(-amount, name)}}…{{/each}}` | Filters and sorts the rows; totals take `where` too. See [Filtering and sorting](docs/template-syntax.md#filtering-and-sorting). |
| `{{#each $tags}}{{ @item.tags_id.name }}{{/each}}` | Many-to-many: the target's field through the junction. |
| `{{#each $lines}}{{#each @item.taxes}}{{ @item.rate }}{{/each}}{{/each}}` | One nested loop; `@item` is the innermost item. |
| `<tbody>{{#each $lines padTo=4}}<tr>{{ @item.n }}</tr>{{blank}}<tr>-</tr>{{/each}}</tbody>` | Pads the loop: the `{{blank}}` branch renders `4 − items` times after the real rows. |

Full reference: [docs/template-syntax.md](docs/template-syntax.md).

## Agent skill for writing templates

[`skills/pdf-studio-templates/`](skills/pdf-studio-templates/SKILL.md) teaches an AI agent to write
PDF Studio templates from your collection's fields, with or without the Directus MCP server. It is
self-contained: to install it, copy the whole folder into your agent's skills directory.

## MCP server

PDF Studio has its own [Model Context Protocol](https://modelcontextprotocol.io) server at
`<PUBLIC_URL>/pdf-studio/mcp`. An assistant uses it to read the guide and your fields, check a draft
and look at pages of its real PDF. It saves nothing: that stays with Directus's MCP server, after
your OK. It is off until an administrator turns on **MCP server** in **PDF Studio Settings**, and
answers with the permissions of the user whose access token it receives
([usage](docs/usage.md#mcp-server)).

Replace `cms.example.com`, and keep the token in an environment variable (here `DIRECTUS_TOKEN`),
never in a committed file.

**Claude Code** ([docs](https://code.claude.com/docs/en/mcp)); in `.mcp.json`, or run
`claude mcp add --transport http pdf-studio <url> --header 'Authorization: Bearer ${DIRECTUS_TOKEN}'`:

```json
{
  "mcpServers": {
    "pdf-studio": {
      "type": "http",
      "url": "https://cms.example.com/pdf-studio/mcp",
      "headers": { "Authorization": "Bearer ${DIRECTUS_TOKEN}" }
    }
  }
}
```

**Cursor** ([docs](https://cursor.com/docs/mcp)); in `.cursor/mcp.json` or `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "pdf-studio": {
      "url": "https://cms.example.com/pdf-studio/mcp",
      "headers": { "Authorization": "Bearer ${env:DIRECTUS_TOKEN}" }
    }
  }
}
```

**VS Code with Copilot**
([docs](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)); in the workspace
`.mcp.json` or `~/.copilot/mcp-config.json`:

```json
{
  "mcpServers": {
    "pdf-studio": {
      "type": "http",
      "url": "https://cms.example.com/pdf-studio/mcp",
      "headers": { "Authorization": "Bearer ${DIRECTUS_TOKEN}" },
      "tools": ["*"]
    }
  }
}
```

**Any other client** that speaks Streamable HTTP needs the URL and that one header. The key names
and variable syntax differ between clients; a common shape is:

```json
{
  "mcpServers": {
    "pdf-studio": {
      "type": "http",
      "url": "https://cms.example.com/pdf-studio/mcp",
      "headers": { "Authorization": "Bearer <access token>" }
    }
  }
}
```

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
  of 100 records per request. `color_mode` `gray`, `cmyk` or `rgb` converts the whole document through
  the engine's convert-colors stage; `optimize` runs Gotenberg's lossless optimizer (never lowers
  image quality). Both are editable from the collection sidebar's PDF settings section; see
  [configuration](docs/configuration.md).

Details: [docs/configuration.md](docs/configuration.md).

## Permissions

| Who | Path | Needs |
| --- | --- | --- |
| Content editor | endpoint, item interface, collection sidebar | read on the record collection, `pdf_templates`, `pdf_themes`, and `directus_files` for the assigned template logo and printed images (read-only) |
| Operators who manage PDF settings | `pdf_settings` | read/update for the optional sidebar PDF settings only; generation needs no grant |
| Nobody | `directus_collections` template assignment | never granted: generation reads `directus_collections.pdf_studio_template_ref` as system; only an administrator edits it |

No content role is granted `directus_flows`, `directus_folders`, or any write grant on
`directus_files`: there is no Flow operation and nothing is uploaded. A template with a logo
needs read access to that `directus_files` file, because the logo is read under the requester's
accountability. Permission filters are license-gated, so granting read on `directus_flows`
exposes every flow on the instance, and a user who can read flows can trigger them.

Details: [docs/permissions.md](docs/permissions.md).

## Nothing is stored

The bundle is download-only: every document is built in memory and returned in the response. No
code path creates anything in `directus_files` or `directus_folders`, and no retention sweep
exists because there is nothing to clean up. Save the downloaded file yourself.

## Status and limitations

Not in this cycle:

- **No SVG images.** `{{image}}` and `{{logo}}` take raster files only.
- **No generation history.** Nothing is stored: a download is built on request and returned.

## Documentation

- [Installation](docs/installation.md) — compose host, build, mounts, upgrading, Marketplace trust, recovery
- [Configuration](docs/configuration.md) — settings, batch limit, themes, filenames
- [Permissions](docs/permissions.md) — roles, collections, schema initialization, theme references
- [Usage](docs/usage.md) — watermark and password, the endpoint, Studio actions and sidebar, template names, error codes
- [Template syntax](docs/template-syntax.md) — every supported form
- [Troubleshooting](docs/troubleshooting.md) — error codes, trace ids, recovery
- [Item actions](docs/item-actions.md) — optional alias field and collection sidebar, preview and download
- [Development](docs/development.md) — setup from a clone, architecture, data model, disposable E2E host

## Development

```sh
npm install
npm test                        # node --test test/
npm run typecheck               # npx tsc --noEmit
npm run build                   # dist/
npx directus-extension validate
PDF_STUDIO_E2E_DISPOSABLE=1 npm run test:e2e   # Playwright E2E; only against a throwaway host
```

`src/` and `test/` are the source of truth. `npm run dev` rebuilds on change; `npm run add`
scaffolds a new bundle entry. The Playwright suite covers native collection settings (including raw ID editing and clipboard), Studio opt-in, PDF.js preview, theme styles, merged/ZIP downloads, localized diagnostics, and zero Files/Folders mutations on a disposable host; run `npx playwright install chromium` once, then set `PDF_STUDIO_E2E_URL` (use `http://127.0.0.1:8055` for default Compose; an omitted URL falls back to `http://127.0.0.1:8066`), `PDF_STUDIO_E2E_EMAIL` and
`PDF_STUDIO_E2E_PASSWORD` before running it. The suite changes the host and refuses to run unless
`PDF_STUDIO_E2E_DISPOSABLE=1`; see [the disposable host steps](docs/development.md#disposable-e2e-host). `PDF_STUDIO_E2E_GOTENBERG_URL` overrides the
`http://gotenberg:3000` value used only when a fresh host has no `pdf_settings` row yet. See
[Development](docs/development.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Third-party code

The published build includes other packages' code; their licences are in
`dist/THIRD-PARTY-NOTICES.md`, written by the build.
