# Architecture rules

The module boundaries below are rules, not descriptions. A change that needs one of them broken
is a design change: state it, with its reason, to the reviewer before writing the code.

## `src/render/` — the syntax engine, pure

`renderTemplate` / `validateTemplate` turn a template string plus a record into HTML. That is
all it may do.

- **Never import Directus** (`@directus/*`), **never import a `node:` built-in**, **never do
  I/O** — no filesystem, no fetch, no clock, no logger. Today the only import that leaves the
  directory is `PdfStudioError` from [`src/shared/errors.ts`](../../src/shared/errors.ts), which is
  itself dependency free. The one package it imports is `bignumber.js` (`decimal.ts`), pure
  computation for the exact decimals of conditions and calculations. Keep it that way.
- **No knowledge of the rest of the bundle.** No settings, no themes, no collections, no
  diagnostics beyond its own `TemplateError` / `TEMPLATE_SYNTAX` / `TEMPLATE_VALUE`. Those
  renderer codes are internal: [`src/generate/template.ts`](../../src/generate/template.ts) wraps a
  `TemplateError` into `PDF_STUDIO_TEMPLATE_INVALID`, which is the code a caller sees. Do not
  teach the renderer about statuses, locales or responses.
- **The syntax contract is closed.** The forms in [`docs/template-syntax.md`](../../docs/template-syntax.md)
  are the whole syntax; every one of them is rendered by a test, and the complete example on that
  page is byte-for-byte the `TEMPLATE` constant in [`test/render/fixture.test.js`](../../test/render/fixture.test.js).
  Adding a form means adding the test and the doc together.
- **Images are passed in.** The renderer reads no file: `RenderOptions.image` answers the data URI
  of each evaluated `{{image}}` marker, and `src/generate/images.ts` renders once to collect them,
  loads them, then renders again.
- **Escaping is not optional.** Field content prints as text; `<` and `&` never become executable
  markup.

## `src/generate/` — the pipeline, and the only place that talks to anything

Everything that reads a record, loads a template or theme, composes a document, calls the engine
or names a file lives here. The endpoint is its only caller; the item interface and the collection
sidebar reach the endpoint over HTTP, so the behaviour cannot drift between them.

- **The only module that contacts Gotenberg or Directus services.** It does so through ports
  (`DataPort`, `HttpPort`, `FsPort`, the fonts source) declared next to the code that needs them.
  A new external dependency is a new port plus a fake, never a direct import.
- **Platform adapters stay separate.** `node:fs` lives in `fonts-node.ts`, the socket lives in
  `http.ts`, PDFium and PNG encoding in `raster.ts` and `pdfium-wasm.ts` (loaded on demand), the
  host context is narrowed in `directus.ts`. The pipeline itself must stay free of
  `node:` imports and of `@directus/*` so it can be driven entirely by fakes in tests.
- **Schema access is per request.** `getSchema()` is resolved once per request and shared, never
  cached across requests.

### The accountability rule lives only here

`src/generate/accountable.ts` is the one place that decides what is read as whom, and it is the
only place allowed to make that decision.

- **Configuration is read as system** — `pdf_settings` (administrator-owned operational
  configuration, never granted to a content role) and the collection's template assignment
  (`directus_collections.pdf_studio_template_ref`). A template's `pdf_password_field` and
  `pdf_watermark` are also read as system, only after the requester has read that template.
  `accountable.ts` documents all of them.
- **User data is read with the requester's accountability** — records (including related items),
  the assigned template and its theme. No fallback to a system read, ever: an absent identity is
  refused, and an empty result is "not readable", not "empty record".
- **Do not add another privileged read.** A feature that seems to need one needs a design
  decision, agreed with the reviewer, first.
- **There is no files port.** The bundle never writes to `directus_files` or `directus_folders`;
  a generation's output leaves as the response.

The exceptions that already exist are named in [SECURITY.md](../../SECURITY.md): the schema
initialization pass, and the theme-deletion guard's read of `pdf_templates` (privileged on
purpose, so refusing a delete never depends on the caller's grants). The assignment read above is
configuration, never a fallback for an unreadable user template.

## Entries — thin adapters only

`src/endpoint/` and `src/hook/` are the bundle's API entries, and `src/interface/` and
`src/layout/` are its app entries, together with `src/mcp-guide/`. Each is an adapter between the
host signal and the shared code.

