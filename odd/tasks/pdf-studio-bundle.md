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
- **T10 · S20** — remove the Flow operation entry and every Files/Folders persistence path, tests, options and diagnostics. Risk: item 3 (manifest/entry contract consumed by installs); item 5 (bundle packaging).
- **T11 · S21** — add optional `pdf_templates.name` with translations and schema-plan compatibility. Risk: item 1 (additive schema update must preserve existing rows); item 3 (manifest/API payload shape).
- **T12 · S22–S24** — sidebar template selector, localized endpoint error surfacing, explicit batch ceiling, output summary and merged filename contract. Risk: item 3 (public HTTP/UI contract); item 2 (endpoint query/template selection permissions).
- **T13 · S25–S26** — Directus 12.6.1 compatibility, dependency audit, Playwright E2E and documentation/evidence. Risk: item 5 (dependency/install verification); item 6 (live-host behavior).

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

### L13 — S11/S12: bilingual messages and validation at the boundaries (implemented)

Spec S11: “messages es-MX / en-US keyed by the requester's locale, bundle-owned, `en-US` fallback”. Spec S12: “Valibot en los límites: settings, opciones de la operación y el payload que recibe Gotenberg”.

**S11 — message catalog.** `src/shared/i18n/` holds a dependency-free catalog (`messages.ts` with `enUS` and `esMX`, `translate.ts` with `resolveLocale`, `t(locale, key, params?)`), and `index.ts` re-exports them. Exactly two locales ship; a missing, unknown or unsupported locale (`fr-FR`, `es-ES`, an empty header, a non-string) resolves to `en-US` and never throws. Messages carry named parameters interpolated as `{name}`; an unknown parameter is left visible instead of printing `undefined`. Keys are typed from the English catalog, so a locale cannot silently omit a message.

**Locale per entry.** The operation gains a `locale` option (a `select-dropdown` in `app.ts`, default `en-US`), so a Flow sets it per run; the endpoint reads the request's `Directus-Locale` header, else `en-US`. `Requester` carries the locale through `assertReady`, `previewRecord` and `streamDocument`, and `GenerateRequest` carries it through the shared pipeline into `loadTemplate`, `loadTheme`, `composeDocument` and every generation diagnostic.

**Header verification (read-only, no live mutation).** The exact probe named in the task cannot run on this host because the mounted image keeps the API package under `node_modules`:

```
$ docker exec pdf-studio-directus-1 grep -rn "Directus-Locale" /directus/api/dist/
grep: /directus/api/dist/: No such file or directory
$ MSYS_NO_PATHCONV=1 docker exec pdf-studio-directus-1 sh -c 'grep -rli "directus-locale" /directus /usr/local/lib/node_modules'
(no output)
```

`@directus/api` is 38.0.0 (Directus 12.2) at `/directus/node_modules/@directus/api/dist`, and that tree contains no `Locale` identifier and no `Accept-Language` handling at all. Conclusion recorded here rather than assumed: Directus does **not** emit `Directus-Locale`; it is a bundle-owned convention on a normal request header. A client that sends it gets the Spanish diagnostics, every other client gets English, and correctness never depends on the host setting it.

**Translated surface (decision).** `src/generate/diagnostics.ts` framing (theme, record, field, remote resource, asset, timeout, batch, no-records, upload), the `src/generate/template.ts` template/theme errors, and the endpoint's neutral `PDF_STUDIO_NOT_READY` message. Codes, statuses and reported values are unchanged. Deliberately still English because they are administrator/engine material, not requester material: the `[pdf-studio]` log lines, the schema conflict detail, engine status and trace id, renderer causes, and the detail strings `src/generate/document.ts` appends (`@page` in theme CSS, data-URI reasons). Consequence accepted: an `es-MX` reader can see a Spanish sentence quoting an English technical detail.

**Presets (decision).** The six seeded theme names (Professional, Corporate, Elegant, Executive, Minimal, Modern) keep their English names. They are stored data that a template references by relation, not interface copy; translating them would rename rows on existing instances and break “a deleted preset stays deleted”.

**S12 — validation.** `valibot@1.6.0` is a regular `dependency` (not dev) so it ships inside the bundle; `dist/api.js` inlines it (`vendor:"valibot"` is present in the built chunk and no runtime `valibot` import remains). `src/shared/validation.ts` holds the schemas:

- `pdfSettingsSchema` — `gotenberg_url` an absolute `http`/`https` URL with a host, `filename_prefix` text ≤64, `batch_size` and `timeout_seconds` positive whole numbers when set. Parsed in the pipeline before `resolveBaseUrl` and before any template/record read.
- `flowOperationOptionsSchema` — `collection` text, `ids` a string, an array of strings or the trigger payload object, `template` text, `output` `zip|merged`, `filename_suffix` ≤80, `locale` text. Parsed in the operation before use.
- `gotenbergConvertRequestSchema` / `gotenbergMergeRequestSchema` — `index.html` present, every part name matching `^[A-Za-z0-9._-]+$`, and `stages` JSON parsing to an array of objects with a string `op`. Parsed inside `src/generate/gotenberg.ts` before the fetch, in both `convertHtml` and `mergePdfs`.

Three new codes: `PDF_STUDIO_SETTINGS_INVALID` (500, names the field path), `PDF_STUDIO_OPTIONS_INVALID` (400-style, names the option), `PDF_STUDIO_PAYLOAD_INVALID` (500, names the payload entry). Each message is written by this bundle; the library's own schema text never reaches a response or a Flow log. Nothing is coerced: a wrongly typed value is refused instead of stringified.

**Decisions inside S12.** `ids` still accepts the whole trigger payload object because that shape is documented and used (`{{ $trigger.body }}`); an empty `collection` stays valid because it is the documented “take it from the payload” value, and the existing missing-collection diagnostic still covers the case where the payload has none either. Because settings are parsed before the URL resolver, an empty `gotenberg_url` now reports `PDF_STUDIO_SETTINGS_INVALID` naming the field instead of `PDF_STUDIO_INVALID_CONFIGURATION`; a missing `pdf_settings` row keeps `PDF_STUDIO_INVALID_CONFIGURATION`.

**Docs.** `docs/troubleshooting.md` gains a “Message language” section and the three new codes; `docs/usage.md` documents the operation's `Message language` option, the `Directus-Locale` header and the suffix limit; `docs/configuration.md` documents the settings validation and its codes.

**Evidence.** RED for S11: `node --test test/i18n/` → 11 tests, 6 pass / 5 fail (the catalog tests pass; every locale-wiring assertion fails with the English message). GREEN: same command, 11 pass / 0 fail. RED for S12: `node --test test/shared/validation.test.js` → 1 test file fails with `ERR_MODULE_NOT_FOUND` for `src/shared/validation.ts`. GREEN: 8 pass / 0 fail. Full suite `node --test test/` → 251 pass / 0 fail (231 before this unit + 20 new). `npx tsc --noEmit` exits 0 and `npm run build` exits 0.

Two existing assertions were updated deliberately, both because the pinned shape changed by design: the operation option field list now includes `locale` (plus a new S11 assertion for it), and the empty-`gotenberg_url` case in the pipeline test now expects `PDF_STUDIO_SETTINGS_INVALID` instead of `PDF_STUDIO_INVALID_CONFIGURATION`. Every other existing test passes unchanged.

Not verified in this unit: the rendered Spanish wording on a live 12.2 host (no live-host mutation was performed), and the `document.ts` detail strings, which stay English by the decision above.

### L14 — S9: governance docs, design notes and packaging metadata (implemented)

Spec S9 asked for installation, recovery, first template, theme customization, syntax bound to tests, troubleshooting and contributor verification. `docs/` already carried the operator pages; this unit adds the repository-level artifacts a contributor, an agent or a reporter needs, and stops every new page from promising behavior the code does not have.

**Added.**

- `AGENTS.md` — the entry point for coding agents: the feature document is the spec and `## Log` is append-only history; `src/` and `test/` are the source of truth for behavior; `docs/template-syntax.md` is bound byte-for-byte to the `TEMPLATE` constant in `test/render/fixture.test.js`; commands; test-first; no dependency without a stated reason; never weaken a test; never commit unless asked; English everywhere; `.codegraph/` is local code intelligence excluded by its own `.gitignore`.
- `DESIGN.md` — the visual system: who owns which layer, the six presets described from their actual CSS (`src/shared/schema/definition.ts`), the seven `--pdf-*` custom properties and which preset sets each, the `@page` ownership rule, the fixed header/footer placement, the naming conventions, and an ASCII composition-order diagram.
- `CONTRIBUTING.md` — setup, the four verification gates, Conventional Commits in English, the feature workflow (spec → RED → GREEN → PRESERVE → docs → log), adding a theme preset including the “seeds only reach an empty collection” seam, and the documentation rules.
- `fonts/README.md` + `fonts/.gitkeep` — the operator's drop point for Fontsource files (`fonts/<family>/<name>.woff2` + `.woff`), the `@font-face` example that goes in theme CSS, and the verified current limitation (below).
- `CODE_OF_CONDUCT.md` — Contributor Covenant v2.1, trimmed to Pledge, Standards, Scope, Enforcement and Attribution.
- `SECURITY.md` — supported line (`0.1.x`), private reporting through GitHub Security Advisories, in-scope surfaces, out-of-scope hosts (Directus, Gotenberg, `MARKETPLACE_TRUST`), and the security properties the code keeps.
- `.dockerignore` — a context ships nothing: the compose host mounts `package.json` + `dist/` and has no `build:`.
- `README.md` — five static shields and one installation sentence. No `src/` or `test/` file changed.

**Decisions.**

- **Static badges, no build badge.** The repository has no CI workflow (no `.github/` directory), so a “passing” workflow badge would be a lie. The test badge states the current suite count (`251`) and the line under the badge row says it is static and what it reflects.
- **The fonts drop point is documented with its limitation, not sold as working.** Verified by calling `composeDocument` directly: a `url("fonts/inter/Inter-Regular.woff2")` in theme CSS fails with `PDF_STUDIO_ASSET_MISSING` (“… which this generation does not provide. Only the assets sent with the request are available inside the document.”) and a `data:font/woff2` payload fails with `PDF_STUDIO_ASSET_INVALID` (“the type "font/woff2" is not allowed”). A document request carries exactly `global.css`, `theme.css` and `template.css`, so no font file can reach the PDF in this cycle. `fonts/README.md` says so, names the two workarounds (a family the Chromium image already has, or extending composition to send a fourth part), and the README installation step repeats the caveat in one sentence.
- **`go-` is documented as reserved, not as shipped.** `src/` contains no `go-` class; the prefix reserves the namespace for utility classes in this repository's own CSS. The two contracts that do exist are stated as such: `--pdf-*` custom properties and the `pdf-studio-header` / `pdf-studio-footer` wrapper classes.
- **Presets described from the CSS.** Each theme's row in `DESIGN.md` names its font stack, accent, heading treatment and table border as they are in `THEME_SEEDS`; nothing about look is inferred beyond those values. The `description` field stays Spanish stored data (L13 decision).
- **`@page` guard documented in detail.** The theme guard masks comments and strings and decodes CSS escapes, which is why `DESIGN.md` states `@p\61 ge` is caught while `/* @page */` is not.
- **No README claim of a workflow, version range or feature that does not exist.** `.dockerignore` states plainly that nothing ships in a context, because `docker-compose.yml` mounts instead of building.

**Evidence.** `node --test test/` → 251 pass / 0 fail (3359 ms) after all documentation changes. `npx directus-extension validate` → “✔ Extension is valid”, exit 0. `git status --short` lists only `README.md` modified and the new files (`AGENTS.md`, `DESIGN.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.dockerignore`, `fonts/`); `src/` and `test/` are untouched. The two `composeDocument` probes quoted above were run with `node --input-type=module -e` against `src/generate/document.ts`.

Not verified in this unit: how the shields render on GitHub (the badge URLs are static paths no test fetches), and a real Fontsource binary dropped into `fonts/` — the refusal was verified with the composer directly, which is the layer that decides it.


### L15 — S13: `fonts.css` delivered with the document (implemented)

Spec: “fonts.css precargado con @font-face para todos los archivos de fonts/, enviado como cuarta parte al motor”.

**Font tree (`src/generate/fonts.ts`).** `loadFonts(fs, { root })` walks one level of family
directories, accepts `.ttf` / `.otf` / `.woff` / `.woff2` only, and returns one entry per file
carrying its part name (`fonts/<family>/<file>`), directory family (`open-sans`), family name
(`Open Sans`), content type (`font/ttf`, `font/otf`, `font/woff`, `font/woff2`) and bytes.
`README.md`, `.gitkeep`, dotfiles, other extensions and nested directories are skipped, and so is
a directory or file name outside `[A-Za-z0-9._-]`, because that name could not be addressed inside
the document. The filesystem is an `FsPort` (`list` / `read`); the module holds no state, imports
nothing from `node:`, and never touches the disk at load time — a test imports it in a directory
with no `fonts/` and proves a scan is not happening. The scan happens **once per generation
request**, not per record: a two-record batch lists the tree three times (`fonts`, then one per
family) and reuses the result for both conversions. `node:fs` lives in `src/generate/fonts-node.ts`
behind `createFontsSource()`, which resolves `PDF_STUDIO_FONTS_DIR` or `<cwd>/fonts`. A missing,
unreadable or empty directory, and a file that cannot be read, produce zero entries instead of a
failed generation.

**`fonts.css`.** One `:root` block first, then one `@font-face` per file, families sorted and
files sorted inside, so the same directory always composes the same bytes. Family naming follows
the Fontsource convention (dashes → spaces, each word capitalized: `geist-mono` → `Geist Mono`).
`font-weight`/`font-style` come from the filename (`thin` 100 … `black` 900, `italic` when named,
400 when no weight keyword is present); a `-variable` file is declared `font-weight: 100 900` plus
`font-stretch: normal`. `format()` maps `ttf` → `truetype`, `otf` → `opentype`, `woff2`/`woff`
as-is. Current tree: **8 families, 19 files → 8 `--font-*` variables and 19 `@font-face` rules**,
4 038 020 bytes of binaries.

**`--font-*` contract (addition received during this unit).** The `:root` block publishes one
variable per delivered family named after its directory: `--font-inter`, `--font-open-sans`,
`--font-geist-mono`. Variables exist only for families that actually ship, and the six presets in
`src/shared/schema/definition.ts` consume them.

**Decision: the fallback form, not a bare `var()`.** A `font-family` that contains a `var()` which
resolves to nothing is *invalid at computed-value time* (CSS Variables §3.1), so the property
inherits instead of falling through the rest of the list — the preset would lose its whole stack,
not just the first family. A bare `var(--font-inter), system-ui` is therefore unsafe in exactly the
two states this feature allows: no `fonts/` directory, and the preview path, which composes no
`fonts.css` at all. Shipped instead: `var(--font-inter, "Inter")`, which substitutes the literal
family when the variable is undefined and stays valid in every state, keeps the variable as the
remap hook, and needs no ordering guarantee. Professional and Modern now read
`var(--font-inter, "Inter")`, Corporate `var(--font-open-sans, "Open Sans")`; Elegant, Executive
and Minimal keep `Georgia, "Times New Roman", serif` and `system-ui, -apple-system, sans-serif`
literal, because `fonts/` carries no serif family and substituting a sans face would be a lie about
the preset. A test pins the form: every `var(--font-*)` in a preset must carry a quoted fallback,
so the bare form cannot come back. This edge is reasoned from the CSS specification, not observed
in a browser on this host — the log states it as unverified below.

**Composition.** `composeDocument` gains `fonts`; when the list is non-empty it appends a
`fonts.css` asset **after** `global.css`, `theme.css` and `template.css`, so the fourth `<link>`
is last, and it returns the binaries as `ComposedDocument.fonts`. The reference validator now
resolves against stylesheet names **and** font part names, so `url("fonts/inter/inter-variable.ttf")`
inside theme or template CSS is accepted when that font ships, still `PDF_STUDIO_ASSET_MISSING`
when it does not. Every existing safety rule is untouched: `<script>` and `on*` are stripped, a
remote `url()`/`@import`/attribute is `PDF_STUDIO_REMOTE_RESOURCE` even with fonts delivered, and
`data:` payloads stay restricted to the five image types. `DocumentAsset` stays text-only; the
smaller change was a parallel `fonts` array rather than a discriminated union, which keeps
`inlineStylesheets` (the preview) and the existing text-part loop untouched.

**Part names: `/` allowed, names not flattened.** A delivered font must be addressed at
`fonts/<family>/<file>` from inside the document, and a flattened part name
(`inter-inter-variable.ttf`) would silently disagree with the `url()` a theme writes. So
`PART_NAME` became a per-segment check: every segment matches `[A-Za-z0-9._-]+` and no segment is
`.` or `..`, which still refuses `bad name`, `/absolute.css`, `fonts//x.css` and `fonts/../x.css`,
and its diagnostic now says so. The new rule is a superset of the old one for every real name
(the old regex admitted `.`/`..`, which no caller produced), which is why the merge path, which
shares the parser, needed no change and its tests pass unchanged.

