# Development

Setup and orientation for developers. The contribution workflow, verification gates, commit
style, theme presets and PDF.js packaging are in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Requirements

| Tool | Why |
| --- | --- |
| Node.js 26 | What the repository is developed with (`.tools-versions.toml` pins 26.13.1). |
| npm | The only lockfile is `package-lock.json`. |
| Docker with Compose | Only to run a local host and the E2E suite. |

`package.json` declares no `engines`. The tests import `src/*.ts` directly and rely on Node's
built-in type stripping (on by default from Node 22.18). On Node 22, `npm test`
(`node --test test/`) does not run the directory; pass the test files explicitly, as noted in
`.tools-versions.toml`.

## From clone to a running host

```sh
npm install
npm test
npm run build        # dist/app.js, dist/api.js
```

Create a `.env` file (git-ignored) with the three variables Compose requires, using your own
values:

| Variable | Value |
| --- | --- |
| `SECRET` | output of `openssl rand -hex 32` |
| `ADMIN_EMAIL` | an address on a normal domain, such as `admin@example.com` |
| `ADMIN_PASSWORD` | your choice |

```sh
docker compose up -d
docker compose logs -f directus   # wait for "[pdf-studio] schema ready"
```

Open `http://localhost:8055`, create a template in `pdf_templates` with a theme, then enable PDF
Studio on a collection and assign it ([Configuration](configuration.md#enable-pdf-studio-for-a-collection)).
Optional variables and mounts are in [Installation](installation.md).

## Development loop

- `npm run dev` rebuilds `dist/` on change, unminified. Compose mounts `dist/`, so run
  `docker compose restart directus` to load a rebuild. On Windows the watcher also needs
  `CHOKIDAR_USEPOLLING=true` on the Directus service, which the compose file does not set.
- `npm run link -- <directus-extensions-folder>` symlinks the bundle into a Directus instance
  that runs outside Compose.
- One test file: `node --test test/render/fixture.test.js`.
- Server diagnostics start with `[pdf-studio]` and go to the Directus API log
  (`docker compose logs directus`).

## Architecture

| Path | Role |
| --- | --- |
| `src/hook/` | Initializes the schema on startup, opens the readiness gate, guards theme deletion, drops the old template value when the PDF Template field is saved. |
| `src/endpoint/` | HTTP routes under `/pdf-studio`; a thin adapter over `src/generate/`. `mcp/` is the MCP server: `route.ts` (access checks), `server.ts` (official SDK, loaded on first use into `dist/api-chunks/`), one module per tool in `tools/`. Drafts run through `src/generate/draft.ts`; the build inlines `skills/pdf-studio-templates/` for `template_guide` (`extension.config.js`) copies PDFium's `pdfium.wasm` and its third-party notices into `dist/api-chunks/`, and empties that folder first. A preview draws its page with `src/generate/raster.ts`, loaded on demand; it imports nothing of the bundle, so the entry stays in `api.js`. |
| `src/generate/` | Template and theme loading, pipeline, one-record rendering and preview (`record.ts`), document composition, Gotenberg, ZIP, naming. |
| `src/render/` | Template syntax engine; no I/O. |
| `src/interface/`, `src/layout/` | Studio entries. The preview's viewer state (page, zoom, fit, search, rail, render and request tokens, teardown) is `interface/viewer.ts`, tested with a fake PDF engine; `interface.vue` binds it to the DOM. |
| `src/shared/` | Schema definition, i18n, validation, limits, error codes, readiness, the optimizer passes (`passes.ts`: names, columns, defaults, engine stage), the Studio download (`http/download.ts`) and toast (`notify.ts`). |

Boundary rules are in [.agents/rules/architecture.md](../.agents/rules/architecture.md).

```mermaid
flowchart TD
  subgraph Startup
    H[hook: app.after] --> S[initialize schema] --> R[readiness gate]
  end
  UI[interface and layout] -->|HTTP| E[endpoint /pdf-studio]
  CT -->|saves assignment| D[(Directus)]
  E -->|checks first| R
  E -->|document| P[generate]
  E -->|preview| L
  P --> L[load template and theme] --> RE[render]
  RE --> DOC[compose document and safety checks]
  DOC -->|PDF| G[Gotenberg]
  DOC -->|preview| HTML[HTML response]
  L --> D
  P -->|records| D
```

A document request: the endpoint checks readiness, reads settings and applies the batch limit,
loads the assigned template and theme, reads the records with the caller's permissions, renders
and composes every document, then converts them and returns a PDF or ZIP. A preview skips
settings and Gotenberg. Studio entries read collection metadata only to decide whether to offer
their actions.

## HTTP routes and limits

| Route | Parameters | Response |
| --- | --- | --- |
| `GET /pdf-studio/preview/:collection/:id` | `template`, `lang` | HTML |
| `GET /pdf-studio/document/:collection/:id` | `template`, `lang`, `output` (also `preview`) | PDF |
| `GET /pdf-studio/document/:collection` | `id` (repeated or comma separated), `template`, `lang`, `output` | PDF or ZIP |
| `GET /pdf-studio/languages/:collection` | `template` | JSON: the languages the Studio selector offers |
| `POST /pdf-studio/mcp` | JSON-RPC body | JSON: the [MCP server](usage.md#mcp-server) |

`output` is `zip` (default) or `merged`; the one-record route also takes `preview`, the
unencrypted copy the Studio dialog shows. Document responses of a template with a password
field carry `X-PDF-Studio-Protected: true` (merged selections are refused). `template` may only repeat the assigned id. The
`Directus-Locale` header selects `en-US` (default) or `es-MX`. Details and errors are in
[Usage](usage.md). The fixed limits are in `src/shared/limits.ts`:

| Limit | Value |
| --- | --- |
| Records per request | 100 (`pdf_settings.batch_size` can only lower it) |
| Conversions in flight per run | 4 |
| Conversions per process: running / queued | 6 / 32 |
| Merges per process: running / queued | 2 / 8 |
| Engine timeout ceiling | 3600 s |
| Converted PDFs held for a multi-record run | 128 MiB |
| Template logo | 512 KiB |
| Template image, after resizing | 4 MiB each, 16 MiB per document, 64 MiB per request |
| Image reads in flight per run | 4 |

Each engine PDF response is also capped at 64 MiB.

## Data model created at startup

Defined in `src/shared/schema/definition.ts`; initialization adds what is missing and writes
nothing when it finds a conflict.

| Collection | Contents |
| --- | --- |
| `pdf_templates` | `name`, `html`, `css`, `header_html`, `footer_html`, `pdf_watermark`, `pdf_password_field`, `pdf_password` (encrypted), `theme` (to `pdf_themes`), `logo` (to `directus_files`), `pdf_timezone`, and the accessibility settings including `pdf_tagged`, `pdf_bookmarks`, `pdf_language`, plus `archived` |
| `pdf_themes` | `name`, `description`, `css`; seeded with presets while empty |
| `pdf_settings` | Singleton: engine URL, filename prefix, batch size, timeout, color mode, optimizer, MCP switch (`mcp_enabled`) |
| `directus_collections` (added fields) | `pdf_studio_divider`, `pdf_studio_enabled`, `pdf_studio_template_ref` (the older `pdf_studio_template` column, where present, stays hidden) |

The owned collections group their form fields in `group-detail` sections, each opening with a
`presentation-notice`. A host that lacks a group gets it at startup, and that run moves the
group's fields into it, only those with no group (and sets the declared width where the width was
the default). Once the group exists, nothing is moved again. Deleting a group field brings it back
at the next start, with the fields it left ungrouped.

`pdf_templates` and `pdf_themes` use `archived` as their native archive field (values `true` /
`false`, app filter on); an installed host gets these settings only while the collection has no
archive field. A shipped default, choice list or missing placeholder or selector filter is
updated at startup; a customized one is kept.

The three owned collections also get `id`, audit and `sort` fields. Field labels and notes are
seeded in `directus_translations` for `es-MX` and `en-US`.

## Configuration

- Runtime settings: the [`pdf_settings` singleton](configuration.md#pdf_settings-singleton).
- Compose variables: [Installation](installation.md#install-as-a-mounted-extension).
- `PDF_STUDIO_FONTS_DIR`: font directory, default `fonts/` below the API working directory. The
  compose file does not pass it through.
- `PDF_STUDIO_E2E_*`: E2E suite only, see below.

## Document safety rules

Implemented in `src/generate/document.ts` and `src/generate/document-security.ts`; do not relax
them.

- `<script>` elements and inline `on*` handlers are removed.
- Embedded documents and foreign content (such as `<iframe>`, `<object>`, `<embed>`, `<svg>`) are
  refused.
- References that would make the engine fetch something are refused.
- Images in `data:` URIs are validated; PNG, JPEG, GIF, WEBP and AVIF only. The template logo is
  PNG or JPEG.
- A theme cannot define `@page`.
- Field values are escaped.
- The HTML preview is sent with a Content Security Policy that allows no scripts or forms.

The full statement is in [SECURITY.md](../SECURITY.md#documented-security-properties).

## Disposable E2E host

The suite changes settings, collections, users and rows. Never point it at an instance anyone
depends on. These steps use their own Compose project (`pdf-studio-e2e`), so its volumes are
separate from your development host, and port 8066, the suite's default. POSIX shell:

```sh
npm install
npm run build
npx playwright install chromium    # once per machine

export SECRET=$(openssl rand -hex 32)
export ADMIN_EMAIL=admin@example.com        # not a .test address
export ADMIN_PASSWORD='choose-a-password'
export DIRECTUS_PORT=8066 PUBLIC_URL=http://localhost:8066
docker compose -p pdf-studio-e2e up -d
docker compose -p pdf-studio-e2e logs -f directus   # wait for "schema ready", then Ctrl+C

export PDF_STUDIO_E2E_URL=http://127.0.0.1:8066
export PDF_STUDIO_E2E_EMAIL=$ADMIN_EMAIL
export PDF_STUDIO_E2E_PASSWORD=$ADMIN_PASSWORD
PDF_STUDIO_E2E_DISPOSABLE=1 npm run test:e2e

docker compose -p pdf-studio-e2e down -v   # deletes this project's volumes
```

## Extending

**Language.** Add the locale to `SUPPORTED_LOCALES` and its catalog to `CATALOGS` in
`src/shared/i18n/translate.ts`, write the catalog with every key in `messages.ts`, and add the
field labels and notes in `src/shared/schema/definition.ts`. Update the tests in `test/i18n/`,
which pin the locale list.

**Error code.** Touch each of these:

1. Its record in `ERROR_CODES`, `src/shared/errors.ts`: HTTP status, failure kind and
   administrator link, retry, and whether the message may be copied. The endpoint and
   Studio derive from it.
2. A factory, next to its callers' other factories (`src/shared/errors.ts`,
   `src/generate/diagnostics.ts` or `src/endpoint/diagnostics.ts`).
3. The message key in both catalogs, `src/shared/i18n/messages.ts`. The factory passes
   `wording(key, params)` to the error, never a locale.
   The endpoint renders it with `messageFor` in the locale of the request it answers.
4. The tables in [Troubleshooting](troubleshooting.md#error-codes) and [Usage](usage.md#failures).
5. The code's row in `test/shared/error-codes.test.js`, and tests for both messages.

**Theme preset.** See [Adding a theme preset](../CONTRIBUTING.md#adding-a-theme-preset).

**Font.** See [fonts/README.md](../fonts/README.md).

## Releases and versioning

The version is `0.1.0` in `package.json`. There is no release process: no changelog, release
script, CI workflow or git tag, and nothing is published to npm or the Marketplace. `files` in
`package.json` limits a package to `dist`.
