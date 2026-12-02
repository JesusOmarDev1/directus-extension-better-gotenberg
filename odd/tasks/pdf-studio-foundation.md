# PDF Studio foundation
Scope: authorized first slice only · Branch: `feat/pdf-studio-foundation` · Delivery: ask-on-risk; no publication
Verification: Node's test runner, bundle build, isolated PostgreSQL hosts · Forecast: two reviewable work units

## Specs

- **S1 — Bundle and supported hosts.** “**Standalone repository**, separate from the existing application. Start from the [official Directus extension scaffolder](https://directus.com/docs/guides/extensions/quickstart#initializing-an-extension) and use a [single extension bundle](https://directus.com/docs/guides/extensions/bundling-extensions). Check SDK compatibility with the minimum host version before choosing a scaffold version.” “**Directus 12.2 onward within major 12**, PostgreSQL only. Test the floor, **12.2.0**, and the user's known version, **12.6.1**.” “**Directus Studio module `Generador de PDFs` in the left module bar.**” “Do not inject controls into or replace the native collection listing.” Verify build and mounted bundle on the two supported host fixtures. Use the already verified `create-directus-extension@12.1.2`, `@directus/extensions-sdk@18.0.2`, `^12.2.0`.
- **S2 — Collections.** “Reusable templates bound to a collection. Template HTML lives in WYSIWYG; custom CSS lives in a separate **Code** field, not a CSS file selected from Directus Files. `theme` relates to the selected `pdf_themes` record by ID.” “Shared themes with a name, description, CSS in a **Code** field, and Directus audit fields. Seed **Professional, Corporate, Elegant, Executive, Minimal, and Modern**.” “Global administrator-managed settings. Include the Gotenberg service URL and filename prefix. Plan the batch and timeout settings without assuming untested safe limits.” “Do not seed example templates; put examples in the documentation.”
- **S3 — Initialization and recovery.** “Initialize automatically and idempotently. Inspect for schema conflicts before writing, report the exact collection or field that conflicts, and do not silently replace existing configuration, user data, or edited presets. If initialization fails, the package can remain installed but the generator must stay **unavailable** until the problem is corrected. Verify that retry does not duplicate data.” “Do not rely on it as the only initialization path without checking startup and mounted-bundle behavior.” “Keep privileged schema initialization separate from user-facing rendering.” The approved recovery action is restarting Directus after an operator fixes the conflict; no Studio retry action. Check clean install, conflict before writes, partial installation, retry and restart, exact supplied conflict location, and preservation of edits by the public API.
- **S4 — Permissions and scope.** “Configure `pdf_templates` and `pdf_themes` independently using [Directus policies](https://directus.com/docs/guides/auth/access-control#permissions). A template editor can select a readable theme without being allowed to modify it.” “Protect theme deletion in the data/API path, not only in the UI.” “**Block deletion while any template references the theme.**” Only the authorized foundation goes into this slice. Test that a normal requester cannot invoke privileged initialization or learn admin diagnostics. No PDF generation, new permission system, publication, or changes to the existing application.
- **S5 — Documentation and trust.** “Plan developer documentation alongside the extension.” “If Marketplace distribution requires `MARKETPLACE_TRUST=all`, document that this is an **instance-wide** setting, not trust granted to one package.” “Test Marketplace and the mounted development path separately.” Document mounted installation and recovery for this slice. Marketplace fake-registry feasibility is separate from real listing or publish; no npm publication is authorized and any missing Marketplace proof must be reported explicitly.

## Tasks

- **T1 · S1, S5** — `gentle-ai-worker` · blocked: the child runtime cannot confirm skill-path access · official bundle scaffold, module shell, package build/contract test, contributor baseline docs; no code, tests or commit yet. Risk: item 5 (build, dependencies).
- **T2 · S2–S5** — `gentle-ai-worker` · pending after T1 · initialize safely and gate readiness, verify behavior with public PostgreSQL/Directus checks, installation/recovery docs; local commit pending. Risk: item 2 (privileged schema setup and fail-closed readiness); item 1 also applies to preserving existing data.

## Log

### L1 — Original request (verbatim)

## Your assignment

Refine the plan for a standalone Directus extension that turns records into downloadable PDFs with Gotenberg. **Do not implement yet.** Continue the technical interview in Spanish. Ask one consequential question at a time, recommend an option with its tradeoff, and wait for the answer. Do not reopen confirmed decisions unless new evidence shows a real conflict.

Use the simplest design that meets the requirements. Follow documented Directus extension points, use native services and permissions, and keep the code readable for developers. Do not build a second permission system, a generic template engine, a queue, or a custom visual editor unless evidence shows the MVP needs it. Plan developer documentation alongside the extension.

## 1. Confirmed scope

- **Standalone repository**, separate from the existing application. Start from the [official Directus extension scaffolder](https://directus.com/docs/guides/extensions/quickstart#initializing-an-extension) and use a [single extension bundle](https://directus.com/docs/guides/extensions/bundling-extensions). Check SDK compatibility with the minimum host version before choosing a scaffold version.
- **Directus 12.2 onward within major 12**, PostgreSQL only. Test the floor, **12.2.0**, and the user's known version, **12.6.1**. Evaluate future Directus majors separately. **Gotenberg 9.x only**; pin the tested image in the integration setup.
- **Directus Studio module `Generador de PDFs` in the left module bar.** Put `Vista previa` and `Generar` in the module's own right panel. Do not inject controls into or replace the native collection listing. [Directus extension types](https://directus.com/docs/guides/extensions/overview#app-extensions).
- The user selects a collection, a matching template, and one or more records. Offer only fields the user can access and that match the selected template. No separate administrator approval for each field.
- The extension reads the data and renders HTML/CSS **before** sending it to Gotenberg. Gotenberg renders the document; it does not bind Directus fields. Use a server-to-server connection. **Flows and Webhooks are deferred**, not required to generate or download in the MVP.

## 2. Collections, installation, and permissions

| Collection | Purpose |
|---|---|
| `pdf_templates` | Reusable templates bound to a collection. Template HTML lives in WYSIWYG; custom CSS lives in a separate **Code** field, not a CSS file selected from Directus Files. `theme` relates to the selected `pdf_themes` record by ID. |
| `pdf_themes` | Shared themes with a name, description, CSS in a **Code** field, and Directus audit fields. Seed **Professional, Corporate, Elegant, Executive, Minimal, and Modern**. |
| `pdf_settings` | Global administrator-managed settings. Include the Gotenberg service URL and filename prefix. Plan the batch and timeout settings without assuming untested safe limits. |

**Installation.** Initialize automatically and idempotently. Inspect for schema conflicts before writing, report the exact collection or field that conflicts, and do not silently replace existing configuration, user data, or edited presets. If initialization fails, the package can remain installed but the generator must stay **unavailable** until the problem is corrected. Verify that retry does not duplicate data. Do not seed example templates; put examples in the documentation.

**Verified constraint:** in [Directus 12.2.0 source](https://github.com/directus/directus/blob/v12.2.0/api/src/extensions/manager.ts#L214-L232), Marketplace installation and reload precede `extensions.installed`. That event cannot veto or roll back installation. Do not rely on it as the only initialization path without checking startup and mounted-bundle behavior. If Marketplace distribution requires `MARKETPLACE_TRUST=all`, document that this is an **instance-wide** setting, not trust granted to one package. [Marketplace configuration](https://directus.com/docs/configuration/extensions#marketplace).

**Permissions.** Configure `pdf_templates` and `pdf_themes` independently using [Directus policies](https://directus.com/docs/guides/auth/access-control#permissions). A template editor can select a readable theme without being allowed to modify it. Server-side reads of templates, themes, records, related items, and files must use the authenticated request's [Directus accountability](https://directus.com/docs/guides/extensions/api-extensions/services). Keep privileged schema initialization separate from user-facing rendering. Protect theme deletion in the data/API path, not only in the UI.

## 3. Template contract

- HTML places data at fixed positions. Keep the syntax **in English**, small, and documented. Support scalar paths such as `{{ customer.name }}` and scoped values such as `{{ @item.name }}` in repeats.
- Use `data-repeat` for related data, without hard-coding a collection or table layout. A relation item can fill several cells in one row or render a block containing multiple rows. Cover M2M through its junction, not by assuming every related field is directly on the parent. Do not introduce nested repeats without approval.
- Support `data-empty` for author-designed blank content and `data-if` for conditional sections. Keep `data-empty` unprefixed; `go-` is for CSS classes. In the standard table case, if the template defines blank-row markup, **fill to four rows**, not four extra rows on top of real data. Verify the exact attribute grammar, scopes, and empty/false behavior before publishing the syntax reference.
- Support both fixed images from **Directus Files** and images selected by record fields. Use the extension's image syntax, not arbitrary external image URLs. Dynamic examples include `{{ image: photo }}` and `{{ image: @item.photo }}`. Verify the exact fixed-file syntax before documenting it as public API. Support safe SVGs from Directus Files.
- **Empty permitted field values do not prevent generation.** A valid image field with no value is also allowed. An assigned image that is missing, unreadable, or invalid must fail the full generation. Report what failed without exposing data the user cannot read.
- The approved date override is `{{ date: issued_at, "dd/MM/yyyy" }}` using `date-fns`. Use the effective Directus server timezone by default and allow a template override. A date without a time keeps its calendar day; a timestamp represents an instant. Verify the handling of `DateTime` values with no offset separately. [Directus date types](https://directus.com/docs/guides/data-model/interfaces) · [Directus `TZ`](https://directus.com/docs/configuration/general#timezone) · [date-fns timezone support](https://blog.date-fns.org/v40-with-time-zone-support/).
- Keep visual editing as the goal. First prove the native WYSIWYG preserves the supported markup after opening, editing, saving, and reopening. If it does not, investigate the smallest compatible fix. [Directus Rich Text extensions](https://directus.com/docs/guides/extensions/app-extensions/richtext) are a candidate, **not yet verified at the 12.2 floor**. Do not replace the visual editor by default or silently raise the minimum version.

## 4. Themes, CSS, and print layout

A valid theme is mandatory to generate/download PDFs and to download the batch HTML preview. Incomplete templates and themes can still be saved. Failed validation blocks output, not editing.

- Bundle `globals.css` with a broad, Tailwind-inspired CSS catalog: color scales, semantic tokens, typography, spacing, borders, layout, and print utilities. Utility classes start with `go-`; `:root` variables do not use a brand prefix, for example `--color-primary`. Do not require a Tailwind compiler. Bundle **Inter, Poppins, and Geist**; no runtime CDN dependency.
- `pdf_themes.css` is editable CSS, not a closed set of theme controls. Users with the right permissions can edit a preset directly or duplicate it. Before saving changes to a shared theme, identify the affected templates the user may see. A saved change applies to the next generation for all templates using that theme. A copy does not reassign existing templates. **Block deletion while any template references the theme.**
- The extension generates `themes.css` and inserts `@import "globals.css";` **before** the theme's own rules. `index.html` links `themes.css` first and `template.css` second. Do not link `globals.css` again. The single-file HTML preview resolves the import and embeds the styles in the same order. [CSS import rules](https://www.w3.org/TR/css-cascade-5/#at-import) · [Gotenberg HTML assets](https://gotenberg.dev/docs/chromium/convert-html#send-the-page).
- Paper size, orientation, and margins belong only in **`template.css`** via `@page`, not in themes or separate Directus form fields. Defaults are **Letter, portrait, 15 mm on all sides**. Omitted values use defaults; invalid declarations produce an actionable validation error. Do not rewrite the saved CSS to apply defaults. Use the documented [Gotenberg option to prefer CSS page size](https://gotenberg.dev/docs/chromium/convert-html#let-the-css-decide) and verify the resulting page dimensions and margins.
- Let content flow across pages without shrinking the document to fit. A document `<footer>` appears immediately after content, not fixed at the bottom or repeated by default. Repeat table `<thead>` by default, with a CSS opt-out. Move a row intact to the next page if it fits there; split it only when it cannot fit on a full page. Treat this as **acceptance behavior**, not a guarantee that a CSS declaration alone handles every table.

## 5. Preview, generation, and delivery

1. **Preview.** One selected real record uses a rendered HTML iframe in the module. Multiple records produce **one downloadable HTML file**, not a ZIP and not multiple iframes. The preview uses the same theme and CSS, but does not prove PDF pagination. Public Directus images in downloaded HTML may stop loading if the instance is unavailable. Keep the iframe isolated and validate the downloadable HTML independently; iframe sandboxing does not protect a file opened outside Studio.
2. **Preflight.** On the server, validate permissions, selected fields, template syntax, structural HTML/CSS, and authorized assets. Render and format generated HTML/CSS with [Prettier](https://prettier.io/docs/api), then check that the final payload has no unresolved markers or missing resources. Prettier is not a validator. Prepare the entire batch before the first Gotenberg call. For PDF-only operations, validate the inputs and route options without running Prettier.
3. **Convert.** Send [`POST /forms/chromium/convert/html`](https://gotenberg.dev/docs/chromium/convert-html) with `index.html`, CSS, and required assets as multipart files referenced by name. Resolve assigned images on the server and attach validated bytes; do not rely only on Chromium's resource-error flags. Do not let template content choose external network destinations, run scripts, or import arbitrary styles.
4. **Package.** For one record, return a PDF. For a batch, default to **separate PDFs in one ZIP**; let the operator choose a **merged PDF** for that run. Use [`POST /forms/pdf/pipe`](https://gotenberg.dev/docs/pdf/pipe#how-stages-work) with a `merge` stage when merging. It orders input by **filename**, so use sortable internal names that preserve selection order. Keep those names separate from the operator's output filename.
5. **Deliver.** No generated files in Directus Files or persistent generation history. One active generation per user. Work can continue in the background **while the tab stays open**, with a visible warning not to close it. Start download automatically on success and allow a manual retry from the same tab for five minutes. If the user cancels, disconnects, or a conversion fails, discard partial output and do not enable download. Abort in-flight work where possible; **do not promise immediate termination inside Gotenberg**.
6. **Name and trace.** Keep the configured prefix locked for operators, e.g. `BGL-`. Suggest a readable suffix from `title`/`description` or fall back to the record ID; use the service-order ID where applicable and a date-based suggestion for a batch. Let users edit the suffix before generating. Use [`Gotenberg-Trace` and `Gotenberg-Output-Filename`](https://gotenberg.dev/docs/reference/headers) where applicable; send the latter without an extension. Report useful errors with the trace ID, not raw secrets or document data.

## 6. Verification gates before implementation planning

Use public docs and pinned source first. When an isolated test environment is authorized, demonstrate:

- **Install and recover:** clean PostgreSQL install, restart/reload, a conflicting schema, partial initialization and retry, no duplicate presets, no overwritten edits, and blocked generation while not ready. Test Marketplace and the mounted development path separately.
- **Permissions:** a user who can edit templates but cannot manage themes; an unauthorized field or related item; a file the user cannot read; theme deletion attempted through the API while still referenced.
- **Template round trip:** WYSIWYG preserves supported attributes and markers on both Directus versions. Render M2M examples with zero, two, four, and more than four items. Include multiple columns, multi-row blocks, empty fields, date-only values, and timezone-sensitive timestamps.
- **Real PDFs:** Letter/portrait/15 mm defaults and custom paper; theme overrides; font and image rendering; repeat and non-repeat table headers; a row that fits now, one that must move intact, and one that needs to split. Verify that text is neither clipped nor shrunk. See [CSS Fragmentation](https://www.w3.org/TR/css-break-3/).
- **Batch and cancellation:** no requests for a failed preflight; no download after a mid-batch failure; stable merge order; broken raster/SVG asset; correct ZIP/PDF response; tab close, manual cancel, disconnect through the deployment proxy, timeout, and capacity limits. Separate proof of **no delivery** from proof the upstream engine **stopped**.

## 7. Remaining decisions for the interview

Start with the highest-impact unresolved item. Do not send a questionnaire all at once.

- **Action catalog:** the earlier idea included choosing GET/POST and selecting Gotenberg actions. Recommend exposing capabilities rather than arbitrary methods or paths: derive the route from the selected operation and start with HTML conversion and merge. Confirm which additional actions, if any, belong in the MVP. [Gotenberg route reference](https://gotenberg.dev/docs/getting-started/routes).
- **Public template syntax:** finalize the fixed-file marker, attribute values, scope rules, and actionable errors from concrete examples. Keep the grammar small and consistent.
- **Compatibility fallback:** only if native WYSIWYG fails the round-trip test, present verified alternatives and their cost at the 12.2 floor.
- **Operational limits:** settle measured batch count, byte limits, timeout, and cleanup behavior. Typical usage is four to six records; that is not evidence for a safe limit.

## Reference material

The supplied README for [`directus-extension-gotenberg`](https://www.npmjs.com/package/directus-extension-gotenberg) is a comparison, not a verified compatibility baseline. It describes collection-bound templates, automatic setup, Gotenberg **8**, mandatory Flows, and a different template syntax. Reuse ideas such as separating setup from templates, not its route parameters or editor contract. The npm page could not be independently fetched during this pass. [Directus Labs extensions](https://github.com/directus-labs/extensions) provides bundle examples. [pdfcn theming](https://www.pdfcn.dev/docs/theming/forme) is inspiration for semantic tokens and documentation, not a dependency.

Primary references: [Gotenberg source](https://github.com/gotenberg/gotenberg), [configuration](https://gotenberg.dev/docs/configuration), [errors](https://gotenberg.dev/docs/reference/errors), [Directus interfaces](https://directus.com/docs/guides/data-model/interfaces), [Visual Editor](https://directus.com/docs/guides/content/visual-editor), and [Flows](https://directus.com/docs/guides/flows) for future work only.

Plan documentation for installation and recovery, permission setup, the first template, theme customization, the CSS utility catalog, supported syntax with examples, troubleshooting with trace IDs, and contributor verification. End the planning phase with a list of approved decisions, observed test results, and unresolved blockers. **Ask for separate authorization before implementing.**

### L2 — Separate first-slice approval

> Autorizar solo el primer corte

Option shown: “Incluye pruebas de instalación y recuperación y su documentación. No implementa la generación de PDFs ni autoriza publicar en npm.” Approved for the prompt: “¿Autorizás pasar del plan a la implementación del primer corte: scaffold oficial, inicialización idempotente de las tres colecciones y bloqueo del generador si el esquema no está listo?”

### L3 — Planning evidence

- Mounted scaffold/SDK fixture exercised module UI, endpoint and hooks in both Directus versions; WYSIWYG marker/directive and raw HTML recovery observed; Gotenberg engine probe passed print geometry, table pagination and merge order. Engram observations 1500, 1504 and 1508 hold the evidence. None prove product schema or Marketplace.
- Entrypoint for initialization must work on startup and normal registration/reload, keep writes behind a conditional privileged path, and avoid exposing diagnostics at the module/API edge. Idempotence and native constraints require dedicated verification. Limits/profile and all rendering stay out of scope.

### L4 — Writer access blocker

- T1 worker `mwze34ge-1-wkm0` ended `blocked` (`skill_resolution: paths-invalid`): all three handoff skill paths were blocked in the child (lean-build, cognitive-doc-design, ponytail). The parent probe to read the orchestrator's skill-routing asset was also denied as an unconfirmed external path, and native tool discovery found no compatible skill loader/confirmation route. No repository implementation changes; RED/GREEN/PRESERVE and all T1 checks were not run. Existing local feature branch is intact. T2 depends on T1. Resume when the harness can provide those exact skill files to the writer through its supported access/configuration path.

### L5 — Scoped skill access approval

> Autorizado

- Approval refers to access to the three previously identified `SKILL.md` files only. All three exact paths became readable in the parent after this approval. Resume the original T1 writer with the same scope and require the child to load the actual skills before source edits; parent read access is not yet proof of child read access.

### L6 — Child-specific confirmation

- Background continuation `mwzesqy9-2-okco` reproduced the child denial on all three paths: `Gentle AI safety policy blocked the path access because it was not confirmed.` Parent access did not propagate. No implementation or checks ran. Tried the supported interactive child mode as task `mwzeu2nu-3-czyi`. It reported the same guard and offered no native path confirmation mechanism. No child remains active and no authorized route to perform T1 currently exists. Resume only after a supported child-runtime access change; T2 remains ordered after T1.

- With explicit permission, the parent read the package's `orchestrator-skills.md`. It defines `paths-invalid` as blocked; its documented registry/path fallbacks address a missing handoff, not denied access to indexed paths. No documented alternate loading path applies here. No implementation or tests ran.