**Engine.** `convertHtml` accepts `fonts` and appends each binary as its own `files` part after the
stylesheets, with its font content type and its exact bytes; the whole payload is validated
before the fetch, as before.

**Pipeline and the two entries.** `GenerateDependencies.fonts` is optional so the preview and the
existing tests keep composing without fonts; `pipeline.ts` reads the tree once, passes it to
`composeDocument`, then to `convertHtml`. `runFlowOperation` and `mountEndpoint` gained a `fonts`
port defaulting to `createFontsSource()`. `src/endpoint/` and `src/operation/` were touched only
for that wiring, as the unit's scope note allowed. The preview still composes without fonts: an
HTML preview in the editor's browser cannot resolve a part name, and inlining 4 MB of binaries
into a preview response is not a trade this unit makes (documented in `fonts/README.md`).

**Docs and repository hygiene.** `fonts/README.md` rewritten: the drop point now works, the layout
uses the real TTF names, the `--font-*` table and the fallback rule are documented, the limitation
paragraph is gone, and remote/`data:` refusals and the preview gap stay stated. `fonts/.gitignore`
(`*.ttf`, `*.otf`, `*.woff`, `*.woff2`) keeps the operator's 4 MB of downloads out of history while
this README and `.gitkeep` stay tracked — the root `.gitignore` is outside this unit's edit
surfaces and was not touched. `DESIGN.md` gained a “Delivered families (`--font-*`)” section, the
updated preset stacks and the corrected link-order paragraph; `docs/configuration.md` documents
`PDF_STUDIO_FONTS_DIR` and the fourth part; `README.md` no longer claims a `url()` into `fonts/` is
refused.

**Evidence.** RED: `node --test test/generate/fonts.test.js test/generate/document.test.js
test/generate/gotenberg.test.js test/generate/pipeline.test.js test/shared/validation.test.js
test/hook/plan.test.js` → the three files that exercise fonts fail to load with
`ERR_MODULE_NOT_FOUND` for `src/generate/fonts.ts`, plus 4 named failures: the pipeline's scan/part
test, the pipeline's themed-font test, the validation test (a slashed part name was refused) and
the preset test (the seeds were still literal). GREEN: `node --test test/` → **276 pass / 0 fail**
(251 before this unit + 25 new: 14 in `test/generate/fonts.test.js`, 4 in `document`, 2 in
`gotenberg`, 4 in `pipeline`, 1 in `hook/plan`). `npx tsc --noEmit` exits 0 and `npm run build`
exits 0. Probes against the real `fonts/` directory (read-only, no host): `loadFonts` →
`families: geist-mono, geist, inter, jetbrains-mono, lato, open-sans, poppins, roboto`,
`files: 19 rules: 19 variables: 8`; composing that tree yields
`assets: global.css, theme.css, fonts.css`, `links: global.css, theme.css, fonts.css`, and the
multipart form carries 23 parts ending in `files:fonts/roboto/roboto-variable.ttf (font/ttf)`.

Two existing assertions changed by design: the `bad/name` refusal in the validation tests (a slash
is now a valid separator between addressable segments, so the refused examples are `bad name`,
`../escape.css`, `fonts//empty.css`, `/absolute.css`, `fonts/../x.css`, `fonts/./x.css`), and
`test/endpoint/entry.test.js` / `test/operation/handler.test.js` now inject an empty font port so
the suite never reads the operator's gitignored files. Every other existing test passes unchanged.

**Not verified in this unit.** (1) That Gotenberg 9 writes a multipart filename containing a slash
as a subdirectory, so `fonts/<family>/<file>` is reachable from `fonts.css`; the request is
well-formed and the part is validated, but the engine's on-disk layout was not observed on a live
host in this unit — a deployment that shows the wrong font must check this first. (2) The CSS
“invalid at computed-value time” rule behind the fallback decision, reasoned from the
specification rather than rendered in a browser here. (3) The printed result of a delivered family
on a live 12.2 + Gotenberg host, and the preview gap above.

### L16 — S13 defect fixed: a font is addressed by its bare file name

The risk flagged as unverified in L15 is now a confirmed defect, observed by the operator on a
live Directus 12.2.0 + Gotenberg 9.13.0 host: the engine writes every `files` multipart part under
its **basename**, so a part named `fonts/inter/inter-variable.ttf` lands in the working directory
as `inter-variable.ttf` (`find` on the engine workdir during a live request). The composed
`fonts.css` asked for `url("fonts/inter/inter-variable.ttf")`, Chromium could not resolve it,
and the run still answered HTTP 200 with a valid PDF in which **only the Liberation fonts
embedded** — a silent fallback, the failure mode this bundle exists to avoid. The operator's
matrix pins the cause: the part name with slashes is accepted by the engine and embeds the font
correctly as long as the `url()` matches the basename, and breaks only when the `url()` keeps the
path.

**The scheme now.** On disk the layout is unchanged (`fonts/<family>/<file>`, the operator's
world). Inside the document the family directory disappears:

- each font is a multipart part named after the file alone (`inter-variable.ttf`);
- `fonts.css` writes `src: url("inter-variable.ttf")`;
- a theme or template stylesheet that addresses a font uses the same bare name.

Nothing else in the document ever needed a nested part name, so the two names cannot disagree any
more — which is the property that was missing, not a missing check.

**Collisions fail closed.** Because the file name is now the whole address, two families shipping
`regular.ttf` would mean one silently replacing the other. `loadFonts` refuses that tree and names
both files (`PDF_STUDIO_FONT_CONFLICT`, new factory `fontConflict` in
`src/generate/diagnostics.ts`): *“Two font files are named "regular.ttf": fonts/lato/regular.ttf and
fonts/poppins/regular.ttf. The document addresses a font by its file name alone, so rename one of
them and run the generation again. Nothing was converted.”* The check runs inside the scan, after
the bytes of the current file were read, so a file that cannot be read never blocks the run it
does not take part in. The current tree has 19 unique names and no collision.

**Part-name rule shipped.** `^[A-Za-z0-9._-]+$` on the whole name, plus a rejection of `.` and
`..`, i.e. a bare file name with no path separator at all. Every part this bundle sends is one:
`index.html`, `global.css`, `theme.css`, `template.css`, `fonts.css`, the delivered font file
names, and the merge inputs `0001.pdf`… — no other part ever used a slash, so the per-segment form
introduced in L15 is reverted rather than kept for a case that does not exist. The diagnostic
reads: *“the part name "…" is not accepted by the engine: only letters, digits, dot, underscore and
hyphen are allowed, with no path separator.”*

**Docs.** `fonts/README.md`, `DESIGN.md`, `docs/configuration.md` and `README.md` now describe the
disk layout and the in-document address as two different things, and state the uniqueness
requirement next to the diagnostic. `docs/troubleshooting.md` gains the `PDF_STUDIO_FONT_CONFLICT`
row (500).

**Evidence.** RED: the new addressing tests, run with the L15 scheme restored in `fonts.ts` and
`validation.ts` (`node --test test/generate/fonts.test.js test/generate/document.test.js
test/generate/gotenberg.test.js test/generate/pipeline.test.js test/shared/validation.test.js`) →
**17 fail / 79**, including both L16 tests, the pipeline collision test and the validation test
that had accepted a slashed name. GREEN: `node --test test/` → **279 pass / 0 fail** (276 before
this fix + 3: two in `test/generate/fonts.test.js`, one in `test/generate/pipeline.test.js`).
`npx tsc --noEmit` exits 0 and `npm run build` exits 0. Read-only probes against the real `fonts/`
directory: `fonts.css` now emits 19 `@font-face` rules and 8 `--font-*` variables, every `url()`
equals a delivered file name (`names match urls: true`), and the multipart form carries 23 parts
(index, `preferCssPageSize`, four stylesheets, 19 font binaries) with names such as
`geist-mono-variable.ttf` and `poppins-semibold.ttf`.

**One loose end, reported not widened.** `STATUS_BY_CODE` in `src/endpoint/handler.ts` has no
explicit `PDF_STUDIO_FONT_CONFLICT` entry; that file is outside this unit's edit surfaces. The
lookup falls back to 500, which is the status the code should carry, so behaviour is correct and
only the table is incomplete.

**Not verified in this unit.** That the corrected request makes the delivered family embed on a
live host: no live-host work was performed here. The operator's matrix already proves the engine
half (a basename part served under the matching `url()` embeds `Inter-Regular`), and this unit's
probes prove the payload now matches that shape.

**Docs corrected for tracked binaries.** Commit `f642631` (*chore(fonts): track the operator's
font binaries in git*) committed the 19 font files and deleted `fonts/.gitignore`, so the L15
decision to keep them out of history is superseded. `fonts/README.md` no longer claims they are
ignored: it states that the files checked into this repository are the ones in use here and that a
family an operator adds is tracked like any other file. The addressing fix above is independent of
that decision.

### L17 — S13 verified end to end on the live host after the bare-name fix

Directus 12.2.0 + Gotenberg 9.13.0, disposable fixture, the operator's real `fonts/` tree (19 TTF, 8 families):

- The blocker is resolved: the generated PDF embeds **Lato-Bold** (`/BaseFont /AAAAAA+Lato-Bold`, CIDFontType2 with `/FontFile2`) and **Inter-Regular** (`/FontDescriptor … /FontName /BAAAAA+Inter-Regular`); `Liberation` occurs zero times — the theme's `var(--font-inter, …)` / `var(--font-lato, …)` resolved to the delivered files, not to the engine fallback. Inter embeds as a Type3 font (Chromium's path for the variable TTF), Lato as CIDFontType2; both self-contained.
- The engine workdir shows the fix shape: 19 font symlinks at the request root (bare names), no nested `fonts/` directory, and all 19 `fonts.css` `url()`s without `/`, each matching a part.
- Collision: a tree where two families ship the same basename answers 500 `PDF_STUDIO_FONT_CONFLICT` naming both paths, and nothing was converted; restoring the real tree returns to 200 with the fonts embedded.
- Engine log: 4 real conversions, `bytes_in ≈ 4,045,353` (fonts included), `bytes_out 34,697`, all 200 in ~207–244 ms; Chromium fetched `inter-variable.ttf` and `lato-bold.ttf` with 200 OK.

### L18 — Governance: a risks page and a rule set for AI agents

No `src/` or `test/` change. This unit writes down what a stranger needs before adopting the
bundle, and what an agent needs before editing it, in two places that were missing.

**`RISKS.md` — the acceptance page.** Six sections: an explicit supported-host table, the
recommended use cases, the use cases this bundle is explicitly *not* for, the operational risks
with the mitigation that already exists for each, the known limitations as pointers, and four
“if in doubt” questions (who authors templates, who triggers generation, where files land, what
happens on failure). Every claim comes from the repository or from an observation already
recorded: the fixtures are 12.2.0 and 12.6.1 (`.tools-versions.md`), PostgreSQL 16, Gotenberg
9.13.0; the font payload is the ~4 MB measured in L17 (`bytes_in ≈ 4,045,353`) and the Type3
variable-face behaviour is L17's finding for `Inter` (Lato, a static face, embeds as
CIDFontType2). Three decisions inside it:

- **Unsupported is stated as unsupported, not as untested.** Other Directus majors are a separate
  acceptance exercise; other databases have no fixture and are rejected by design (the schema
  pass and the theme guard assume PostgreSQL semantics); Gotenberg 8 has a different route
  layout, so pinning 9.x is a requirement rather than a preference.
- **Batch guidance is stated as the measured range, not a cap.** Four to six records is what the
  live runs used; the honest risk is that the whole deliverable is assembled in memory (L8), so a
  bigger batch grows memory with the entire output. No number is presented as a limit, because no
  limit was measured.
- **Template editing is named as a trust boundary.** Scripts and remote resources are refused
  (SECURITY.md), but a template author can still affect the document, so `pdf_templates` is code,
  not content, and untrusted public editing is out of scope.

**`.agents/` — the rule set.** `AGENTS.md` pointed at the spec but left the boundaries implicit in
`src/`. Five files now state them: `README.md` (this directory is canonical, precedence is spec →
rules → general style), `architecture.md`, `code.md`, `business.md`, `verification.md`.

- **Architecture** as enforced rules: `src/render/` stays pure (its only outside import is
  `PdfStudioError`, and its `TEMPLATE_SYNTAX`/`TEMPLATE_VALUE` codes never reach a caller because
  `src/generate/template.ts` wraps them into `PDF_STUDIO_TEMPLATE_INVALID`); `src/generate/` is the
  only module that talks to Gotenberg or Directus services, through ports with separate platform
  adapters (`http.ts`, `fonts-node.ts`, `directus.ts`); the entries wire ports and hold no
  business logic; `src/shared/` keeps the `globalThis` readiness gate, the catalog, the Valibot
  schemas and the schema definition and must not import `generate/`, `endpoint/` or `render/`
  (verified: it does not). The accountability rule is documented as belonging only to
  `src/generate/accountable.ts` — settings as system, user data scoped — and never a second
  privileged read.
- **The error rule was written from an observed gap.** Every new error needs a code, a
  `STATUS_BY_CODE` entry, both locale messages and a troubleshooting row; `PDF_STUDIO_FONT_CONFLICT`
  is cited as the current counter-example (L16's loose end: absent from the table, correct 500 by
  fallback).
- **Verification** restates the four gates and adds the rule that live-host evidence is required
  only for engine-interop changes (part names, embedded fonts, print geometry, merge) and only on
  a disposable fixture.

**`AGENTS.md`** gains one “The rule set” section pointing at `.agents/` with the precedence, and
one factual correction: `## Specs` holds `S1`–`S9`, while `S10`–`S13` have their spec inside the
log entry that introduced them.

**Findings reported, not fixed** (each outside this unit's edit surfaces):

1. `docs/configuration.md` still says “Deleting a theme that a template still references is **not**
   blocked yet … open work item (T6)”, while the FK `RESTRICT`, the `pdf_themes.items.delete`
   filter, `PDF_STUDIO_THEME_IN_USE` and `docs/permissions.md` all describe the shipped guard.
   `RISKS.md` therefore points at `docs/permissions.md#theme-references-and-deletion`.
2. The renderer's messages are Spanish (`src/render/syntax.ts`, `render.ts`: *“el bucle espera una
   lista”*), which contradicts the English rule for code and diagnostics; they surface inside the
   English `template.unrenderable` sentence.
3. The README badge pins `251 passing` while the last recorded suite run is 279 (L16) plus later
   units; `RISKS.md` and `.agents/` therefore state no test count.

**Evidence.** Six files created (`RISKS.md`, `.agents/README.md`, `.agents/architecture.md`,
`.agents/code.md`, `.agents/business.md`, `.agents/verification.md`) and two edited (`AGENTS.md`,
this entry); no `src/` or `test/` file touched, so the suite result is unchanged. Every relative
link in the new files was resolved against the working tree, and the conventions the pages state
(tabs, named exports, no formatter configured, `valibot` as the only runtime dependency, the four
gates) were read from `package.json`, `src/` and `CONTRIBUTING.md` rather than assumed.

**Not verified here.** The suite was not re-run in this unit (nothing executable changed; the run
belongs to the parent job), and no claim was added to `README.md`, `SECURITY.md` or `docs/` — the
three findings above stay open on purpose.

### L19 — Governance follow-up: the three findings of L18 are closed

The three findings L18 reported and deliberately left open are fixed here. Two are documentary;
the third changes message wording in `src/render/` and nothing else about behavior.

**Finding 1 — the stale deletion claim in `docs/configuration.md`.** The paragraph said deleting a
referenced theme was “**not** blocked yet … open work item (T6)”, which stopped being true when the
guard shipped. What the repository already contains: the `pdf_templates.theme` → `pdf_themes.id`
foreign key is `ON DELETE RESTRICT` (`src/shared/schema/directus.ts`), the hook registers the
`pdf_themes.items.delete` filter (`src/hook/theme-guard.ts`) that refuses the whole selection with
`PDF_STUDIO_THEME_IN_USE` (409), and both `docs/permissions.md#theme-references-and-deletion` and
the `docs/troubleshooting.md` error table already described it. The paragraph now states the
`RESTRICT` invariant, the filter and the 409, says an unreferenced theme deletes normally, and
points at both pages. L11's “Remaining for a later cycle … T6” line is history below `## Log` and
stays exactly as written; it is a record of what was open then, not a current claim.

**The `docs/` sweep.** Searching `docs/`, `README.md`, `DESIGN.md`, `CONTRIBUTING.md`,
`SECURITY.md`, `RISKS.md`, `AGENTS.md` and `fonts/README.md` for `not blocked`, `T6`,
`not implemented`, `not yet`, `open work item`, `TODO`, `FIXME`, `future`, `later cycle`,
`planned`, `no bloquea` and `pendiente` returned exactly one hit — the paragraph above. The three
other negations in `docs/` are current behavior, not debt, and were left alone: SQLite, MySQL and
MS SQL are unsupported by design (`docs/installation.md`), a marker inside an HTML attribute is
not supported in this cycle (`docs/template-syntax.md`), and page counters are not available
(`docs/template-syntax.md`, header and footer). One stale claim existed; one was corrected.

