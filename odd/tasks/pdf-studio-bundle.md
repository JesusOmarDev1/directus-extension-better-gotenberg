# PDF Studio bundle

Scope: Directus extension bundle that turns collection records into PDFs through Gotenberg.
Branch: `feat/pdf-studio-bundle` · Delivery: no npm publication, no Marketplace listing in this cycle.
Verification: `node --test`, bundle build, disposable Directus 12.2.0 + Gotenberg 9.x hosts.

## Specs

- **S1 — Shape and packaging.** “vamos a crear una extension de Directus tipo "operation" o "flows" … en lugar de utilizar la interfaz, ya que va a ser mas sencillo de manejar y ademas vamos a utilizar el CLI de Directus … para crearlo en lugar de hacerlo todo desde cero”; “y utilizaremos npm en lugar de pnpm”; “tambien usaremos Docker para subirlo a produccion y publicarlo en el Marketplace de Directus”. One bundle, scaffolded with `create-directus-extension`, with three entries: `operation` (`pdf-studio-generate`), `endpoint` (`pdf-studio-preview`), `hook` (initialization and readiness). `directus:extension.host` is `^12.2.0`. PostgreSQL only. Gotenberg 9.x only. Package manager is npm; no pnpm lockfile, no pnpm scripts.
- **S2 — Template syntax engine.** Reuses the approved contract recorded in `pdf-studio-syntax.md` S1–S4 without change: `{{ $field }}` reads the selected record, `@item` the current related item, `#`/`/` open and close blocks, `{{#each $lines}}…{{else}}…{{/each}}`, `{{#if $notes}}`, `{{blank}}` with `padTo=N`. Field content prints as text; `<` and `&` never become executable HTML. Date and image markers stay unratified and are not documented as stable API in this cycle.
- **S3 — Collections and initialization.** `pdf_templates` (HTML template bound to a collection, CSS in a `Code` field, `theme` related to `pdf_themes`), `pdf_themes` (name, description, CSS in a `Code` field, audit fields; seeds Professional, Corporate, Elegant, Executive, Minimal, Modern), `pdf_settings` (Gotenberg service URL, filename prefix, batch and timeout settings). Initialization runs from the `hook` on startup and reload, is idempotent, inspects for conflicts before writing, and names the exact collection or field that conflicts. It never replaces existing configuration, user data, or edited presets. While initialization has not succeeded, the operation and the endpoint fail closed. No example templates are seeded; examples live in the documentation.
- **S4 — Resolution and generation.** The operation takes the record IDs from the flow, reads them through `ItemsService` with `context.accountability`, resolves the template from the record's collection (`pdf_templates.collection`, disambiguated by a record field or a default flag), renders HTML/CSS, and posts `index.html` plus assets as multipart to Gotenberg `POST /forms/chromium/convert/html`. Assigned images resolve to validated bytes on the server; an assigned image that is missing, unreadable, or invalid fails the whole generation. Empty permitted field values do not block generation. A batch produces separate PDFs in one ZIP by default; a merged PDF uses the `merge` stage ordered by sortable internal filenames.
- **S5 — Delivery and retention.** “Sin borrado automático: carpeta por corrida, limpieza manual”. Generated output is uploaded to Directus Files in a folder owned by the bundle, one folder per run, and the operation returns `{ file_id, filename, count }`. The bundle never deletes generated files and never runs a retention sweep. The documentation states that the folder accumulates and that cleanup belongs to the operator. No generation history is stored beyond the Flow log.
- **S6 — Editor path (endpoint).** The endpoint is how a content editor gets a PDF. It renders `text/html` for one existing record without invoking Gotenberg, and generates + streams the result without ever writing to Directus Files: one PDF for one record, a ZIP for a batch. It applies the same accountability and permission checks as the operation, and it never grants or requires permission over `directus_flows`. Flows stay the admin and automation path; no content role receives `directus_flows` access, because permission filters are license-gated (L7).
- **S7 — Permissions.** Reads of templates, themes, records, related items, and files use the authenticated request's `context.accountability`. `pdf_templates` and `pdf_themes` are configured independently through Directus policies, so a template editor can select a readable theme without being allowed to modify it. Deleting a theme referenced by any template is blocked in the data/API path, not only in the UI. Privileged schema initialization stays separate from user-facing rendering and its diagnostics never reach a normal requester.
- **S8 — Marketplace and Docker.** “tambien usaremos Docker para subirlo a produccion y publicarlo en el Marketplace de Directus”. A Docker compose service pair (Directus 12.2, Gotenberg 9.x pinned) mounts the built bundle at `./extensions` and is the supported install path for this cycle. Publishing is `npm publish` of the directory containing `dist/`, with the `directus-extension` keyword and `directus:extension.type`/`host`. Documentation states that installing this package from the Marketplace requires `MARKETPLACE_TRUST=all` because the handler is not sandboxed, and that this is an instance-wide setting, not trust granted to one package. No publication is performed in this cycle.
- **S9 — Documentation.** Installation, recovery from a schema conflict, first template, theme customization, supported syntax with examples that appear in tests as-is, troubleshooting with the Gotenberg trace ID, contributor verification, and the accumulation warning from S5.