- **No business logic in an entry.** An entry parses the host's input shape, builds ports from
  the host context, calls shared code and maps the result back. Behaviour lives in a tested
  module next to it (`handler.ts`, `theme-guard.ts`) or in `src/generate/`.
- **Wiring is the entry's job.** Production ports are created in the entry (`createHttpPort()`,
  `createFontsSource()`), and each is overridable so a test never opens a socket or reads the
  operator's disk. A default that a test must fake is injected, not imported deep inside.
- **No business logic in an app entry.** The item interface and the collection sidebar call the
  endpoint through the host's authenticated API client and show its localized error message; they
  leave generation and readiness checks to the endpoint. Both read collection metadata for UI
  availability. The optional **PDF settings**
  panel reads and updates `pdf_settings`, using the signed-in user's client.
- **The host signature is the only host coupling.** `defineEndpoint` / `defineHook` and
  `defineInterface` / `defineLayout` and their `context` stay at the edge; cast the context into
  the narrow local type the entry needs, as the existing entries do.
- **A closed readiness gate is checked first**, before any read, in the endpoint. The item
  interface and the collection sidebar surface the readiness error from the endpoint response
  instead.

## `src/shared/` — cross-cutting state, dependency light

`src/shared/` holds what more than one module needs and what has to have exactly one shape.

- **The readiness gate** (`readiness.ts`) lives on `globalThis` under a registered symbol, so one
  API process has one gate even if the bundler splits the entries into separate chunks. It starts
  closed. Do not move it into a module-local variable, and do not open it from anywhere but a
  completed initialization pass.
- **The i18n catalog** (`i18n/`) ships with the bundle: two locales (`en-US`, `es-MX`), `en-US`
  as the source of truth for the key set and the fallback, named `{param}` interpolation, and no
  host translation loading. A locale is typed from the English catalog, so it cannot silently
  omit a message.
- **Valibot schemas** (`validation.ts`) validate at the boundaries only: settings and the payload
  this bundle sends to the engine. Nothing is coerced, and the library's own error text never
  reaches a response or a Studio message.
- **The hard batch ceiling** (`limits.ts`, `MAX_BATCH_RECORDS = 100`) is shared by settings
  validation and the app entries, so the API and the UI state the same number. `batch_size` may
  only lower it, never raise it.
- **The schema definition** (`schema/`) is the single description of the three collections, the
  bundle's part of `directus_collections` (the divider, opt-in and template assignment), the seed presets and the
  relation, consumed by both the planner and the applier. Never describe the
  same collection in two places; the planner is what keeps initialization idempotent and
  inspect-before-write.
- **Dependency light.** No `node:` import and no `@directus/*` import, including in
  `schema/directus.ts`, which narrows the host context into a locally declared `SchemaPort`
  instead of depending on `@directus/types`. `src/shared/` must not import from `src/generate/`,
  `src/endpoint/` or `src/render/`, which would make the dependency direction circular (today it
  imports nothing outside itself; `src/generate/` and `src/render/` import from it).

## Diagnostics

Diagnostics are the product surface a user reads, so they are part of the contract.

- **Never interpolate user data.** A message names the record, the field, the template, the
  setting or the collection to fix. It never prints a field value, a record body, a settings value
  or any part of the engine payload.
- **English technical parts stay English on purpose**: `[pdf-studio]` log lines, the schema
  conflict detail, engine-supplied status and trace id, renderer causes, and setting field paths. Requester-facing wording comes from the catalog.
- **`PDF_STUDIO_INTERNAL_ERROR` is generic by design.** An unexpected error's text may quote a
  connection string or a field value; it is logged, never returned.

### Every new error gets all four parts

1. A **stable `PDF_STUDIO_*` code** from a factory in [`src/shared/errors.ts`](../../src/shared/errors.ts)
   — a plain `PdfStudioError` subclass, not `@directus/errors`, because that import would become an
   external runtime dependency.
2. A **record** in `ERROR_CODES` in [`src/shared/errors.ts`](../../src/shared/errors.ts): status,
   Studio kind, admin target, retry and whether its message may be copied. The endpoint and the
   Studio derive from it.
3. **Both locale messages**, when the text is requester-facing — a key in `enUS` and the same key
   in `esMX`, added through the `wording()` call site, not a literal in the message factory.
4. A **row in [`docs/troubleshooting.md`](../../docs/troubleshooting.md)** with the endpoint status,
   the meaning and what to do.

A code that exists in only some of those places is an unfinished change.