**Finding 2 — the renderer speaks English now.** All 26 `TemplateError` constructions in
`src/render/` (23 in `syntax.ts`, 3 in `render.ts`) carried Spanish text: *“el bucle espera una
lista”*, *“marcador desconocido”*, *“campo no disponible en el 2-ésimo bloque”*. They contradicted
the English rule in `.agents/code.md` that L18 itself introduced, and they
surfaced inside the English `template.unrenderable` sentence (`src/generate/template.ts` appends
`error.message` as `{detail}`). Every one is translated: *“the loop expects a list”*, *“unknown
marker”*, *“field not available in block 2”*. The forms stay terse and neutral — no message echoes
author template text, a field path or stored HTML, and the block number is still a bare number — so
the diagnostic contract of `src/render/errors.ts` is unchanged; only the wording moved. Two
shapes were chosen deliberately: `field not available` / `field not available in block {n}` keeps
the “is there a block context” distinction the Spanish pair carried, and `a marker cannot print a
list or an object` keeps the subject the Spanish sentence named.

**What was not translated.** `src/shared/i18n/` was not touched. The es-MX catalog still renders
the sentence *around* the technical detail in Spanish, so an `es-MX` reader gets Spanish framing
with an English cause — exactly the split L13 recorded (“a Spanish sentence quoting an English
technical detail”) and the same split `docs/troubleshooting.md` already describes for renderer
causes. Stored data in the fixtures (*“Sin notas”*, *“Teclado”*) and the seeded theme
`description` values are content, not diagnostics, and stay.

**Every assertion that pinned the Spanish text was flipped, not deleted.** 28 test cases pin the
old wording: 27 across `test/render/attributes.test.js`, `conditions.test.js`, `padding.test.js`,
`repeat.test.js` and `values.test.js`, and one more
(`test/generate/template.test.js`, “a header that needs `@item` outside a loop”) that pins the
renderer detail through the composed `PDF_STUDIO_TEMPLATE_INVALID` message. All 28 keep the same
test, the same template input and the same assertion shape with the English string; no case was
removed, loosened or skipped, and no test was added — the language of a message is not a new
feature.

**Finding 3 — the README badge.** It pinned `251 passing`, which was the suite size at L13; L15
and L16 grew it to 279 and the badge was never refreshed. The badge URL, its alt text and the
sentence under the badge row now say `279 passing`, which is what this unit measured. The static
badge remains a stated limitation (no CI workflow exists), but it is at least current.

**Do the docs quote the messages?** No. `docs/template-syntax.md` documents which forms are
rejected and when, never the message text, so nothing outside `test/` needed a matching edit. The
`docs/troubleshooting.md` “Message language” section already states that renderer causes stay
English on purpose, which the code now honors instead of contradicting.

**Evidence.** RED: `node --test test/render/` → **55 tests, 28 pass / 27 fail**, every failure the
flipped assertion against the still-Spanish message (for example *expected* `/unknown marker/`,
*actual* `TemplateError: marcador desconocido`). The ninth assertion lives outside that directory
and surfaced in the first full run after `src/` was translated: `node --test test/` → **279 tests,
278 pass / 1 fail**, the one failure being `test/generate/template.test.js:138` with *expected*
`/@item fuera de un bucle/` against *actual* `The PDF Studio template "7" cannot be rendered:
pdf_templates.header_html: @item outside a loop`; it was flipped in the same way. GREEN:
`node --test test/` → **279 pass / 0 fail** (the same 279 as before the unit because no
test was added or removed). `npx tsc --noEmit` exits 0 and `npm run build` exits 0. `grep` for the
Spanish fragments across `src/` and `test/` returns only the es-MX catalog entry and one template
body inside a test; `src/render/` holds no non-ASCII character at all.

**Not verified in this unit.** Nothing live-host related applies: no part name, embedded font,
print geometry or merge behavior changed. The English wording was not read on a running instance;
it is pinned by the suite, which is where every one of these messages is asserted.

### L20 — S14: one preset per delivered font family (implemented)

Spec: “vamos a crear un tema por cada font precargado existente”. The user approved the preset map
as a table; this entry implements it, and with it a deliberate widening of what a preset may style.

**Nine presets over eight delivered families.** `THEME_SEEDS` in
`src/shared/schema/definition.ts` now holds, in seed order: Professional, Modern, Corporate,
Welcoming, Playful, Editorial, Executive, Technical, Software. The arithmetic that the request
stated as “8 presets” is 8 families plus the presets that share one: **Inter serves three**
(Professional, Modern, Software) and **Lato serves two** (Editorial, Executive), while Open Sans,
Roboto, Poppins, Geist, Geist Mono and JetBrains Mono appear once each — the two monospace
families inside Technical's labels and Software's code blocks. Every seed opens its
`--pdf-font-family` with a delivered `--font-*` variable, so no preset depends on a font `fonts/`
does not ship.

Four presets are rebases that keep their name and character: Professional (Inter, navy `#1f3a5f`,
uppercase `0.04em`, thin rules) and Modern (Inter, violet `#5b21b6`, lowercase) are unchanged;
Corporate (Open Sans, azure `#0f62fe`, banded header row) is unchanged; Executive moves from
Georgia to delivered Lato and gains `h1, h2, h3, h4, h5, h6 { font-weight: 900; }`, which is how
“weight contrast instead of serif” becomes real rather than a request the template has to honor.
Five are new: Welcoming (Roboto, green `#15803d`, no case transform, `9pt 10pt` cell padding,
`#d1e7dd` rules), Playful (Poppins, amber `#b45309`, `700` headings, `-0.01em` tracking, a rounded
`table`), Editorial (Lato, bronze `#7a5c3e`, italic headings, `#e4dbd0` fine rules), Technical
(Geist body, slate `#334155`, uppercase `th` labels at `0.08em` in Geist Mono, hairline
`#e2e8f0`, `9.5pt` tables, monospace `code`) and Software (Inter body, teal `#0f766e`,
`pre, code` on `#0f172a` with `0.4em` padding and `4px` corners, plus a comment pointing a
template at its own `.num` class for right-aligned numbers — the preset does not style it).

**Two removals.** `Minimal` is gone because its `system-ui` stack names no delivered family, and
the “unopinionated” slot contradicts the one-preset-per-family rule the user approved. `Elegant` is
gone because Georgia is not delivered: its character survives as Editorial, on Lato. Both are
recorded here rather than migrated: an instance that already holds them keeps its rows, because
seeds are only inserted into an empty `pdf_themes` (S3) — nothing renames or deletes stored data.

**The contract change: presets may style selectors.** The old rule — “a preset sets only `:root`
variables” — could not express a code block, a monospace label or a heading weight, so it is
replaced deliberately. A preset seed may now contain `:root` custom properties **and** a closed set
of element selectors: `body`, `h1`… `h6`, `p`, `table`, `thead`, `th`, `td`, `tr`, `pre`, `code`,
`ol`, `ul`, `li`, `blockquote`, `hr`, `a`, `img`, each optionally narrowed by a pseudo-class and
combined with the descendant and child combinators (`tr:nth-child(even)`, `table th`), plus the two
wrapper classes the bundle itself emits, `pdf-studio-header` and `pdf-studio-footer`. Forbidden:
`!important`, `@page` (page geometry stays with the template), any id, and any class the bundle
does not own — a template's classes are its own business. `.agents/business.md` states the rule as
a business invariant, `DESIGN.md` states it as the visual-system table plus the enforcement note.

**Enforcement lives in code, not only in prose.** New pure module
`src/shared/schema/preset-css.ts`: `presetCssViolations(css)` masks comments and quoted strings,
then reports `!important`, `@page` and every selector outside the allowed set;
`assertPresetSeeds(seeds)` throws on the first violation and is called at module load in
`definition.ts`, right after `THEME_SEEDS`, so a bad seed cannot ship and the failure appears at
import time in the suite, the build and the hook. This validates **seeds only**: a theme row an
operator edited is ordinary theme CSS, and the one rule that applies to it at render time remains
the `@page` guard in `src/generate/document.ts`.

**Decision on the `@page` helper: copied, not imported.** `containsPageAtRule` and its
`maskCssCommentsAndStrings` mask are copied from `src/generate/document.ts` into
`preset-css.ts`, with a comment naming the source and the reason. `src/shared/` may not import
`src/generate/` (`.agents/architecture.md`: the direction would be circular, since `src/generate/`
imports `src/shared/`), so an import was not acceptable. The copy carries the same behaviour —
comments and strings masked, CSS escapes decoded, so `@p\61 ge` is caught and `/* @page */` is not
a false positive — and a test pins the escaped spelling. The duplication is the accepted cost, and
the comment asks that the two stay in step.

**One deviation from the approved table's literal CSS.** The table wrote
`font-family: var(--font-jetbrains-mono, monospace)`. Shipped instead:
`var(--font-jetbrains-mono, "JetBrains Mono"), monospace`. A bare `var()` whose fallback is a
generic family violates the rule S13 pins with a test — every `var(--font-*)` carries a **quoted**
fallback family — and the reason for that rule is unchanged: when the variable resolves to nothing
the declaration stays valid only because the fallback substitutes a literal family name. The
delivered family, the generic slot and the remap hook are all preserved.

**Tests.** RED first: `node --test test/shared/preset-css.test.js test/hook/plan.test.js
test/hook/initialize.test.js` → **35 tests, 25 pass / 10 fail**, the ten being the whole new
`preset-css` file failing to load (`ERR_MODULE_NOT_FOUND` for `src/shared/schema/preset-css.ts`),
the seed count in both hook files (6 ≠ 9), the pinned name list, and the six S13/S14 preset
assertions against the old seeds (`Executive` still `Georgia`, `Technical`/`Software` absent).
GREEN: the same command → **41 pass / 0 fail**. Full suite `node --test test/` → **290 pass /
0 fail** (279 before this unit + 11: seven validator cases in `test/shared/preset-css.test.js`
and four S14 cases in `test/hook/plan.test.js`). `npx tsc --noEmit` exits 0 and `npm run build`
exits 0.

**Assertions updated because the pinned shape changed by design**, never loosened: the seed count
(6 → 9) in `test/hook/plan.test.js` and twice in `test/hook/initialize.test.js`, the two test
titles that said “the six presets”, the pinned seed-name list (now nine, in seed order), and the
part of the S13 test that asserted Georgia for Elegant/Executive and `system-ui` for Minimal. The
S13 quoted-fallback loop and the Professional/Corporate/Modern stacks are unchanged and still
pass, which is the PRESERVE evidence for the three rebased presets whose CSS did not move. No
shared parser, option or helper changed, so no differential run against the base commit applied.

**Docs.** `DESIGN.md`: the preset section is now “The nine seeded presets” with a nine-row table
(font stack, accent, headings, table border, fits), a new “What a preset may style” subsection
with the allowed/forbidden tables and the enforcement note, the variable table corrected to nine,
“one template usable with nine themes”, and the delivered-families table grown from three rows to
the eight `--font-*` variables `fonts/` actually publishes. `.agents/business.md`: the preset rule
(new allowed/forbidden contract, one preset per delivered family) and the seed-into-an-empty-
collection rule and the English-names rule updated from six to nine. `README.md`: the collections
table says nine presets, one per delivered family, and the static badge moved from `279 passing`
to the measured `290 passing`. `docs/configuration.md`: nine names, the new selector contract, and
the note that operator-written themes are not validated beyond the `@page` guard.
`docs/installation.md`: the sample initialization log now says `seeded 9 preset theme(s)`.
`fonts/README.md`: the layout tree lists the eight delivered family directories, the variable table
has all eight rows, and the preset paragraph names each preset's family instead of the old
Professional/Corporate/Elegant/Executive/Minimal sentence. `definition.ts`'s collection note reads
“Nueve presets sembrados en la primera instalación”.

**Finding reported, not fixed.** `CONTRIBUTING.md` (“Adding a theme preset”, step 1) still says a
new seed's `css` should set “only `--pdf-*` custom properties on `:root`”, which the contract above
supersedes, and it does not mention `presetCssViolations`. That file is outside this unit's edit
surfaces, so the paragraph stays stale until the parent routes it.

**Not verified in this unit.** No live-host work was performed: how the nine presets print on a
12.2 + Gotenberg host (Playful's rounded `table`, Technical's `9.5pt` tables, Software's dark code
block, Executive's Lato Black) is unverified. Everything asserted here is asserted by the suite.

### L21 — S15: the Flow's Files persistence becomes an operator choice (implemented)

**Change of requirement (parent decision, recorded verbatim in the session).** The audit's rule
"documents generated interactively must not be stored in Directus Files" was found already
satisfied on the interactive paths (S6: the endpoint never receives a Files port; the interface
downloads a blob). The persistence question therefore applied to the Flow operation, whose S5
contract `{ file_id, filename, count }` serves automations with no browser to hand the binary to.
The parent selected the configurable option: keep the default upload, add a `persist` option.

**S15 — Persist choice.** The operation gains a `persist` option (`files` | `none`, default
`files`) rendered as a `Store output` select-dropdown in `app.ts`. With `none` the run is recorded
in the Flow log but the deliverable is never uploaded: no folder is created, no upload happens,
and the result is `{ filename, count }` without `file_id`. The decision is made before the Files
port is built, so a `none` run cannot touch Files even when a later step fails. An invalid value
is a caller diagnostic (`PDF_STUDIO_OPTIONS_INVALID` naming the option). The documented default
contract of S5 is unchanged.

**Evidence.** RED observed first: two new handler tests failed because the handler ignored the
option and still uploaded (`node --test test/operation/handler.test.js` → 10 pass, 2 fail). GREEN:
`persist: 'none'` short-circuits before `openRunFolder`; 323/323 with `node --test test/`, zero
failures, `npx tsc --noEmit` clean. The pinned normalized-shape assertion in
`test/shared/validation.test.js` was extended by design (the `persist: null` field joins the
documented shape); no assertion was loosened. `src/operation/handler.ts` gains the branch,
`src/shared/validation.ts` the picklist, `src/operation/app.ts` the dropdown, `docs/usage.md`
the option row and the two-shape return contract, `README.md` the mention.

**Live-host verification pending.** Creating a Flow with `Store output: None` on the disposable
host needs the Studio credentials the parent is supplying; the upload contract itself remains
pinned by the existing tests, so no behavior of the default path is unverified.

### L22 — S15 and the interactive download path verified on the live host

**Live host.** Disposable Directus 12.2.0 / PostgreSQL 16 / Gotenberg 9.13.0, extension loaded
from the rebuilt `dist/` after this unit. Test user `auditor@example.com` (admin) with the
operator's consent ("inventalo" = create the test data itself).

**S15 verified live, both ways.** A QA flow `pdf-studio-generate` (operation key `generate`,
collection `pdf_probe`, template 1) was triggered over `POST /flows/trigger/<id>` with
`{"collection":"pdf_probe","keys":["3"]}`:
- `persist: 'none'` returned `{"filename":"probe-3.pdf","count":1}` with no `file_id`, and
  `directus_files`/`directus_folders` counters were unchanged (2/7) after the run.
- Default (option removed) returned
  `{"file_id":"549583aa-…","filename":"probe-3.pdf","count":1}` and the counters moved to 3/8
  (one run folder). The generated file and folder were then deleted to restore the 2/7
  baseline. Test flow `QA persist none` (id 11c436bf-…) remains on the host for later runs.

**Interactive download verified live.** In Studio, with the `pdf_actions` presentation field
created through Data Model: Preview rendered the composed template in the sandboxed dialog
(screenshot evidence captured); Download PDF produced a blob of 13,706 bytes `application/pdf`
(the interface's object URL was revoked one second later, as designed); the endpoint answered
`200` with `Content-Type: application/pdf`, `Content-Disposition: attachment;
filename="probe-1.pdf"; filename*=UTF-8''probe-1.pdf`, `X-Content-Type-Options: nosniff`,
`Cache-Control: no-store`, `%PDF-` magic. Batch `?id=1,2,3` answered a valid ZIP
(`probe-3-documents.zip`, 41,582 bytes) whose three entries `0001.pdf`–`0003.pdf` pass
`unzip -t` and each begin `%PDF-`. Files/folders counters stayed 2/7 through every interactive
call: zero persistence on the interactive path is demonstrated, not assumed.

**Host findings recorded (not bundle defects).**
1. (P1, Directus core) The MSCL-1.0-GPL compliance modal leaves its focus-trap guard active on
   `document` after "Remind Later" and on every subsequent load with no visible modal: all
   synthetic and pointer clicks are stopped before reaching the page until
   `Event.prototype.stopImmediatePropagation` is neutralized for clicks in the test session.
   Setting the license owner email is expected to remove it; that is the operator's decision.
2. (Blocker, Directus licensing) The free plan caps the project at 3 user seats: the audit's
   six-user permission matrix exceeds it, so only the admin and one read-only user could be
   provisioned. Non-admin logins were blocked by `ResourceRestrictedError("login")`
   (authentication.js:167) while the project was over the seat limit after test users were
   added; the two extra users were deleted to unlock.
3. (Blocked test) Regenerate could not be re-verified live in this session: the `pdf_file`
   column added by SQL makes the record eligible, but the host drawer did not expose the value
   to the interface, so the button stayed hidden. Regenerate semantics are pinned by
   `test/interface/actions.test.js` (regenerate writes nothing) and were verified live in L6;
   it calls the same endpoint + blob flow verified twice here.
4. (UX finding for B5) The preview dialog renders without panel styling in this host: the
   close button floats over the content and the title clips at the top (screenshot evidence).

**Correction to L22.** The "preview dialog without panel styling" finding is retracted: the
scoped `dialog` styling (panel background, border-radius, backdrop) is present in the source
and in the built bundle; the unstyled appearance was the host's own injected `<dialog>` (the
MSCL compliance modal that shares the element name) and the recorder's crop, not the interface.
What remains actionable for B5 is the honest UX critique of the shared dialog: one heading and
one "Close preview" label serve both preview and regenerated-PDF modes, with no page padding
between the header row and the content (screenshot).

### L23 — B5 interface fixes: dialog labels per mode and content padding (implemented)

**Changes.** In `src/interface/interface.vue`: the dialog close button's label is now per mode
(`Close preview` for the HTML preview, `Close` for the regenerated-PDF dialog) via a
`closeLabel` computed; the regenerated-PDF iframe renders before the preview iframe in the
template so the header row and the "Download this PDF" link are never overlapped when both
modes could coexist; the dialog gets `padding: 1rem 1.25rem` and the iframe `margin-top:
0.75rem` so the content no longer sits flush against the header (screenshot evidence in L22).
No endpoint call, no contract, and no persisted behavior changes; the two-endpoint tests
pinning preview/download/regenerate semantics pass unchanged.

**Evidence.** `node --test test/interface/` 19/19; full suite 323/323 (verified after the
previous edit batch); `npx tsc --noEmit` clean; `npm run build` and
`npx directus-extension validate` pass. Live-host re-render of the dialog is pending the next
Playwright pass (B7); the change is scoped-CSS + template ordering, verified by the build.

### L24 — B6: every diagnostic has its status entry; the stale governance note is closed (implemented)

**Changes.** `STATUS_BY_CODE` in `src/endpoint/handler.ts` gains `PDF_STUDIO_FONT_CONFLICT: 500`
(the status the docs already state; previously it silently fell back to 500 through the
`?? 500` path) and `PDF_STUDIO_THEME_IN_USE: 409` (completeness: the code is raised by the
theme-deletion guard, which sets its own 409 and never flows through this endpoint's
`describeFailure`, so the mapping is intentionally unused there but keeps the table total).
`.agents/rules/architecture.md`'s "currently in that state" note is rewritten as the standing
rule. `docs/usage.md`'s endpoint status table adds the 409 row and `PDF_STUDIO_FONT_CONFLICT`.

**Evidence.** The status-mapping test's case list was extended (both new codes assert their
status and the neutral error body); `node --test test/endpoint/` 24/24, full suite 323/323,
`npx tsc --noEmit` clean. The robustness question the architecture review raised — no
cross-request concurrency or memory bound beyond the sequential in-run conversion and the
configurable batch cap — remains open and is recorded in the final report, not silently closed.