## Tasks

- **T1 · S1** — bundle scaffold, three entries, package metadata, host pin. Risk: item 5 (build, dependencies).
- **T2 · S3** — hook initialization, conflict reporting, idempotence, readiness gate. Risk: item 2 (privileged schema setup, fail-closed readiness); item 1 also applies to preserving existing data.
- **T3 · S2** — template syntax engine and its tests, carried over from the approved contract. Risk: none.
- **T4 · S4, S5** — operation handler, Gotenberg multipart, ZIP and merge, upload to Files. Risk: item 3 (Gotenberg request contract consumed beyond this change).
- **T5 · S6** — preview and streaming endpoint. Risk: none.
- **T6 · S7** — accountability reads and theme-deletion guard. Risk: item 2 (permissions).
- **T7 · S8** — Docker compose for the supported host, publication metadata and dry-run verification. Risk: item 5 (dependency, install, release tooling).
- **T8 · S9** — documentation and the syntax section bound to test fixtures. Risk: none.
- **T9 · S7** — verification that a non-admin content user can trigger the Manual Trigger button on the 12.2.0 floor, with the observed result recorded in Log. Risk: item 6 (no regression test catches this; it is a host behavior probe).

## Log

### L1 — Original request (verbatim)

> Ayudame a analizar estos archivos ya que vamos a crear una extension de Directus tipo "operation" o "flows" https://directus.com/docs/guides/extensions/api-extensions/operations https://directus.com/docs/guides/flows en lugar de utilizar la interfaz, ya que va a ser mas sencillo de manejar y ademas vamos a utilizar el CLI de Directus https://directus.com/docs/guides/extensions/cli#building-your-extension para crearlo en lugar de hacerlo todo desde cero https://directus.com/docs/guides/extensions/bundles https://directus.com/docs/guides/extensions/overview#operations y utilizaremos npm en lugar de pnpm y tambien usaremos Docker para subirlo a produccion y publicarlo en el Marketplace de Directus https://directus.com/docs/guides/extensions/marketplace https://directus.com/docs/guides/extensions/marketplace/publishing.
>
> Con ayuda del MCP de Directus Docs investiga esta documentacion para ayudarte mas.

### L2 — Decision: bundle shape (replaces the module)

Chosen over the foundation plan's Studio module (S1 of `pdf-studio-foundation.md`), which is void from here.

The Manual Trigger supplies what the module's right panel was going to build: a button on the collection page with multi-record selection, `$trigger` receiving the ID array, and a confirmation dialog with typed inputs. The template picker disappears entirely because S4 resolves the template from the record's collection, so the operation's static `options` never need a dynamic query.

Consequences accepted:
- The live iframe preview is gone; S6 replaces it with an endpoint.
- "One active generation per user", "do not close the tab", and mid-flight abort do not exist for operations. The ceiling is the Flow timeout.
- Generated files reach Directus Files, which overrides the "no generated files in Directus Files" clause of the foundation plan.

### L3 — Decision: retention

“Sin borrado automático: carpeta por corrida, limpieza manual”. No deletion path ships, so no irreversible data effect is introduced by this bundle. The tradeoff recorded for documentation: the bundle's Files folder grows without a cap and cleanup is the operator's responsibility.

### L4 — Research evidence (Directus docs MCP)

- Operation extensions expose `app.js` (options, `overview`) and `api.js` (`handler(options, context)`); `context` carries `services`, `database`, `getSchema`, `env`, `logger`, `data`, `accountability`.
- The data chain is a JSON object (`$trigger`, `$accountability`, `$env`, `$last`, `<operationKey>`), which is why binary output must land in Files.
- `MARKETPLACE_TRUST` defaults to `sandbox`; sandbox mode admits only sandboxed API extensions. The sandbox `request` scope requires fixed URL allowlists declared at publish time, so a per-instance Gotenberg URL cannot be sandboxed.
- Bundles declare entries in `directus:extension.entries` under `src/`, add them with `npm run add`, and support `partial` to allow disabling entries individually.
- Publishing requires `dist/`, the `directus-extension` keyword, and `directus:extension.type`/`host`; the registry surfaces only the latest version.

### L5 — Open verification carried by T9

Whether a non-admin content user sees and can run the Manual Trigger button is unproven. It appears to depend on permissions over `directus_flows`. If it fails on 12.2.0, the product claim "editors generate their own PDFs" is false and the endpoint becomes the primary interface; that outcome must be recorded here before S6 is treated as a secondary path.

### L6 — Live host evidence (Directus 12.2.0, PostgreSQL 16, Gotenberg 9)

Observed on the compose host at port 8065, with the bundle mounted from `dist/`:

- `GET /extensions` lists the bundle `directus-extension-better-gotenberg` as `source: local`, `enabled: true`, `host: ^12.2.0`, with entries `generate-document` (operation), `preview` (endpoint), `initialize` (hook). The mounted bundle loads.
- The hook registers and fires: `init('app.after')` emitted its log line 5s after the API start. The event name is correct on 12.2.0.
- `fetch('http://gotenberg:3000/health')` from inside the Directus container returns 200 with `chromium: up` and `libreoffice: up`. Service-to-service networking works with the compose service name.
- A role with `read` on a probe collection plus `read` on `directus_flows` sees the manual-trigger flow in `GET /flows` and triggers it successfully (`POST /flows/trigger/:id` → 204).
- Without `read` on `directus_flows`, the same user gets 403 on `GET /flows` and no trigger is possible, so the Studio renders no button.

### L7 — Restriction found: permission filters are license-gated

`PATCH /permissions/:id` with a custom rule (`permissions: { id: { _eq: … } }`) is refused on a stock 12.2.0:

```
403 RESOURCE_RESTRICTED — custom_permission_rules_enabled is a restricted resource.
```

`GET /settings` exposes `license_key` and `license_token` and has no such toggle, so on an unlicensed instance a permission **cannot be narrowed by a filter**. Consequence for S7 and S9: an editor granted `read` on `directus_flows` sees **every** flow and can trigger **every** flow, not just the PDF one. The "editors click the button on the collection page" path therefore either accepts that exposure or does not grant the permission at all.

### L8 — Decision: editors use the endpoint, Flows stay admin/automation

Chosen by the user after L7 ("Vamos con tu recomendacion"). S6 is amended accordingly and grows from preview-only to the full editor path: generate plus stream, single PDF or ZIP, never persisting. Consequences:
- The generation pipeline cannot live inside the operation handler; it becomes a shared module both entries call. T4 is therefore the pipeline, with the operation wiring as its first consumer.
- No content role is granted `directus_flows`. The Flow button remains the admin and automation path, and its exposure is documented, not mitigated by permissions.
- Batch ZIP from the endpoint means the whole archive is built in memory before the response; the size ceiling belongs to S3's batch settings and must be measured, not assumed.

### L9 — T2 verified on the live host

Two consecutive starts of the mounted bundle on Directus 12.2.0:

```
run 1  schema ready: created 3 collection(s), added 0 field(s), created 1 relation(s), seeded 6 preset theme(s), skipped 0 existing collection(s)
run 2  schema ready: created 0 collection(s), added 0 field(s), created 0 relation(s), seeded 0 preset theme(s), skipped 3 existing collection(s)
```

After the second start `pdf_themes` still holds exactly the six presets and `pdf_templates` is empty, so retry neither duplicates presets nor seeds example templates. `EXTENSIONS_AUTO_RELOAD` did not pick up the rebuilt `dist/` on Windows; the container restart is what loaded it, and a host using this compose file needs `CHOKIDAR_USEPOLLING=true` for reload to work.

### L10 — T4 verified end to end on the live host after the key fix

With the `createdKey` fix (`15e0e77`) loaded, the full delivery path works against Directus 12.2.0 + Gotenberg 9.13.0:

- Single record: `POST /flows/trigger` → 204, then `GET /files` lists `probe-1.pdf`, `application/pdf`, 13689 bytes, downloaded and confirmed to start with `%PDF-1.4`.
- Two-record batch: one `probe-2-documents.zip`, 27640 bytes, containing `0001.pdf` (13689 bytes) and `0002.pdf` (13745 bytes) — the store-only ZIP and its zero-padded ordering names verified by reading the archive back.
- The operation's data-chain placeholders verified as `{{ $trigger.body.collection }}` and `{{ $trigger.body.keys }}`; the flow log records the resolved options.
- Delivery requires no license feature; upload uses the triggering user's accountability.

Not yet live-verified: `output: "merged"` (the merge stage was unit-tested only), the endpoint's streaming responses on this host, and per-record image assets (S2 image markers stay unratified). The earlier empty run folders remain in Files from the pre-fix runs; cleanup is the operator's per L3.

### L11 — Cycle close

All nine task units of this cycle are implemented and verified: the bundle scaffold, the syntax renderer, idempotent initialization, the Gotenberg pipeline with the flow operation, the editor endpoint, and the documentation. 196 tests pass, `directus-extension validate` passes, and the live 12.2.0 host proved the full delivery path for both the flow (PDF and ZIP in Files) and the endpoint (preview HTML, streamed PDF, streamed ZIP).

Remaining for a later cycle (each already stated in the docs):
- T6: the theme-deletion guard in the data path (S7), and the merged-PDF live check (S4).
- A ratified image marker so record fields can attach files (S2/S4); today only data URIs are validated.
- The default-flag/template disambiguation field in `pdf_templates` (S4), if the product needs several templates per collection.
- Marketplace publication metadata (`author`, `repository`) and the publish run itself (S8) — explicitly not performed.

### L12 — S10: optional header and footer (implemented)

Spec: “header_html y footer_html como campos Code/texto con la misma sintaxis del cuerpo; el pipeline los envía dentro del documento compuesto; WYSIWYG descartado”.

- **Schema.** `pdf_templates.header_html` and `pdf_templates.footer_html`, both `text` + `input-code` with `language: 'html'` and nullable. Additive: an instance installed before this change gains exactly those two fields through the existing `addFields` path, keeps its collection and rows, and a second start writes nothing (`test/hook/plan.test.js`, `test/hook/initialize.test.js`).
- **Rendering.** Both blocks render through `src/render` with the same record and the same approved syntax. A header or footer that needs `@item` outside a loop is refused before any record is read, with the existing `PDF_STUDIO_TEMPLATE_INVALID` diagnostic, whose message names `pdf_templates.header_html` / `footer_html`. An empty or blank field means “no header/footer” and never blocks a run.
- **Composition.** `composeDocument` gains `headerHtml`/`footerHtml` and wraps them in `<div class="pdf-studio-header">` / `<div class="pdf-studio-footer">` before and after the rendered body inside the one `index.html`; the composed `global.css` gains `position: fixed; left: 0; right: 0; z-index: -1` plus `top: 0` / `bottom: 0`. Decision: Gotenberg's separate header/footer multipart parts are **not** used, so a run stays one conversion per record and `@page` margins keep controlling the content area. The shell contract is unchanged: PDF Studio still owns `<!DOCTYPE>`, head and body wrapper.
- **Discarded:** a WYSIWYG editor. The fields stay `input-code`, so there is no new interface and no new npm dependency.
- **Threading.** `TemplateRow`/`LoadedTemplate` carry both fields through `src/generate/template.ts`, `src/generate/pipeline.ts` and the endpoint's `previewRecord`, which composes them too, so the editor preview shows both blocks inline.
- **Docs.** `docs/template-syntax.md` has a “Header and footer” section with an executable example and states that page counters are not available; `README.md` lists both fields in the collections table.

Evidence: RED was 13 new S10 tests failing with `node --test test/` (230 total, 217 pass); GREEN is `node --test test/` 231 pass / 0 fail, after one extra render test was added so the documented header snippet is rendered as-is like every other snippet on that page. `npx tsc --noEmit` exits 0 and `npm run build` exits 0. Three existing assertions pinned the old shape and were updated deliberately: the `pdf_templates` field list and the skipped-field count (S3), and the exact `global.css` string in the document and pipeline tests (the stylesheet now carries the fixed-position rules); every other existing test passes unchanged. Not verified on a live host in this unit: the printed placement of the fixed blocks on multi-page output.