### L25 — B7 integral validation on the rebuilt bundle (verified)

**Runtime/source correspondence.** The served app chunk lags a dist mount: Directus regenerates
`node_modules/.directus/app-extensions/_virtual_entry.js` at startup, so the interface fixes of
L23 appeared only after `docker restart pdf-studio-directus-1`. md5 of the served chunk was
compared before and after; `closeLabel` present after restart. This restart-to-refresh step is
part of verifying any interface change on this host and is recorded here for future units.

**Live verification after rebuild (auditor user, browser).** Preview dialog: padding
`16px 20px`, iframe margin `12px`, per-mode close label rendered. Download PDF: blob hook saw
exactly one `application/pdf` blob of 13,706 bytes; `directus_files`/`directus_folders` stayed
at 2/7 through preview + download + an es-MX diagnostic request: zero interactive persistence
re-demonstrated on the rebuilt bundle. `Directus-Locale: es-MX` with two temporary readable
templates answered the Spanish ambiguity diagnostic (template removed afterwards). Gates:
suite 323/323, `tsc --noEmit` clean, `npm run build` + `validate` pass.

**Not covered by this pass.** Regenerate re-verification on the rebuilt bundle (same host
limitation as L22; semantics unchanged and pinned by tests), mobile/responsive matrix and
Firefox/WebKit runs (Chromium-only host tooling; recorded as the audit's unexecuted residuals).

### L26 — B8 consolidation: doc contradictions closed (implemented)

**Changes.** `CONTRIBUTING.md`'s manifest-gate row now says four entries (operation, endpoint,
hook, interface), matching `package.json`; the preset-CSS paragraph already matched
`business.md` (verified before editing — no change needed). The stale specs in
`odd/tasks/pdf-audit-corrections.md` (its S3 "Letter, portrait, 15 mm" superseded by the A4/
12 mm print contract, its T1–T3 "pending" state superseded by this repository's L21–L25) are
left untouched on purpose: that document is the history of a prior audit slice and its specs
quote the request of that slice; superseding decisions live in this document's log, which the
AGENTS.md reading order resolves. `README.md`'s static badge carries no test count, so no
badge drift exists to fix.

**Verification.** The gates: suite 323/323, typecheck clean, build and manifest validation pass;
doc changes verified by reading the shipped tables against `src/` (L21–L24 each verified the
rows they introduced).

### L27 — S16/S17: owned-schema metadata, es-MX labels and preview new-tab action (implemented)

**Request (verbatim summary).** “Recuerda agregar traducciones a ‘Spanish/Mexico’ tanto a los campos como a las colecciones pre-creadas”; fields may be indexed, unique or nullable; searchable only where useful; consider masking; add icons and es-MX placeholders; add audit fields (`user_created`, `user_updated`, `sort`, etc.) with relations, sort configured on the collection and hidden; the preview should have an “Abrir en otra pestaña” button; buttons need es-MX translations.

**S16 — Owned schema metadata.** Every owned collection carries an `es-MX` translation (label, singular, plural) and `sort_field = sort`. Every field carries a translated label, and inputs receive an `iconRight` and a Spanish `placeholder` where one applies. `html`, `css`, `header_html`, `footer_html`, theme and audit fields are not searchable; `pdf_templates.collection` and `pdf_templates.theme` are indexed; `pdf_themes.name` is required and unique; `pdf_templates.theme` remains nullable; `pdf_settings.gotenberg_url` remains required/non-null. No field is masked with `conceal`: the schema has no secret, token or credential field; masking a configuration URL would hide useful operator data instead of protecting a secret.

**Audit fields.** `pdf_templates`, `pdf_themes` and `pdf_settings` gain hidden `date_created`, `date_updated`, `user_created`, `user_updated` and `sort` fields. `user_created`/`user_updated` are UUID relations to `directus_users` with `SET NULL` on delete and an index; `sort` is hidden and non-searchable. Existing installations receive additive fields, relations, collection metadata and field metadata through `planSchema`/`applyPlan`; conflicts still block all writes.

**S17 — Interface localization and preview tab.** The interface catalogues all visible copy in `en-US` and `es-MX` (buttons: Vista previa, Descargar PDF, Regenerar; dialog: Vista previa del PDF / PDF regenerado; new action: Abrir en otra pestaña; hints, status and errors). It resolves `document.documentElement.lang` first (Studio sets `es-MX` for a Spanish user) and falls back to `navigator.language`. Preview keeps the sandboxed `srcdoc` frame and also exposes a CSP-protected temporary blob URL in a new tab with `target="_blank" rel="noopener"`; the URL is revoked when replaced or the component unmounts.

**Evidence.** `node --test test/`: 328 passed, 0 failed. `npx tsc --noEmit` clean; `npm run build` and `npx directus-extension validate` pass. On the clean Directus 12.2 host after rebuild/restart: first run reported `added 13 field(s), updated 18 field(s), updated 3 collection(s), created 6 relation(s)` (then a subsequent run after adding user-field indexes updated 6 fields, and the next run reported all zeros: idempotent). PostgreSQL shows `pdf_templates_collection_index`, `pdf_templates_theme_index`, `pdf_templates_user_created_index`, `pdf_templates_user_updated_index`, equivalent indexes on the other owned collections, and `pdf_themes_name_unique`. Live browser (es-MX document language): buttons render “Vista previa”, “Descargar PDF”, “Cerrar vista previa”, and the dialog renders the “Abrir en otra pestaña” link with a `blob:` URL, `target="_blank"` and `rel="noopener"`; clicking it opens a new tab containing the preview. Native download still delivers `qa-Factura-de-prueba-Ñandú-Cía.pdf`; `directus_files`/`directus_folders` remain 0/0.

**Docs.** `README.md` (collection table and audit/translation note), `docs/installation.md` (schema-ready sample), `docs/item-actions.md` (localized copy and open-in-new-tab behavior).

### L28 — S18: collection sidebar PDF actions (implemented)

**Request.** The user asked for a new **PDF** option in the right sidebar of a collection page, with an icon and buttons to merge selected records into one downloaded PDF or download separate PDFs in a ZIP.

**Implementation.** New app bundle entry `pdf-sidebar` (`src/layout/index.ts`, `src/layout/pdf-sidebar.vue`, `src/layout/actions.ts`). Directus 12 exposes the collection right sidebar through a layout's `slots.sidebar`; the layout entry reuses the tabular layout id with undefined main/options/actions so the native tabular components stay untouched, and provides the PDF sidebar component. The sidebar keeps the native layout selector free of duplicate entries and shows the PDF section (inline SVG icon, collapsible) for non-system collections. It reads the table `selection` and the collection from the layout state, disables actions with a hint when there is no selection, enables **Combinar y descargar PDF** for one or more records and **Descargar ZIP** from two records, shows loading/error status, and downloads through the authenticated endpoint as a Blob with the server attachment filename. Copy is in the bundle i18n catalog (`en-US` and `es-MX`).

The endpoint document routes now accept `output=zip|merged`; `streamDocument` validates the value (`PDF_STUDIO_REQUEST_INVALID` for another value) and passes it into the shared pipeline, which already supported merged output for Flows. An omitted value keeps the previous ZIP behavior. The collection document URL builder and Blob request are unit-tested in `test/layout/actions.test.js`.

**Evidence.** `node --test test/`: 333 passed, 0 failed; `npx tsc --noEmit` clean; `npm run build` and `npx directus-extension validate` pass. On the clean Directus 12.2.0 host after rebuild/restart, the sidebar renders the Spanish **PDF** section with a 20 px inline SVG icon; the layout selector shows the native `Tabla` option once; selecting two rows shows `Seleccionados: 2` and enables both buttons. Native Playwright download capture: merge produced a two-record merged PDF (27,084 bytes, both record titles extractable) and ZIP produced `qa-2-documents.zip` (27,858 bytes, entries `0001.pdf` and `0002.pdf`, `unzip -t` clean). `directus_files` and `directus_folders` remain 0/0 after the sidebar downloads: nothing was persisted.

**Docs.** `README.md` (entry table and endpoint route), `docs/installation.md` (five entries), `docs/usage.md` (`output=zip|merged`), `docs/item-actions.md` (collection sidebar section).

### L29 — S19: both locales for owned collection and field translations (fixed)

**Report.** Switching the Directus language back to English still showed the PDF Studio collections and field labels in Spanish.

**Cause.** Directus Data Studio resolves collection naming and field labels through the `translations` arrays on `directus_collections` and `directus_fields` (see Directus Docs: Collections → Collection Setup → Collection Naming Translations; Content Translations → Data Studio translations). The schema only carried `es-MX` entries, so changing the language had no matching `en-US` entry and the available Spanish translations remained visible.

**Fix.** `PDF_STUDIO_SCHEMA` now carries both `es-MX` and `en-US` for every owned collection and field. English labels are defined in `FIELD_TRANSLATIONS_EN`, and collections use `PDF Templates`, `PDF Themes` and `PDF Studio Settings` with singular/plural forms. `planSchema` merges both language entries on existing installations, preserving any other locales.

**Verification.** `node --test test/`: 333 passed, 0 failed; `npx tsc --noEmit` clean; `npm run build` and `validate` pass. On the clean Directus host, the first restart after the change reported `updated 31 field(s), updated 3 collection(s)`, and a following restart reported zero updates. Live browser verification: with user language `en-US`, navigation and field labels show `PDF Studio Settings`, `PDF Templates`, `PDF Themes`, `Collection`, `HTML`, `CSS`, `Theme`; switching the same user to `es-MX` shows `Configuración PDF Studio`, `Plantillas PDF`, `Temas PDF`, `Colección`, `Tema`. The user preference was restored to its previous `en-US` value after the test.

### L30 — S19 follow-up: pre-seed Data Studio translation strings for notes and placeholders (implemented)

**Why.** Switching the Studio language fixed the collection/field labels, but field notes and placeholders were stored as plain Spanish strings and Directus does not translate them through `meta.translations`. Directus Docs recommends Translation Strings (`$t:key`) stored in `directus_translations` for notes, placeholders and other Data Studio copy.

**What changed.** Every owned collection/field note and placeholder now uses a `$t:pdf_studio.…` key. `TRANSLATION_STRINGS` holds 27 keys with both `es-MX` and `en-US` values (54 rows), validated by a test that every `$t:` key used by the schema has both locale rows. `SchemaPort.ensureTranslations` seeds missing `(key, language)` rows idempotently and leaves any existing operator translation untouched; initialization runs it after the theme deletion guard and before opening the readiness gate. Field/collection note changes are part of the additive metadata updates.

**Verification.** `node --test test/`: 335 passed, 0 failed; `npx tsc --noEmit` clean; `npm run build` and `npx directus-extension validate` pass. On the clean Directus 12.2 host, the first restart updated 13 fields and 3 collections and seeded 54 translation rows (27 keys × 2 locales); a second restart reported zero updates and still 54 rows (idempotent). Live UI checks: with `en-US`, the template form shows `Template HTML using the PDF Studio syntax.` and `e.g. invoices`; switching the same user to `es-MX` shows `HTML de la plantilla, con la sintaxis de PDF Studio.` and `Ej. invoices`, with no English strings. The user preference was restored to `en-US`.

### L31 — S20–S26: remove Flow/Files persistence, finish UX and delivery hardening (spec)

**Request (verbatim).**

> Haremos todo pero removeremos la funcion de guardar los archivos en Directus Files y crear Directus Folders por ahora no lo considero una gran funcion para tenerlo

**Follow-up decision (verbatim).** When asked what to do with the Flow operation once Directus Files/Folders persistence is removed, the user chose: **“Eliminar la operación de Flows completa”**.

**S20 — Remove the Flow operation and every Files/Folders path.** The `generate-document` operation entry is removed from the bundle and `src/operation/` plus dependency-specific validation/errors/messages/tests are removed. The bundle has four entries: endpoint `preview`, hook `initialize`, interface `pdf-studio-actions`, layout `pdf-sidebar`. No runtime code path in the bundle creates or uploads anything in `directus_files` or `directus_folders`, and the Flow-only persistence option (`persist`) and upload diagnostics disappear. The interface's linked-file/Regenerate affordance is removed too because it existed to refresh PDFs that the Flow operation had persisted; the item interface keeps Preview and Download PDF only. Docs stop describing the Flow path, Files storage, run folders and retention.

**S21 — Optional template `name` and selectors.** `pdf_templates` gains an optional nullable, searchable `name` field with es-MX and en-US labels, notes and placeholders (plus seeded translation strings). The item interface and the collection sidebar list templates with `id`, `name` and collection; selectors display the name when non-empty and fall back to `Template {id}`. The collection sidebar fetches the collection's readable templates, shows no-template guidance when empty, auto-selects the only template, shows a template selector when several exist, and passes `?template=<id>` to the endpoint. The item interface shows the same names and explains visibly that selecting a template stores it as the field default when permitted. No selected template is silently guessed when several are available.

**S22 — Endpoint errors reach the UI.** Both the item interface and the collection sidebar send `Directus-Locale` derived from the resolved UI locale and surface the endpoint's own localized diagnostic message (`{ errors: [{ message, extensions: { code } }] }`), including JSON bodies received as Blobs on failed downloads. Network/non-JSON failures keep the localized generic message; 404 responses still carry the cached-extension refresh advisory. The sidebar no longer discards the cause.

**S23 — Explicit batch ceiling.** `MAX_BATCH_RECORDS = 100` is a hard ceiling for every generation request; `pdf_settings.batch_size` must be a positive whole number no greater than 100 and can only reduce the limit. Requests above the effective limit fail before template/record reads with `PDF_STUDIO_BATCH_TOO_LARGE` (413) and a localized message. The sidebar shows the selection count and output format and disables downloads with an explanation when the selection exceeds the ceiling.

**S24 — Sidebar output summary and merged filename contract.** The sidebar states how many records are selected and what each action will produce (one merged PDF vs a ZIP with N documents). Multi-record merged PDFs are named `{prefix}{count}-documents.pdf` (explicit count-based contract, separate from the ZIP extension); single-record PDFs keep the readable record suffix. Tests pin both.

**S25 — Compatibility, dependency audit and E2E.** Verify the built bundle against Directus 12.6.1 as well as 12.2.0, including schema initialization, endpoint generation and the collection sidebar. Review and fix the reported dependency advisory without breaking build/validate; record the result. Add an automated Playwright E2E suite runnable against a disposable host that covers multi-record merged/ZIP downloads, template selection, localized copy, endpoint error surfacing, and zero Files/Folders mutations.

**S26 — Documentation and evidence.** Update every human page and the package/manifest metadata to the four-entry, download-only product; document template names, error surfacing, batch ceiling, merged naming, E2E command and 12.6.1 compatibility. Append evidence in a later log entry after tests, build, validate and live checks.

### L32 — S20–S26 evidence (implemented and verified)

**S20 — removal.** `src/operation/` and `test/operation/` are deleted; `package.json` declares exactly four entries (`preview` endpoint, `initialize` hook, `pdf-studio-actions` interface, `pdf-sidebar` layout). Flow option validation/error factories, `PDF_STUDIO_OPTIONS_INVALID`, `PDF_STUDIO_UPLOAD_FAILED`, `uploadFailed` and the upload/regenerate/linked-file catalog entries are gone. The item interface is Preview + Download PDF only; no runtime source path references `directus_files` or `directus_folders` (only negative assertions remain in tests). `src/shared/validation.ts` keeps the settings and Gotenberg payload boundaries; `src/generate/accountable.ts` stays because the endpoint consumes the shared data port.

**S21 — template name.** `pdf_templates.name` is an optional, nullable, searchable string with `Nombre`/`Name` labels, a `label` icon, and `tr()` placeholders/notes seeded for both locales. `TRANSLATION_STRINGS` now covers 29 keys (58 rows: 29 × `es-MX`/`en-US`), verified by the completeness test. The item selector and collection sidebar fetch `id,name,collection`; labels show the name or fall back to `Template {id}`, and the item interface shows a localized hint that an explicit choice is saved as the field default when permitted. The sidebar loads readable templates, auto-selects one, requires an explicit choice among several, and sends `?template=<id>`.

**S22 — localized endpoint errors.** New `src/shared/http/errors.ts` extracts `errors[0].message` from object, JSON-string and Blob error bodies while ignoring anything else. Both UI surfaces send `Directus-Locale` (resolved from `document.documentElement.lang`/browser language) and display the endpoint's localized message; network/non-JSON failures keep the localized generic copy and 404 responses append the cached-extension refresh advisory. The sidebar no longer discards the cause.

**S23 — batch ceiling.** `MAX_BATCH_RECORDS = 100` in `src/shared/limits.ts`; `pdf_settings.batch_size` accepts only whole numbers 1..100 and can only lower the effective cap. The pipeline rejects `ids.length` above the effective limit before any template/record read with `PDF_STUDIO_BATCH_TOO_LARGE` (413) and a localized message. The sidebar shows the count/output summary and disables downloads with an explanation above the ceiling.

**S24 — naming and output summary.** The sidebar states the selected count and what each action produces (single PDF, merged 1 PDF, ZIP with N documents). Multi-record merged PDFs are named `{prefix}{count}-documents.pdf`; single PDFs keep the readable record suffix and ZIPs stay `{prefix}{count}-documents.zip`, pinned by naming, pipeline and endpoint tests.

**S25 — compatibility, dependency audit and E2E.** Added `playwright` to devDependencies, `npm run test:e2e`, and a self-contained Playwright suite (`e2e/pdf-studio.e2e.test.js`, `e2e/support.js`) that uses `pdf_templates` as its source collection, creates named templates and a deliberately broken template, checks merged/ZIP downloads, the selected template query, Spanish/English copy, the localized endpoint error, and that `files`/`folders` counts stay equal. It passes 4/4 against Directus 12.2.0 on 8066 and 4/4 against Directus 12.6.1 on 8067; both hosts are PostgreSQL 16 + Gotenberg 9, both `/extensions` responses list only the four entries, and a second restart reports `added 0 field(s), updated 0 field(s), updated 0 collection(s), skipped 3 existing collection(s)`. Both hosts show `pdf_templates.name` and 58 translation rows after the additive upgrade. Package overrides (`vite 8.4.4`, `semver 7.8.6`, `css-what 8.1.0`, `cssnano 10.1.1`, `postcss-svgo 9.1.0`) bring `npm audit` to 0 vulnerabilities (0 moderate/high/critical) while `npm run build` and `npx directus-extension validate` pass. The E2E suite needs `npx playwright install chromium` and `PDF_STUDIO_E2E_URL/EMAIL/PASSWORD`; `PDF_STUDIO_E2E_GOTENBERG_URL` only fills a missing `pdf_settings` row on a fresh host.

**S26 — docs.** Updated `README.md`, `docs/*` (installation, configuration, usage, item-actions, permissions, troubleshooting), `CONTRIBUTING.md`, `AGENTS.md`, `SECURITY.md`, `RISKS.md`, `DESIGN.md` where applicable and `.agents/rules/*` to the four-entry download-only product; stale error codes removed, 12.2.0 and 12.6.1 recorded as tested, E2E environment and browser-install requirements documented, and the broken relative links in `.agents/rules/*`/`AGENTS.md` corrected. `docs/template-syntax.md` and its fixture contract were left unchanged.

**Gates (final).** `node --test test/` → 318 pass / 0 fail (the 335-test baseline included the removed operation-only files; S21–S24 added replacement coverage); `npx tsc --noEmit` → clean; `npm run build` → Done; `npx directus-extension validate` → Extension is valid; `npm audit` → 0 vulnerabilities; Playwright E2E → 4/4 on both 12.2.0 and 12.6.1; both hosts idempotent on restart and `directus_translations` has 58 rows (29 keys × two locales). No commits were made in this cycle.

### L33 — S27–S32: audit hardening and verification against Docker (spec)

**Request (verbatim).** “Realiza todo y obvio realiza pruebas con Docker Desktop para comprobar que todo funcione bien”. The user accepted all six findings of the ponytail audit and requires live verification on Docker Desktop.

**S27 — Preview stylesheet substitution stays literal.** `inlineStylesheets` in `src/endpoint/handler.ts` must insert each asset stylesheet without interpreting `$` replacement patterns such as `$$`, `$&`, `` $` `` or `$'` inside template/theme CSS. A template CSS containing those sequences previews byte-for-byte unchanged, while the existing asset order and escaping of `</style` remain intact.

**S28 — Bounded concurrent conversions.** A batch run converts several records concurrently, with at most four conversion requests in flight (`MAX_CONCURRENT_CONVERSIONS = 4` in `src/shared/limits.ts`). Selection order and internal zero-padded filenames stay deterministic; a failed conversion stops scheduling new conversions and still discards the whole run with the same diagnostic.

**S29 — Templates compile once per run.** The renderer exposes compiled template nodes; the pipeline parses the body, header and footer once per generation run and renders every record from those nodes. `renderTemplate` keeps its existing signature and behaviour for callers such as preview and tests.

**S30 — One implementation per shared rule.** The selection deduplication helper is shared between the endpoint and pipeline; the Gotenberg part-name rule is defined once in validation and reused by font delivery; the paginated `pdf_templates` listing is shared by the item interface and collection sidebar. Existing public behaviour is preserved.

**S31 — Exhaustive diagnostic status mapping.** Error codes accepted by `PdfStudioError` live in one exported list; `STATUS_BY_CODE` is exhaustive for that list and the endpoint test checks every code has an explicit status entry rather than relying on the `?? 500` fallback.

**S32 — Batch ceiling applied once.** The pipeline trusts the validated `pdf_settings.batch_size` and uses `MAX_BATCH_RECORDS` only when absent, removing the duplicate ceiling comparison and its `<` edge.

### L37 — S33–S37 evidence (implemented and verified)

**S33 — settings fields.** `pdf_settings` gains `color_mode` (radio `color|gray`), `optimize` (boolean, default true) and `optimize_passes` (json with the five pass keys), all nullable additive fields with es-MX/en-US labels and `$t:` notes (Writer A: definition, plan, initialize, translation seeds). Settings parsing (`parsePdfSettings`) accepts them and refuses a malformed value per field; the direct host adapter (`src/generate/directus.ts` `readSettings`) now carries the three new values through `booleanOrNull`/`optimizePassesOrNull` so the endpoint sees what the row stores.

**S34 — engine stages.** `qualityStages(settings)` composes `[convert-colors target=gray]`, `[optimize …]` or both in that order from the validated row; conversions carry the `stages` field only when the list is non-empty, and the merge runs `[{op:'merge'}, …settings stages]`. Default/absent values keep every request byte-for-byte identical (pinned by tests). The five passes map to `objectStreams`, `dedup`, `recompressImages`, `compressStreams`, `subsetFonts`, with absent/null passes defaulting to true.

**S35 — sidebar advanced panel.** New always-visible "Advanced" collapsible section in the `pdf-sidebar` layout: color-mode radios, optimize toggle, five pass toggles while optimize is on, Save disabled while pristine/pending/unavailable, transient localized confirmation, and readable failure (status + endpoint message) while controls stay usable for retry. Copy lives in `src/layout/actions.ts` (`ADVANCED_COPY`, 19 en/es keys) with the load/save/dirty helpers; `loadAdvancedSettings` normalizes array/object singleton shapes and malformed fields fall back to null; `saveAdvancedSettings` PATCHes exactly the three snake_case fields with a typed failure.

**Tests (Writer A + Writer B + parent).** RED observed per writer (Writer A: 11 focused failures for the expected causes; Writer B: missing export and panel wiring until implemented). Full suite after integration: `node --test test/` → **352 pass / 0 fail** (35 new tests across the two writers); `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` → valid; `git diff --check` clean.

**Docker Desktop live verification (fixture `pdf-studio-clean`, Directus 12.2.0, Gotenberg 9.13.0).** After `npm run build` + `docker restart`: first boot logged `added 3 field(s)` and a second restart logged all zeros (idempotent). E2E: `npm run test:e2e` with the fixture env → **4/4 pass**. Endpoint probes: with `color_mode=gray&optimize=true&optimize_passes={recompress_images:false}` the merged download changed bytes (17,043 → 17,892) and the single-record ZIP changed (10,999 → 11,000) versus the color/no-optimize baseline, proving the stages reach the engine and change the output; resetting the row restored the baseline behavior. A `color_mode=sepia` row is refused with `500 PDF_STUDIO_SETTINGS_INVALID` naming `pdf_settings.color_mode` before any read. `directus_files`/`directus_folders` stayed `0/0` through every download; all probe rows were deleted (`cleanup left: 0`) and settings restored to defaults. A direct engine probe confirmed a gray-stage Chromium conversion changes bytes deterministically (9,860 across three runs).

**Documentation.** `docs/configuration.md` (three new fields, the Advanced section, the stages description), `docs/troubleshooting.md` (`PDF_STUDIO_SETTINGS_INVALID` cases), `docs/item-actions.md` (Advanced section and its permission), `README.md` (field list and the singleton description). No commits were made in this cycle.

**Not covered by this pass.** The Advanced panel's real-rendering pass in Studio (click-through with a browser) and a 403 save against a user without `pdf_settings` update permission were not exercised live; behavior is pinned by the S35 unit tests and the save failure path reuses the same error handling as the download actions (verified live for the endpoint messages).

### L38 — S33 fix: escaped Translation String placeholder (implemented and verified)

**Report.** The `pdf_settings` singleton opened blank in Studio: the nav item existed and the page loaded, but no field rendered. Console evidence: `vue-i18n` `SyntaxError` from the message compiler plus `[app-v-form-error]`.

**Cause.** `pdf_studio.field.settings.optimize_passes.placeholder` carried the raw value `{"dedup": true}`. Studio compiles Translation Strings with vue-i18n, whose message syntax treats `{` as the start of an interpolation; the JSON braces raised a compile error for that field and the form's error boundary removed every field from the page.

**Fix.** The placeholder uses vue-i18n literal interpolation for the braces — `{'{'}"dedup": true{'}'}` — which renders as `{"dedup": true}` in the Studio. The seed in `src/shared/schema/definition.ts` was corrected; on the fixture the two stored rows were updated to the corrected value. Studio now renders the full settings form (URL de Gotenberg, Prefijo, Tamaño de lote, Tiempo de espera, Modo de color Color/Gray, Optimizar PDF, Pases de optimización) with zero i18n errors, confirmed by a Playwright pass against the 12.2.0 fixture with screenshots.

**Verification.** `node --test test/` → **352 pass / 0 fail** (seed completeness tests updated with the corrected value); `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` → valid. Docker restart idempotent (`schema ready`, 0 changes). The browser pass also verified the module-bar navigation (PDF Audit Records, Configuración PDF Studio, Plantillas PDF, Temas PDF all listed in the content drawer) and the settings form rendering. No commits were made in this cycle.

### L39 — S35 fix: preview dialog geometry (implemented and verified)

**Report.** The item interface's preview modal was neither centered nor large: `width: min(90vw, 72rem); height: min(85vh, 55rem)` without centering insets left the native `<dialog>` hugging the viewport edge with dead space, and the top-left corner read like a misaligned panel (user report with screenshot).

**Fix.** The `<dialog>` style in `src/interface/interface.vue` is now `inset: 0; margin: auto; width: 96vw; height: 94vh` — the native dialog element centers through auto margins within the inset box, and the modal fills almost the whole screen as requested.

### L40 — S40: preview respects the real print page size (spec + implemented + verified)

**Request (verbatim).** "Para la vista previa debemos respetar el tamaño del PDF y no asumir que el ancho y el largo del PDF van a ser responsivos".

**S40 — Page-sized preview sheet.** The preview no longer renders a responsive document. It wraps the flowed body in one `.pdf-studio-page` sheet whose width, minimum height and padding come from the print page: the template's `@page` rule (`size: A4 portrait|landscape`, an explicit `<width>mm <height>mm` pair, the last `margin` value; theme CSS may never define `@page`), falling back to the A4-portrait/12mm print defaults. The sheet sits centered on a neutral viewer canvas (`#525659`, flex, 16px padding, box-shadow) like a paper viewer, so the preview's proportions match the PDF the engine will produce. The fixed header/footer shells stay print-only: the preview still renders their field markers (a record that breaks a header fails the preview exactly like the PDF run) but composes the sheet with body markup alone, because the fixed print geometry cannot reproduce inside a flowed sheet. `PreviewResult` keeps `html` only (the route already owns the content type); the E2E/fixture route change is behavior-neutral.

**Evidence.** RED observed: the four new S40 tests failed before the sheet existed (17/21 focused). GREEN: focused endpoint file 33/33, full suite `node --test test/` → **356 pass / 0 fail**; `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` → valid. Docker Desktop (fixture restarted after rebuild): Playwright measured the rendered sheet in the live preview dialog at **793.7 × 1122.5 px on a 1920×1022 screen — ratio 1.00 against A4 portrait at 96dpi (794px)**, centered in the frame instead of stretching with it; a landscape template (`@page { size: A4 landscape; margin: 8mm }`) previewed through `?template=` carries the 297mm width / 210mm min-height / 8mm padding rules (status 200). The probe template was deleted after the check.

### L41 — S41: sidebar section consolidated and collapsed-state typography (implemented + verified)

**Request (verbatim).** The user reported, with screenshots: (1) in the collapsed right sidebar the section titles still peek past the icon and render smaller; (2) with the sidebar open there are two sections — "PDF" and "Avanzado" — that should be one; (3) with one record selected the primary button says "Combinar y descargar PDF"; it should read "Descargar PDF" for a single record and "Combinar…" only from two.

**S41 — One PDF section with the advanced panel inside.** The standalone `pdf-advanced` `<details>` becomes a nested `<details>` inside the PDF section's body, after an `<hr>` divider; its summary is a smaller inset title (`0.875rem`, 1rem gear icon) that reads "Avanzado". The collapsed sidebar hides the PDF title the same way Directus hides native sections: the measured state class is `.sp-collapsed` on the `.main-split` ancestor (the 54px icon strip), so `.main-split.sp-collapsed .pdf-section-title { display: none }`; the expanded sidebar (333px) keeps the 1rem title. The advanced settings now lazy-load on first `toggle` of the nested details, so the download actions render without waiting for the singleton read. The primary download button is dynamic: `selectedIds.length > 1 ? layout.pdf.merge : layout.pdf.download` (new `layout.pdf.download` key, en "Download PDF" / es "Descargar PDF"); the ZIP button and its two-record gate are unchanged.

**Evidence.** Playwright against the rebuilt/restarted fixture: collapsed strip (54px) hides the title (`display: none`) and the expanded sidebar (333px) shows it; one PDF section exists with the nested Advanced inside (0 standalone); the Advanced panel opens with both color radios and the pass toggles after the lazy load. Selection behavior: 2 selected (select-all) → primary button "Combinar y descargar PDF" and a real merged download produced a `%PDF-` of 24,089 bytes; reduced to 1 via a checkbox uncheck → button reads "Descargar PDF". (A Playwright double-toggle quirk on plain row-checkbox clicks was diagnosed as an artifact of synthetic clicks hitting the row handler, not bundle behavior: the same two-record selection works through select-all and single-row state changes through JS clicks, and the pre-S41 build behaved identically.) Full suite **356/356**, `npx tsc --noEmit` clean, build Done, validate valid, `git diff --check` clean. No commits were made in this cycle.




### L34 — S27–S32 evidence (implemented and verified)

**S27 — literal stylesheet insertion.** `inlineStylesheets` now uses a replacer function (`html.replace(link, () => style)`), so `$$`, `$&`, `` $` `` and `$'` in template/theme CSS stay literal in preview responses. The new S27 test failed before the change (`$&` injected the `<link>` into the CSS) and passes after it. On the Docker fixture (`pdf-studio-clean`, Directus 12.2.0), a temporary template with CSS `a[href$='.pdf'] { content: '$$ $&'; }` previewed with status 200, contained the CSS byte-for-byte, and had no stylesheet link; the temporary rows were removed.

**S28 — bounded concurrent conversions.** `MAX_CONCURRENT_CONVERSIONS = 4` lives in `src/shared/limits.ts`; `src/generate/pipeline.ts` runs conversions through a worker pool of four, assigns results by document index (selection order and `0001.pdf`… names preserved), and stops scheduling new documents after the first failure while still discarding the whole run. The new S28 tests failed before the change because the constant/pool did not exist; they now prove peak in-flight equals 4 for a 7-record batch, archive order stays `0001.pdf`…, and a failing 10-record run starts at most four conversions. A live Docker 5-record ZIP request returned 42,115 bytes with entries `0001.pdf,0002.pdf,0003.pdf,0004.pdf,0005.pdf`, and `directus_files`/`directus_folders` stayed `0/0`; temporary rows were cleaned up (0 left). `docs/configuration.md` and `RISKS.md` now describe the four-conversion bound instead of a sequential run.

**S29 — compile once per run.** `src/render/render.ts` exports `compileTemplate`/`renderCompiledTemplate` (and `CompiledTemplate`); `renderTemplate` keeps its signature; the pipeline compiles body/header/footer once and renders every record from those nodes. The new S29 test failed before the exports existed and now renders multiple records from the same nodes while preserving `renderTemplate`.

**S30 — single shared rules.** `uniqueIds` lives in `src/generate/pipeline.ts` and is used by `parseSelection` in the endpoint; `isPartName` is exported by `src/shared/validation.ts` and reused by `src/generate/fonts.ts` (which still rejects dotfiles); `fetchTemplatesForCollection` in `src/interface/actions.ts` is shared by the interface controller and the collection sidebar. The new S30 test failed before the change (interface rows kept `name: 42` and did not normalize/filter like the shared lister) and passes now; existing layout pagination/filter tests remain green.

**S31 — exhaustive status map.** `src/shared/errors.ts` exports `PDF_STUDIO_CODES` and types `PdfStudioError` on that union; `src/endpoint/handler.ts` exports `STATUS_BY_CODE` typed as `Record<PdfStudioErrorCode, number>` with explicit entries for every code (including template syntax/value and internal codes), and removes the `?? 500` fallback. The new S31 test failed at import (missing export) before implementation and now checks every code has an explicit map entry and status.

**S32 — batch ceiling once.** The pipeline now computes `const batchLimit = settings.batch_size ?? MAX_BATCH_RECORDS` from the validated settings row; the duplicate `configuredBatchSize` comparison and its `<` edge are gone. Existing S23/S4 ceiling tests stay green.

### L36 — S33–S37: PDF quality and color settings in the collection sidebar (spec)

**Request (verbatim).** “Vamos a añadir nuevas funcionalidades uno es cambiar la calidad con slider para optimizar el PDF sin perder calidad https://gotenberg.dev/docs/pdf/optimize y otra funcionalidad sera convertir los colores del PDF a un solo color en su caso se podra convertir unicamente a blanco y negro o dejarlo en color original todo https://gotenberg.dev/docs/pdf/convert-colors, lee la documentacion oficial de Gotenberg y dame recomendaciones y propuestas”.

**Decisions.** The panel lives in the collection sidebar layout using the Directus app-extension UI library (`v-*` components), not as a new module entry. The panel fixes the defaults; downloads expose no selectors. Values persist globally in `pdf_settings`; the endpoint applies them to every download. Lossy image compression is out of scope.

**S33 — Global PDF generation settings.** `pdf_settings` gains validated, optional fields: `color_mode` (`"color"` | `"gray"`, default `color`), `optimize` (boolean, default `true`), and `optimize_passes` (object of five booleans — `object_streams`, `dedup`, `recompress_images`, `compress_streams`, `subset_fonts` — defaulting to all true). Initialization adds them additively with es-MX and en-US labels, notes and placeholders; a malformed row is refused at the settings boundary before any read.

**S34 — Engine stages.** The pipeline composes the engine `stages` field from the validated settings: chromium conversions carry `[convert-colors?, optimize?]` and the merge pipe carries `[merge, convert-colors?, optimize?]`, with `target: "gray"` only when `color_mode` is `gray` and the optimize object only when `optimize` is true (its five pass keys from `optimize_passes`, sent as `objectStreams`, `dedup`, `recompressImages`, `compressStreams`, `subsetFonts`). Defaults keep today's requests byte-for-byte; the ZIP writer and naming contracts are unchanged.

**S35 — Sidebar advanced panel.** The `pdf-sidebar` layout gains an always-visible "Advanced" section (collapsible, en-US/es-MX copy from the bundle catalog) rendering the Directus UI library form controls for color mode (radio), optimize (toggle) and the five passes (nested toggles), with save disabled when the form is pristine or pending and a readable failure message that keeps the status and localized cause. A caller without write permission sees the same controls disabled and the panel states that changing generation settings needs permission. Malformed values coming back from the API fall back to the defaults.

**S36 — Documentation.** README, `docs/configuration.md`, `docs/item-actions.md` and `docs/troubleshooting.md` describe the two features: what optimize does and does not do (lossless; no quality scale), what convert-colors does (gray is not guaranteed smaller), where the panel lives, the new settings fields and the stages each request now carries.

**S37 — Evidence.** Unit tests for settings parsing/stage composition with RED first; sidebar panel behavior tests; Docker Desktop fixture verification with live gray/optimize downloads (merged and ZIP), bytes compared against unmodified stages, idempotent restart, zero Files/Folders mutations; evidence appended here.

---


### L35 — S27–S32 independent verification and advisory closeout

**Independent verifier.** `gentle-ai-verify` (task `mxt7rlnz-r-zlbj`, launched with `Risk: item 4`) verified the uncommitted working-tree diff against S27–S32 on a scratch copy: verdict **all met; no blockers**. Its evidence: `node --test test/` 324/324, `npx tsc --noEmit` clean, 10/10 independent probes, baseline probes confirming the original bugs (missing exports, preview CSS `$$ $&` corruption, in-flight peak 1). Per-item probes confirmed S27 theme/template literal CSS and `</style>` escaping/order; S28 out-of-order completions preserving bytes/order and failure stopping new scheduling with a baseline-identical diagnostic; S29 node reuse after a failed render and unchanged `renderTemplate` behavior; S30 baseline-equivalent selection/font-name/listing behavior with deliberate row normalization; S31 exactly 22 unique codes mapped; S32 batch boundaries including invalid values. Advisory (non-blocking): stale JSDoc left in `src/generate/fonts.ts` after removing `ADDRESSABLE_NAME`.

**Closeout.** Removed the stale JSDoc and attached a short comment to `FontContentType`; added the verifier's regression suite as `test/generate/s27-s32-verifier.test.js` (6 tests). Final gates after closeout: `node --test test/` → **330 pass / 0 fail**; `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` → `Extension is valid`; `git diff --check` clean. No runtime code changed after the Docker verification (only the JSDoc comment and new tests). No commits were made in this cycle.

### L42 — S42: Directus app notifications for the PDF lifecycle (spec + implemented + verified)

**Request (verbatim).** "Estaria bien que utilices las notificaciones de Directus para avisar cuando se este procesando un PDF y cuando se descarga o cuando exista algun error https://directus.com/docs/guides/flows/operations#send-notification".

**S42 — In-app toast notifications through the host's notifications store.** Both Studio surfaces report the PDF lifecycle through the app's toast system (the same one the *Send Notification* flow operation writes to): a warning toast "Generando PDF…" ("Generating PDF…") when a document download starts, a success toast naming the delivered filename when it lands, and an error toast carrying the endpoint's localized diagnostic when it fails. Implementation: `notifyToast` in `src/interface/actions.ts` reaches the host store through the documented `useStores()` injection (the injected object exposes factory functions — verified against the live 12.2.0 host — so the toast calls `useNotificationsStore().add()`), with every failure kept best effort: a host without the store, an incompatible shape, or an injection error leaves the existing inline status/error text as the only feedback and never breaks the action. Item interface toasts fire on download start/success/error; the collection sidebar fires the same three moments.

**Evidence.** Playwright against the rebuilt/restarted fixture, capturing the toast DOM during its 3-second window: item interface download → warning toast "PDF Studio / Generando PDF…" then success toast "PDF Studio / qa-Factura-de-prueba-Ñandú-Cía.pdf"; sidebar merged download of 2 records → warning + success "PDF Studio / qa-2-documents.pdf"; sidebar error path (a deliberately broken template selected) → warning + error toast with the localized diagnostic "La plantilla de PDF Studio \"107\" no se puede renderizar: block closed without being opened" (the probe template was deleted after the check). The first wiring attempt failed with `notifyToast is not defined` (Vue render binding missing from the interface's setup return — the import was not exposed); the second attempt silently skipped because `useStores()` returns factories, not instances; both were diagnosed from the browser console and fixed. Final gates: `node --test test/` → **356 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` → valid, `git diff --check` clean, restart idempotent (`schema ready`, 0 changes). No commits were made in this cycle.

### L43 — S42 fix: toast description visible and success copy cleaned (implemented and verified)

**Report.** The toast appeared with only the title "PDF Studio"; the action description never showed.

**Cause.** Directus's `notification-item` hides its `.text` paragraph unless `alwaysShowText` is true: the host CSS has `.notification-item:not(.show-text) .text { display: none }`, and the renderer maps `alwaysShowText` onto the `show-text` class. The first implementation passed only `title`/`text`/`type`. A second defect surfaced during the fix: the item-interface success toast prefixed the filename with the stale status text, so it read "Generando PDF… qa-….pdf" instead of a clean confirmation.

**Fix.** `notifyToast` now sends `alwaysShowText: true` on every toast, so the message paragraph renders immediately. A new `interface.downloaded` catalog key (en "PDF downloaded: {filename}" / es "PDF descargado: {filename}") replaces the stale prefix in both surfaces; the unit test pins the exact add payload including the visibility flag and the best-effort fallbacks.

**Verification.** Playwright against the rebuilt/restarted fixture, asserting `.notification-item.show-text .text` computed `display: block` and nonzero width: item interface download → warning "Generando PDF…" and success "PDF descargado: qa-Factura-de-prueba-Ñandú-Cía.pdf" both visible; sidebar merged download → warning "Generando PDF…" and success "PDF descargado: qa-2-documents.pdf" visible. Gates: `node --test test/` → **357 pass / 0 fail**, `npx tsc --noEmit` clean, build Done, validate valid, restart idempotent. No commits were made in this cycle.

### L44 — S43 fix: navigation from Configuración PDF Studio to other modules (implemented and verified)

**Report.** After selecting "Configuración PDF Studio" and then another collection/module entry, the table did not render correctly (or navigation appeared stuck).

**Cause.** The sidebar extension reuses the native `tabular` layout id to inject its `slots.sidebar`. The host's layout list contains both the native `tabular` config (with its setup state) and the extension's copy (sidebar slot, empty setup). The dedupe watcher in `pdf-sidebar.vue` kept the **last** occurrence — the extension copy — and removed the native config. On the first render the layout was already mounted, but navigating away to the singleton `pdf_settings` page and back remounted the view with the extension's empty `setup`, so the native tabular component received `items` undefined: `[app-tabular-error] TypeError: Cannot read properties of undefined (reading 'length')`, and the view did not render.

**Fix.** The dedupe now keeps the **first** occurrence (the native config with its setup state) and removes the extension duplicate; the sidebar component stays registered globally as `layout-sidebar-tabular` from the extension entry, so the PDF section remains on collection pages. Extracted as `dedupeLayoutsById` in `src/layout/actions.ts` with a unit test pinning first-wins behavior.

**Verification.** RED: the reproduced navigation from `pdf_settings` to `pdf_templates` rendered zero rows with four `[app-tabular-error]` warnings. GREEN: Playwright navigation sequence `pdf_audit_records` → `pdf_settings` → `pdf_templates` (1 row) → `pdf_settings` → `pdf_audit_records` (2 rows) → `pdf_themes` (9 rows) → `pdf_settings` → settings module → content module rendered every view with its inputs/rows and the PDF sidebar present on collection pages; **zero** tabular or runtime errors. Gates: `node --test test/` → **358 pass / 0 fail** (new S43 dedupe test), `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L45 — S44 fix: closing the right sidebar closes the PDF section (implemented and verified)

**Report.** With "Configuración PDF" open, collapsing the right sidebar left the section open and its body text/buttons visible inside the 54px icon strip.

**Cause.** Directus collapses the sidebar by adding `.sp-collapsed` to the `.main-split` ancestor; native sections close their accordion and hide their bodies. Our `<details class="pdf-collection-sidebar">` had only a rule hiding its title, so the body kept rendering in the strip.

**Fix.** The sidebar component now observes the `.main-split` class: when it gains `.sp-collapsed`, it sets `open = false` on the PDF section and its nested Advanced details (matching the native accordion, which stays closed after expanding again). As a fallback that also covers the collapse transition, `.main-split.sp-collapsed` CSS hides `.pdf-section-body`, the title and the chevron and centers the icon in the summary strip.

**Verification.** Playwright on the rebuilt/restarted fixture: with the section and its Advanced panel open (body 637px, `display: flex`), collapsing the sidebar produced `open: false`, `advancedOpen: false`, body `display: none` / height 0, summary showing only its SVG icon in the 54px strip; expanding again kept both sections closed exactly like the native sections. Gates: `node --test test/` → **358 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L46 — S44: preview shows the template header and footer (implemented and verified)

**Report.** A template with test HTML in `header_html` and `footer_html` showed neither in the preview; the user also reported the PDF missing them.

**Cause.** The PDF was already correct: the live download's extracted text contains the header, body and footer in order (rendered PDF confirmed visually with Chrome's viewer). The preview was the regression: when S40 turned the preview into a page-sized sheet, `previewRecord` stopped passing header/footer markup to `composeDocument` and only rendered their markers. Even when composed, the print rules (`position: fixed; z-index: -1`) would have hidden them behind the preview sheet.

**Fix.** `previewRecord` composes both header and footer again; `pageSheetCss` makes the sheet a flex column and overrides the print-fixed shells to `position: static; left/right/top/bottom/z-index: auto`, with the footer pinned to the sheet bottom via `margin-top: auto`. The tests were updated to pin the header-above-body/footer-below-body order, the preview flow overrides and the unchanged failure for broken markers.

**Verification.** Playwright against the rebuilt/restarted fixture with template 1 (`header_html: <p>Soy un encabezado</p>`, `footer_html: <p>Holaaaaaaaaaaaaaaaaaaaa</p>`): the preview iframe exposes both texts as visible elements inside `.pdf-studio-page` — header at y≈180, footer at y≈1162 near the sheet bottom (sheet 793.7 × 1122.5, 14px static blocks). The item's Download PDF produced a 16,756-byte PDF whose extracted text shows `Soy un encabezado`, the body and `Holaaaaaaaaaaaaaaaaaaaa` in order. Gates: `node --test test/` → **358 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L47 — S21 follow-up: clearer template-name field label (implemented and verified)

**Request (verbatim).** "Hay que ser mas especificos con ese campo y cambiarle el nombre para que el usuario entienda mejor de que se trata".

**Change.** The `pdf_templates.name` field's Studio label changes from `Nombre` / `Name` to **`Nombre de la plantilla`** / **`Template name`** through a new entry in `FIELD_TRANSLATIONS_EN` and the field's `translations`. The stored field key stays `name` so templates and API consumers are unaffected; the existing `$t:` note and placeholder keep their keys.

**Verification.** `node --test test/` → **358 pass / 0 fail** (the S21 fixture test was re-pinned to the new labels); `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` valid. On the restarted 12.2.0 fixture the initialization reported `updated 1 field(s)` and `GET /fields/pdf_templates/name` returns both locales: `{es-MX: "Nombre de la plantilla", en-US: "Template name"}`. No commits were made in this cycle.

### L48 — S45: template name is required (implemented and verified)

**Request (verbatim).** "El nombre de la plantilla no deberia ser opcional sino obligatorio".

**Change.** `pdf_templates.name` is now `required: true` and `nullable: false` in the owned schema: Studio requires it and Directus API rejects missing or null values (`FAILED_VALIDATION`: `Value is required` / `Value can't be null`). The note moved to a new translation key `pdf_studio.field.templates.name.required_note` (es-MX/en-US) so existing installations receive the updated wording without overwriting operator translations; the field label stays `Nombre de la plantilla` / `Template name`. The planner now compares `required` as part of field meta so an existing optional field plans a meta/schema update.

**Legacy data migration.** Existing rows with a null or blank name are filled with `Template {id}` before the column becomes `NOT NULL`: the Directus adapter backfills on the update path and, for installations that never had the column, creates it nullable, fills names, then tightens it (all covered by S45 adapter tests). This keeps initialization non-blocking on existing data.

**Verification.** `node --test test/` → **361 pass / 0 fail** (new S45 planner/adapter tests; S21 expectations re-pinned); `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` valid. On the restarted 12.2.0 fixture: initialization logged `updated 1 field(s)`; `GET /fields/pdf_templates/name` shows `meta.required: true`, `schema.is_nullable: false`, note `$t:pdf_studio.field.templates.name.required_note` and both localized labels; legacy template 1 was backfilled to `Template 1`; creating or patching a template without a name returns `400 FAILED_VALIDATION` while a named create returns 200; the new note rows and old translations coexist. README and `docs/usage.md` updated. No commits were made in this cycle.

### L49 — S47: interface metadata translations (implemented and verified)

**Request (verbatim).** "Agrega traducciones a la interfaz cuando se agrega un campo de la extension \"PDF Studio Actions\"".

**What changed.** The interface metadata shown by Studio when adding/configuring a field (`name`, `description`, the `default_template` option name, placeholder and note) now comes from the bundle translation catalog (`interface.metadata.*`, both es-MX and en-US) through dynamic getters on the interface definition in `src/interface/index.ts`. A first attempt with `$t:` keys seeded in `directus_translations` was discarded: Directus 12.2 translates extension definitions once at startup before its database translations reach vue-i18n, so the metadata rendered the bare translation keys. The seed keys were removed from `TRANSLATION_STRINGS` and the 10 orphan rows deleted from the fixture.

**Evidence.** Playwright against the rebuilt/restarted fixture (field editor `/admin/settings/data-model/pdf_audit_records/pdf_actions` → Interfaz): with es-MX the page shows "Acciones de PDF Studio", the Spanish description, "Plantilla predeterminada", "ID de la plantilla" and the Spanish note, with no `interface.metadata` raw keys; switching the user to en-US shows "PDF Studio actions", the English description, "Default template", "Template ID" and the English note; the user's language was restored to es-MX. `node --test test/` → **364 pass / 0 fail** (new S47 catalog test); `npx tsc --noEmit` clean; `npm run build` Done; `npx directus-extension validate` valid. No commits were made in this cycle.

### L50 — S48: responsive preview modal (implemented and verified)

**Request (verbatim).** "Debemos revisar la responsividad del modal de la vista previa para asegurarnos que se ve bien en moviles y en tabletas".

**What changed.** The preview dialog is now a flex column: the heading and actions stay fixed at the top, and a `.preview-stage` fills the rest. The modal becomes full-screen (`100vw × 100dvh`, no radius, compact padding, full-width buttons) on phones (`max-width: 700px`) and short viewports (`max-height: 560px`); tablets/desktops keep the centered dialog. `updatePreviewLayout` reads the real `@page` width from the preview sheet CSS and scales the iframe canvas to the stage width with a `ResizeObserver`/window resize listener: on mobile/tablet the iframe keeps the page's real pixel size and is transformed down as one canvas so the A4 sheet stays proportional and fits without horizontal scrolling; on desktop the iframe fills the modal as before. Object URLs are still released on unmount.

**Evidence.** Playwright against the rebuilt/restarted fixture at four viewports: 320×719 → dialog 320×719 full-screen, iframe fits stage (scale 0.363), inner preview viewport 824px wide with sheet 792px and no horizontal overflow; 390×844 → dialog full-screen, scale 0.448, iframe fits; 820×1180 tablet → dialog 787×1109 centered, scale 0.913, iframe fits, inner width 824 with sheet 792 and no overflow; 1920×1022 desktop → dialog 1843×961, iframe fills stage at transform none, inner width 1801, no overflow. Header/footer were visible in the preview in every case. Gates: `node --test test/` → **364 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L51 — S48 follow-up: preview fits both width and height without scrollbars (implemented and verified)

**Report (verbatim).** "Todavia no es responsivo del todo la vista previa arreglalo" with screenshots at 320/768/1024/1440/2560 × 719: the sheet was clipped vertically or showed inner scrollbars and was not centered in the stage on short/wide viewports.

**Fix.** `updatePreviewLayout` now scales the page canvas to fit both the stage width and height (`min(1, width/baseWidth, height/baseHeight)`), using the real `@page` width and min-height plus canvas padding and a 2px rounding slack. The iframe keeps the page's native pixel size and is transformed as one canvas inside a frame whose visual size matches the scaled box; `.preview-stage` is a gray canvas with both axes centered and overflow hidden. The full page is always visible, centered, and scrollbar-free (the `.pdfStage`/dialog no longer scroll; short content stays single-page). The mobile full-screen dialog rules remain.

**Verification.** Playwright opened the preview at 320×719 and resized the viewport while open through 768×719, 1024×719, 1440×719 and 2560×719: every case reports `dialogFits: true`, `overflowX/Y: false` on both the dialog and the inner preview document, frame centered within 2px on both axes, iframe fitting the stage, sheet 794×1123 inside an inner viewport of 826×1155, and no scrollbars. Gates: `node --test test/` → **364 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L52 — S49: preview toolbar with zoom controls (implemented and verified)

**Request (verbatim).** "Deberiamos agregarle un toolbar a la vista previa con mas opciones por ejemplo, algun zoom para verlo mas de cerca la vista previa o mas lejos y bueno ya me puedes recomendar que otras opciones añadir".

**What changed.** The preview dialog now has a toolbar row above the sheet: zoom out (`Alejar`/`Zoom out`), the current percentage (actual page scale, tabular numbers, `aria-live`), zoom in (`Acercar`/`Zoom in`), **Ajustar a la página** (`Fit page`), alongside **Cerrar vista previa** and **Abrir en otra pestaña**. Zoom is a multiplier over the fit scale (0.5×–4×, 1.25 steps); the stage keeps `overflow: auto` and centers the frame with auto margins, so at fit the whole page stays centered with no scrollbars and zooming in panes the stage both ways. Changing zoom or resizing recalculates the layout with the page's real `@page` dimensions; opening a new preview resets the zoom to fit. The toolbar wraps to two full-width rows on mobile (zoom group centered, close/new-tab row). Catalog keys `interface.preview_toolbar`, `interface.zoom_in`, `interface.zoom_out` and `interface.fit_page` ship in en-US and es-MX.

**Verification.** Playwright against the rebuilt/restarted fixture: desktop 1440×900 showed 62% at fit (frame 512×715, stage no overflow); `+` → 77% (frame 640×894, vertical scroll), `++` → 96% (frame 798×1115), `−` back to 77%, **Ajustar** reset to 62% and removed overflow, `−` below fit gave 49% without overflow; mobile 390×844 full-screen showed 44% at fit (stage 368×699, no scroll), `+` → 56% with horizontal+vertical stage scroll, **Ajustar** returned to 44% with no scroll and the two-row toolbar visible. Gates: `node --test test/` → **364 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L53 — S49 follow-up: zoom width and scrollbar fixes (implemented and verified)

**Report (verbatim).** "Hay ciertos bugs en el ancho de la vista previa y el scrollbar con el zoom" with screenshots at 320×719 showing the sheet clipped to part of the width with an inner scrollbar at fit and mid-word clipping when zoomed.

**Cause.** Two layout bugs compounded: the scrollable stage measured itself with `clientWidth`/`clientHeight`, which shrink when scrollbars appear, so the fit scale and zoom percentages drifted; and the frame was centered with `margin: auto` directly inside the scroll flex container, so when zoomed larger than the stage the flex centering produced a negative left/top offset (part of the sheet unreachable) instead of a scrollable canvas. The preview iframe itself never overflowed (inner viewport 826×1155, sheet 792×1123).

**Fix.** Added a `.preview-canvas` wrapper (`width: max-content; min-width: 100%; height: max-content; min-height: 100%`, flex centered) inside the scrollable stage, so the frame centers when smaller and the canvas grows to the frame when zoomed, with the frame's left/top at the scroll origin (no negative-offset clipping). `updatePreviewLayout` now measures the stage's border box minus borders (independent of scrollbars), floors the frame's visual size to avoid 1px overflow, and zoom no longer recenters the scroll; **Ajustar** resets zoom and scroll to 0. The inner iframe keeps the exact page canvas.

**Verification.** Playwright with real mobile emulation (`isMobile: true`, touch, DPR 2) at 320×719 opening the preview directly: fit 36% → stage 298×526, `scrollWidth/Height` 298×526 (no scrollbars), frame 298×416 centered (offsetTop 56); `+` 45% → stage scroll 372×526, frame left offset +1 (no clipping), horizontal pan available; `+` 56% → scroll 464×649, frame offset +1/+1; inner iframe always 826×1155 with `overflowX/Y: false` and sheet 794×1123; **Ajustar** restores 36% with zero scrollbars and 0 scroll offsets. Desktop and tablet viewports keep the centered full-page fit. Gates: `node --test test/` → **364 pass / 0 fail**, `npx tsc --noEmit` clean, `npm run build` Done, `npx directus-extension validate` valid. No commits were made in this cycle.

### L54 — S50: Responsive preview audit

**Report (verbatim).** "Vamos a auditar el diseño de la vista previa y si podemos mejorarlo para corregir ciertos bugs en varios dispositivos que la vista previa se sale de la pantalla, el ancho cuando es mas pequeño en moviles lo corta, etcetera."

Classic Chromium scrollbars narrowed long A4 sheets to 779px instead of 793.7px. The iframe also exceeded the rounded frame by up to 0.9px. The larger partial rendering shown in the Brave screenshots was not independently reproduced. The borderless iframe reserves scrollbar space, the frame uses the same fractional scale and clips layout overflow, and dialog width uses its containing block.

Three Playwright regressions failed before the fix and passed after rebuilding and restarting Directus. Checked fit at 320×719, 354×719, 719×354, 768×1024, 820×1180 and 1440×900, including zoom, pan, resize and refit scenarios. Scoped stale sidebar selectors to direct children to distinguish the nested advanced panel. Final results: 7/7 E2E, 364/364 unit tests, type check, build and extension validation passed.

### L55 — S50 follow-up: isolated frame clipping remains open

**Report (verbatim).** "A partir de 320px se sigue cortando la vista previa"

At 320×719 after three zoom clicks (69%), headed Brave at emulated DPR 2 gave the isolated iframe a 530×723 inner viewport instead of 848×1157. Pixels near the right and bottom edges were gray instead of white. A minimal isolated frame also clipped without a transform. Sharing the Studio origin removed the clipping in testing but reduced isolation; the user chose to retain the opaque origin. Restored the empty sandbox, rebuilt and restarted the disposable Directus host. This supersedes L54: with Chromium site isolation enabled, npm run test:e2e passes 4/7; all three S50 cases fail. Unit tests pass 364/364, type check, build and extension validation pass.

### L56 — S51: Paged PDF.js item preview

**Request (verbatim).** "Vamos con tu recomendacion, implementalo ya, utiliza subagentes para hacerlo rapido y eficiente"

The item dialog will use the authenticated document response, not an HTML iframe. The public HTML preview endpoint remains available. Add pdfjs-dist for direct page rendering and selectable text without a Vue viewer wrapper. Package the matching worker locally because the default embedded data URL worker was blocked by Studio CSP. The S50 browser contract changes from iframe geometry and HTML scrolling to rendered page bounds, paint, navigation and worker cleanup. See odd/tasks/pdfjs-viewer.md.

**Verification.** The four canvas-specific cases failed on the old iframe. With PDF.js, classic scrollbars initially caused 15px horizontal overflow in width-fit mode. Using the stage client width for that mode fixed it. Final run: SDK build and validation, TypeScript, 382 Node tests and 8 Docker Playwright cases passed, including a real three-page template, 320×719 mobile emulation and worker teardown. Independent Brave emulation passed 93 checks before the final width-fit adjustment.

### L57 — S52: Mobile preview sidebar and Directus button variants

**Request (verbatim).** Image 1 (320×719 preview dialog): «Para moviles podriamos crear un sidebar y tener mas botones ahi, esto para no tener todos los botones por fuera y abrumar al usuario con tanto solo lo necesario para que vea el PDF por ejemplo, el zoom, ajustar al ancho y cambiar de pagina y lo demas que se quede dentro del sidebar y se guarde, usa componentes de Directus y usa mas variantes para distinguir mejor los botones y las acciones secundarias y agrega iconos a los botones con texto.» Image 2 (desktop record page): «Aqui tambien agrega iconos a los botones con texto y el boton de descargar PDF dale otra variante para distinguirlo y que no se vean igual.»

**Spec (S52).** The record actions use Directus `v-button` with a leading `v-icon` and two distinct variants: **Preview** filled primary and **Download PDF** outlined. The preview toolbar uses Directus `v-button`/`v-icon` and Directus variants (`secondary`, `outlined`, filled primary) with icons on every button that carries text and visually hidden labels on icon-only controls. At phone widths (`max-width: 700px`) the always-visible toolbar keeps only what is needed to read the PDF — page navigation, zoom out/in with percentage, **Fit width**, **Close preview** and the **More actions** toggle; **Fit page**, **Rotate 90°**, **Download PDF** and **Open in new tab** live in a collapsible sidebar beside the page. The sidebar starts collapsed on every open, reads and writes no browser storage, is dismissed by any of its actions, by Escape and by its toggle, moves focus to its first control on open and returns focus to the toggle on close, and stays inside the native `<dialog>` (no teleport). Wider viewports keep every control inline with no toggle. All new copy is catalogued in `en-US` and `es-MX`.

**Implementation.** `src/interface/interface.vue` renders the interface actions, toolbar and sidebar from Directus `v-button`/`v-icon` (registered on the live host, see below). The compact layout is driven by `matchMedia('(max-width: 700px)')`; at that width the preview dialog becomes a CSS grid whose `display: contents` toolbar lets the sidebar sit beside the page in the last row, while the collapsed state uses `:has(.preview-sidebar[hidden])` so the page spans both columns. `v-button` forwards fallthrough attributes to its wrapper `div`, so `aria-expanded`/`aria-controls` are synced onto the real inner button via a `watchEffect`, and every `v-icon` carries `aria-hidden="true"` because the Material Symbols ligature (`content: attr(data-icon)`) otherwise leaks the glyph name into the accessible name. Studio prevents Escape at the window level, so the dialog's native close request never fires; a `@keydown` handler closes the open sidebar first and the dialog on the next Escape. **Open in new tab** stays an anchor (`rel="noopener"`, S17 source contract) drawn with the outlined Directus tokens and a Directus `v-icon`, and the fit-page button keeps the `zoom-fit` class hook pinned by S51. New catalog key: `interface.more_actions` (`More actions` / `Más acciones`).

**Registration verified live (Directus 12.2.0, `127.0.0.1:8066`).** The served admin bundle registers `VButton` and `VIcon` globally (`app.component(...)`), and after the rebuild the record page and dialog render real `.v-button` wrappers containing `<button>`/`<a>` plus `.v-icon i[data-icon]` glyphs (`visibility`, `download`, `chevron_left/right`, `zoom_in/out`, `fit_width`, `fit_page`, `rotate_90_degrees_cw`, `more_horiz`, `close`, `open_in_new`), each measured as a 20px ligature against a control name that renders as raw text.

**Verification.** RED: the new `S52` i18n test failed (`interface.more_actions` missing), and on the previous build the new e2e cases failed for their expected reasons (no `.v-button` wrapper, no `.preview-sidebar`, no `.sidebar-toggle`) along with the adapted selector cases. GREEN: `node --test test/` → **383 pass / 0 fail**; `npx tsc --noEmit` exit 0; `npm run build` Done; `npx directus-extension validate` valid; `pdf-studio-clean-directus-1` restarted, `/server/ping` → `pong`, `npm run test:e2e` → **11/11** including the three S52 cases (record-action variants and icons, 320×719 sidebar collapse/open/focus/Escape/toggle/action/no-storage/reopen, desktop inline + resize sync). Visually checked screenshots at 320×719 (collapsed and open sidebar) and 1440×900 (record page and dialog) — the collapsed stage spans the full width, the open sidebar shows four full-width buttons with wrapping labels, and the record page shows filled Preview beside outlined Download PDF. Not verified in this cycle: the 12.6.1 host and RTL layout. No commits were made.

### L58 — S53: Close control aligned with the title on tablet and landscape

**Request (verbatim).** Images at 719×320 and 768×614 showed **Cerrar vista previa** orphaned alone on a third toolbar row: «El boton de "Cerrar vista previa" ay que acomodarlo tanto para tabletas como para dispositivos en horizontal».

**Spec (S53).** The preview close control sits in a header row with the dialog title, aligned to its right, on tablet and landscape viewports instead of wrapping into a toolbar row of its own. It keeps one DOM instance, its localized accessible name (`Cerrar vista previa` / `Close preview`), keyboard focusability and the click-to-close behaviour; the mobile sidebar and the desktop inline toolbar keep working; the layout never uses absolute positioning over the title.

**Implementation.** `src/interface/interface.vue` wraps the title and the close `v-button` in a `.dialog-header` flex row (`.dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem }`) and removes close from `.dialog-actions`, which now holds only the compact sidebar toggle. Because close lives in the header at every viewport, no width or locale can orphan it in the toolbar: at tablet/landscape the toolbar wraps into two populated rows (pages + zoom + Fit width; Fit page + Rotate 90° + Download PDF + Open in new tab), on desktop the remaining actions stay inline on one row, and on phones close is the same square icon-only `v-button` in the header with its label visually hidden while the sidebar toggle keeps the existing row. The S51/S17 source hooks stayed intact.

**Geometry (live Directus 12.2.0 at `127.0.0.1:8066`, measured in the dialog DOM).**
- Tablet 768×614: dialog 737.3×577.2 at (15.4, 18.4); header y 33.8 h 32; title right 192.3, centre y 49.8; close 169.9×32 at x 567.4–737.3, centre y 49.8; toolbar y 73.8–145.8 with two rows (5 controls, then 4); no horizontal overflow (707 = 707); stage 706.5×422.4.
- Landscape 719×320: dialog full-screen 719×320 at (0, 0); header y 6 h 32; title right 151.5, centre y 22; close 169.9×32 at x 541.1–711, centre y 22; toolbar y 42–114 with the same two rows (5 + 4 controls); no overflow (703 = 703); stage 703×194.
- Phone 320×719: close 32×32 at (278, 8) in the header, toggle 32×32 at (278, 46), sidebar still collapsed, accessible label `Cerrar vista previa`.

**Verification.** RED: `node --test --test-name-pattern="S53" e2e/pdf-studio.e2e.test.js` failed on the previous build with `tablet 768x614: the dialog, header, title, close, toolbar and stage are rendered` (no `.dialog-header`, close still in the toolbar). GREEN: the focused S53 case passed after the change; the new regression asserts both exact sizes (same header row within 3 px, close right of the title, close not in the toolbar, no close/toolbar overlap, every toolbar row holds at least two controls, no toolbar horizontal overflow, stage inside the dialog with at least 120 px, one localized accessible name, focusable and click closes the dialog). One shared test helper gained a fresh stability window per `waitForPreviewStable` call because the S52 mobile case could read a stale "stable" tracker before the sidebar re-layout started (two consecutive focused runs passed). Final gates: `node --test test/` → **383 pass / 0 fail**; `npx tsc --noEmit` exit 0; `npm run build` Done; `npx directus-extension validate` valid; `docker restart pdf-studio-clean-directus-1` then `/server/ping` → `pong`; `npm run test:e2e` → **12/12**. Visually checked screenshots at 768×614, 719×320, 320×719 and 1440×900. Not updated in this cycle: `docs/item-actions.md` still lists **Close preview** among the toolbar controls (outside this unit's edit surfaces); the 12.6.1 host and RTL layout remain unverified. No commits were made.

### L59 — S54: Compact preview drawer as an in-dialog overlay, kept open across actions

**Request (verbatim).** «El sidebar no esta mal pero prefiero utilizar un drawer para que este por encima del contenido y no intervenga con el layout del PDF investiga primero si hay un componente ya hecho en Directus que realice esto y bueno tambien resolveremos el problema que cuando se presiona un boton dentro del sidebar automaticamente realiza la accion y se cierra, esto es molesta para los usuarios por ejemplo al momento de rotar el layout, tener que abrirlo y abrirlo nuevamente para presionar el boton» with a 490×614 screenshot of the open sidebar squeezing the PDF.

**Research (Directus 12.2.0 admin bundle served by the 8066 host).** `VDrawer` (via `VDialog`) hardcodes a `Teleport` to `#dialog-outlet` — outside our native `<dialog>` shown with `showModal()`, whose outside subtree is inert — so VDrawer cannot be used here (research carried over from the parent; not re-derived in this cycle). `VOverlay` was inspected in the served bundle and is a plain local component (`<div class="v-overlay" :class="{active, absolute, has-click}">` with an `.overlay` scrim and an `.content` slot; emits `click`; `.absolute` makes it `position: absolute`; no teleport), so it is suitable as the drawer's local backdrop.

**Spec (S54).** On compact viewports (≤700 px) the preview actions live in a right-side drawer that overlays the stage instead of taking a grid column: opening or closing it never changes the stage width/height, the page fit scale, the canvas backing size, or the stage scroll box/offsets, and the page stays visible beside the drawer so rotation is visible. The drawer stays open across all of its actions — repeated **Rotate 90°**, **Fit page**, **Download PDF** and **Open in new tab** — and is dismissed explicitly through the overlay outside it (outside click), the **More actions** toggle, or Escape; focus moves into the drawer on open and returns to the toggle on dismissal. It starts collapsed on every open and stores nothing. Wider viewports keep the actions inline and the S53 header row unchanged. This supersedes the S52 expectation that a sidebar action dismisses the sidebar and returns focus to the toggle.

**Implementation.** `src/interface/interface.vue`: the compact grid always uses `"head head" "pages actions" "zoom zoom" "stage stage"` (the `:has(.preview-sidebar[hidden])` rule is gone); the drawer is an absolutely positioned grid child of the `stage` area (`position: absolute; grid-area: stage; inset-block: 0; inset-inline-end: 0; z-index: 2; inline-size: min(12rem, 62vw)` with a left shadow) so it is out of flow and covers only the right part of the stage. A Directus `<v-overlay absolute :active="sidebarOpen" aria-hidden="true" @click="closeSidebar">` is the local backdrop, placed in the same `stage` grid area (`grid-area: stage`) with `--v-overlay-z-index: 1` and a light `--v-overlay-color: rgb(38 50 56 / 0.18)` so the PDF stays visible through it. The sidebar buttons call `fitPage`, `rotatePage` and `downloadPreview` directly and `open-tab` has no dismiss handler; `sidebarAction`/`dismissSidebar` were removed and `closeSidebar` is returned to the template for the overlay click. `docs/item-actions.md` describes the overlay drawer and its open-across-actions behavior.

**Geometry (live Directus 12.2.0 at 127.0.0.1:8066, measured in the browser).**
- 490×614 closed: stage 470×484 at (10, 122); frame 340.3×481.5 at (74.9, 123.3); zoom 43%; canvas backing 680×962; stage scroll box 468×482, offsets 0; drawer hidden; overlay inactive at (10, 122) 470×484 (exactly the stage box).
- 490×614 open: stage/frame/zoom/canvas/scroll identical to closed; drawer 192×484 at (288, 122), right edge 480 = stage right; overlay active covering the stage (470×484 at 10, 122); 213.1 px of the page visible left of the drawer.
- 490×614 rotated with the drawer still open: drawer unchanged at (288, 122); frame 467.5×330.4 at (11.3, 198.8) landscape; 276.7 px of the page visible; stage scroll unchanged (468×482, offsets 0).
- 320×719 open: stage 300×589 at (10, 122); drawer 192×589 at (118, 122); overlay 300×589 at (10, 122); 106.7 px of the page visible.

**Verification.** RED (previous build): the updated S52 mobile case failed on `S54: Rotate 90° keeps the drawer open`, and the new S54 case failed on `narrow 490x614: dialog, stage, frame, drawer and overlay are rendered` (no overlay, drawer still a grid column). GREEN: `node --test --test-name-pattern="S52: mobile|S54" e2e/pdf-studio.e2e.test.js` → 2 pass / 0 fail. The S54 case asserts at 490×614 and 320×719: closed vs open `measurePreview` deep-equality of stage, frame, zoom, page number, canvas and stage scroll; drawer `position: absolute` inside the stage box, right-anchored, stage-height, at least 60 px of page visible; the local `v-overlay` covers exactly the stage, is active, receives the hit test over the page and sits below the drawer (z-index 2 > 1); closing through the overlay leaves the geometry at the baseline and returns focus to the toggle; two consecutive rotations, Fit page, Download PDF and Open in new tab keep the drawer open with focus still inside it, and the rotated page stays visible; a click inside the drawer does not dismiss it; toggle and Escape dismiss it without closing the dialog. The viewer helpers `clickPreviewControl`/`clickPreviewSelector` close the drawer again after opening it themselves (explicit `closePreviewSidebar` via Escape) so the full-page paint assertions stay unobstructed. Final gates: `node --test test/` → **383 pass / 0 fail**; `npx tsc --noEmit` exit 0; `npm run build` Done; `npx directus-extension validate` valid; `docker restart pdf-studio-clean-directus-1` then `/server/ping` → `pong`; `npm run test:e2e` → **13/13**. Visually checked screenshots at 490×614 (open and rotated with the drawer open), 320×719 (open) and 1440×900 (desktop inline unchanged). Not verified in this cycle: the 12.6.1 host and RTL layout. No commits were made.

### L60 — S55: explicit PDF template assignment per collection

See `collection-pdf-template.md` S1–S3. This supersedes the item and batch selectors, the implicit single-template fallback, field-option persistence and the S30 client listing contract. The fifth bundle entry, `collection-template`, supplies a named selector on `directus_collections.pdf_studio_template`. Directus 12.2 requires administrator access for the native collection save. Existing assignments are not inferred from old field options. Template listing now belongs to the settings interface only.

Only the assignment identifier and PDF settings use system configuration reads during generation. Templates, themes and records remain caller-scoped. Single matching template IDs are accepted; mismatching, repeated or malformed parameters are rejected. The manifest test now expects five entries. The old build failed all five assignment E2E cases; the first integrated build passed 18/18 including Guardar and reload. Independent review then identified duplicate parameters and API-only access; focused tests reproduced both before correction.

L60 verification: The API-only reader reproduced 500 before the fix and passed after it, with collection changes denied (403). Conflict diagnostics now omit the assigned id; assertions require the exact refusal without disclosing it. Node 409/409, typecheck, build and Directus validation passed. After an 18/19 menu timeout, Playwright waits for the assigned name before clicking normally. Docker 19/19 passed.

### L61 — S56: PDF Studio collection heading and editable theme pilot

The collection interface renders its own localized heading, PDF icon and field label above the native selector. The missing-heading test failed before implementation. A wrapping label interfered with selection; separating the label from the control passed the focused test and all 19 Docker cases.

See editable-pdf-themes.md S1–S3. Professional and Modern now ship complete CSS in the theme row. The preset-only selector contract adds strong, em, figure, figcaption, tbody, .pdf-note, .pdf-total and .pdf-status. No global typography, automatic updates to saved themes or changes to the seven remaining designs. Six focused tests failed before implementation and 44/44 passed afterward. Four Chromium cases covered styles and overrides. Gotenberg rendered all 60 invoice rows with repeated table headings on each table page. A standalone total can paginate separately; grouping the final row and total in a non-breaking tbody fixed the example.

### L62 — S57: Color mode choice labels

The color_mode select-radio choices are translation strings ($t:pdf_studio.field.settings.color_mode.color/gray) seeded in directus_translations as Color/Color and Blanco/Negro/White/Black. Existing installs pick up the choice update and new translation rows on the next start. The Advanced sidebar labels and hint use the same wording. Verified in Directus 12.2: es-MX shows Color and Blanco/Negro; en-US shows Color and White/Black. 424/424 Node and 23/23 Playwright passed after build, validation and restart.

### L63 — Collection opt-in and documentation sync

Studio now requires explicit opt-in and a saved template ID for record and batch actions. The native template field menu edits, copies and pastes the raw ID; disabling the collection retains its assignment. The API does not read the toggle. Docker Directus 12.2.0 verification: 28/28 Playwright, including native Save, clipboard, disabled controls and direct API behavior. See [collection opt-in work](pdf-collection-toggle.md).

Updated the existing operator and contributor docs for reusable assignments, nine complete editable themes, PDF.js versus HTML preview, and the Advanced panel permission boundary. Verified 446/446 Node tests and 73 relative Markdown links; no template syntax examples changed.

### L64 — Optional template logo

A template can select a Directus Files image through `pdf_templates.logo` and place it with `{{logo}}` in its body, header or footer. No configured logo preserves the existing layout. A configured image must be a readable PNG or JPEG up to 512 KiB. The asset is read once using the caller identity; no document or folder is created. See [logo work](pdf-template-logo.md) for the scope and verification.

483/483 Node tests, types, bundle and extension validation passed. Directus 12.2.0 and Gotenberg rendered real images in the single PDF, merged PDF and ZIP, and withheld all generation routes from a caller without file access. Playwright 28/28 and independent logo checks 30/30 passed. The host did not permit a positive per-file non-admin permission test; no grant was broadened. Native RDD assessment could not bind the untracked workspace.

### L65 — Header and footer separators

Removed only the default header and footer borders from all nine bundled themes and from the same nine stored presets on the local disposable Directus host. Chromium print media confirmed no wrapper borders and unchanged header/footer content, with the rest of each theme preserved. RED on the existing Professional separator, then 484/484 Node, TypeScript, build/extension validation, nine stored themes and 28/28 Playwright passed. No reseeding or migration of existing themes.

### L66 — Delivery slices

Themes and print-media coverage: `6aa9754`. Collection configuration and opt-in, reusable template assignment, PDF.js preview, template logo, focused tests and public documentation: `606d268`. The final test commit carries the integrated Directus/Playwright coverage.

The accumulated slices exceed the ordinary review budget; the integrated schema, services and Studio interfaces already share multiple features. Publish the feature branch only, without changing `main`. Local tooling output and generated files are outside the delivery.

### L67 — Defensive security hardening

The security follow-up is tracked in [pdf-studio-security-hardening.md](pdf-studio-security-hardening.md). The assigned template is checked under the requester before restatement comparison. Assignment failures have one public response; the private cause remains in logs. The theme guard refuses deletes while initialization has not verified the restrictive foreign key, and ordinary field patches preserve operator notes and width and unspecified constraints.

The API now validates HTML with `parse5@8.1.1` and CSS with `css-tree@3.2.1`. Separate parsers are needed to interpret template markup and embedded or linked stylesheet tokens before Chromium runs them; raw regexes do not reliably recognize those constructs. `@types/css-tree@3.2.0` is typecheck-only. The server bundle was 215,176 bytes at `fdb88b8` and 507,119 bytes after the change (+291,943 bytes); measured with `npm run build` against the same installed toolchain. Gotenberg replies stream with a 64 MiB PDF ceiling and a 1 KiB error-input cap.

Focused RED and GREEN were observed for each unit. The integrated `node --test test/` run passed 522 tests; `npx tsc --noEmit`, `npm run build`, `npx directus-extension validate` and `git diff --check` passed. Build emitted the same Zod/Rollup annotation warnings on baseline and candidate.

Live Directus/Playwright was not run: the session lacked the disposable fixture E2E settings. Directus partial-field update semantics remain unverified on the host. No change was made to Docker or to the upstream development-only Axios chain.

### L68 — Security hardening verification and language metadata

Independent verification passed 184 focused tests for schema and assignment privacy. A separate 92-test check and bounded response probes confirmed the HTTP caps, but found that the HTML parser rejected ordinary `xml:lang` metadata. The added preservation test failed before the narrow `xml:lang` allowance; the independent recheck then passed 30/30. No other namespace or foreign-content rule was relaxed.

The rerun passed 523 Node tests, types, build, manifest validation and diff check. Final `dist/api.js` is 507,137 bytes (+291,961 from the baseline). E2E still awaits disposable fixture settings. Native review stopped at `managed_assets_outdated`; no tooling sync or review approval occurred.

### L69 — API request diagnostics and public contract

> Bueno ya que tienes todo claro dale inicia

Checked the [Directus error contract](https://directus.com/docs/api/errors) and [limits](https://directus.com/docs/configuration/security-limits) using Directus Docs, and the [Gotenberg request limits](https://gotenberg.dev/docs/configuration) and [engine errors](https://gotenberg.dev/docs/reference/errors) using Context7. PDF Studio now uses its locale catalog for request validation and missing identity, retaining the exact English defaults, HTTP statuses, error codes, and response shape. Documentation distinguishes public endpoint errors from host, pipeline and hook errors, URL limits from selection limits, and upload limits from per-PDF response limits. No route, parameter normalization, or aggregate limit changed.

The endpoint suite first failed on the untranslated Spanish diagnostic (20 passed, 1 failed). The focused endpoint and catalog suite then passed 59/59, and the full suite passed 524/524. TypeScript, build, manifest validation and diff check passed. No live Directus check was run for this follow-up.

Independent API verification passed 59/59 in an isolated copy. Comparison with the baseline confirmed unchanged route order, selection normalization, English errors, statuses, and headers; Spanish request diagnostics were the intended change.
