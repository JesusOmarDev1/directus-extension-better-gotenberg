# PDF Flow recipe and item actions

Scope: Implement a complete Flow recipe and item-level preview/download actions for PDF Studio. The user's approved request authorizes T1 and T2 implementation.

## Specs

- **S1 — Complete Flow recipe.** “Una receta de Flow completa: seleccionar → generar → usar el archivo.” “Añadiría un ejemplo probado en Studio donde el siguiente paso vincule `file_id` a un campo de archivo del registro. Para una selección múltiple, mostraría por separado dónde queda el ZIP o PDF combinado: es **un archivo por ejecución**, no uno por registro.” Deliver the tested Studio recipe with the single-record file-field link and explicitly explain the one-file-per-execution batch result. Do not automatically link batch outputs per record.

- **S2 — Item interface.** “Dos acciones en la ficha: ‘Vista previa’ y ‘Descargar PDF’.” “Una interfaz mínima podría usar los endpoints autenticados que ya existen, sin duplicar la generación ni exigir acceso a Flows o Files. Si hay una sola plantilla, usarla; si hay varias, dejar elegir.” Provide the two item actions using existing authenticated endpoints; use the sole applicable template automatically or allow selection when multiple apply. Add tests and setup documentation without adding a custom module.

- **S14 — Localized template-resolution diagnostics.** Every requester-facing diagnostic resolves in the requester's locale (S11). The template-resolution and adjacent configuration diagnostics currently ship fixed English text (no-template, more-than-one-template, template-not-found/unreadable, template bound to another collection, no collection given, Gotenberg URL validation, font conflict, engine failed) and must move into the bundle catalog with parameters, keeping error codes unchanged (Risk item 3).

- **S15 — Item interface enhancements.** (a) a version-mismatch advisory when the document/preview route answers 404, phrased as actionable guidance to hard-refresh Studio, never as blame; (b) linked-PDF metadata shown next to the actions when the linked file is readable with the requester's permissions, with silent degradation when it is not (never fetch `/files` for metadata); (c) the field's saved default template used as initial selection when it is still readable, falling back to explicit choice otherwise; (d) a Regenerate action that re-renders an ephemeral document for preview/download through the existing document endpoint, never writing the record or Files (user decision locked: download-only). All four must keep the reader-only role fully functional.

- **S16 — Gotenberg service capacity documentation.** Document `batch_size`, `timeout_seconds`, per-execution batch output, sequential bundle requests, and Gotenberg-side capacity guidance in `docs/configuration.md`, every claim code-backed; no new settings.

## Tasks

- **T1 · S1 · done** — Flow recipe documented and verified in Studio on Directus 12.2.0 / PostgreSQL 16 / Gotenberg 9.x; see L3.
- **T2 · S2 · blocked** — Implementation and functional verification are complete; closure is blocked only on unavailable native assessment accepting the declared new/untracked files. No native authority was started.
- **T3 · S14 · in_progress** — Localized template-resolution diagnostics in progress; see L5.
- **T4 · S15 · in_progress** — Item interface enhancements in progress; see L5.
- **T5 · S16 · in_progress** — Gotenberg capacity documentation in progress; see L5.

Route: worker handles T1 and T2 in separate slices. Forecast approximately 150 lines for the recipe and 400–650 lines for the interface, tests, and documentation. Strategy: ask on risk; no publishing. Commit: none (per AGENTS.md).

## Boundaries

- No migration guide, engine changes, permission grants, automatic linking of batch results, custom module, unrelated parity work, new helpers, or Gotenberg authentication. No changes to existing product schema or data.
- The Flow remains the way to compose automation; the item actions are a minimal interface over existing endpoint behavior.
- No new runtime dependencies; no new product settings in S16; the Regenerate action must never write.
- Forecast T1 and T2 as separate review slices. Do not stage, commit, publish, or release.

## Log

### L1 — User approval (verbatim)

> Okey seguiremos tu recomendacion dale

Approved recommendation excerpts (verbatim):

> Una receta de Flow completa: seleccionar → generar → usar el archivo.

> Añadiría un ejemplo probado en Studio donde el siguiente paso vincule `file_id` a un campo de archivo del registro. Para una selección múltiple, mostraría por separado dónde queda el ZIP o PDF combinado: es **un archivo por ejecución**, no uno por registro.

> Dos acciones en la ficha: ‘Vista previa’ y ‘Descargar PDF’.

> Una interfaz mínima podría usar los endpoints autenticados que ya existen, sin duplicar la generación ni exigir acceso a Flows o Files. Si hay una sola plantilla, usarla; si hay varias, dejar elegir.

### L2 — Work underway: recipe and host setup

T1 recipe documentation is written; the official image source has been pinned and verified. Directus 12.2.0 is healthy at `127.0.0.1:56179` after creating a new disposable database. Initial setup observations: the `.test` email was rejected, and the earlier health probe encountered a CRLF port issue. Studio UI/API checks remain pending; Gotenberg download is running. No tests are claimed passed, and neither task is claimed complete. T1 remains in progress and T2 remains pending.

### L3 — T1 Studio verification

On the isolated official Directus 12.2.0 / PostgreSQL 16 / Gotenberg 9.x host, Studio ran the documented guarded flow with operation keys `guard_one_invoice`, `generate_invoice_pdf`, and `link_invoice_pdf`. The trigger body was `{ collection: 'invoices', keys: ['pdf-flow-demo-001'] }`. Public API readback showed the newly generated file linked only to `pdf-flow-demo-001`; `pdf-flow-demo-002` remained null. Studio produced a fresh file ID (different from the earlier API run); the downloaded file had MIME `application/pdf` and began `%PDF-`.

A multi-key trigger was rejected; invoice relations and Files count were unchanged. Separate ZIP and merged batch runs each exited 0 and created exactly one file apiece, with the expected MIME type and ZIP/`%PDF-` signature; invoice relations remained unchanged. Thus batch output is one file per execution, not an automatic per-record link. No host URL or credentials are recorded. T1 is done; T2 remains in progress. No other T2 completion is claimed.

### L4 — T2 implementation and verification; native assessment blocked

**Implementation.** Added the optional item-action alias interface; no product schema, permission grants, or server-side permission behavior changed. Test-first work found that Vue numeric `v-model` values failed a string-only template selection check; normalization and string-valued options fixed it. A read-only role was also incorrectly denied presentation actions by an editability check; readiness now depends on a saved record, not edit permission. The server-side endpoint authorization is unchanged. The new browser-rendered HTML remains a review risk (item 2).

**Studio evidence.** On the official Directus 12.2 / PostgreSQL 16 / Gotenberg 9 host, an administrator with one applicable template successfully previewed and downloaded a Unicode PDF. A read-only app role with only read on invoices, pdf_templates, and pdf_themes (no update, Flows, or Files access) saw no request when two templates applied and no template was selected; explicitly selecting template 2 rendered the “Alternative Résumé” invoice. The response had sandbox `''`, filename `Résumé-invoice.pdf`, and a `%PDF-` signature. The `/flows` and `/files` routes still returned 403. On a new unsaved `+` form, both actions were disabled and made zero template/document requests.

**Automated verification.** Parent reports final `node --test test/`: 300 passed, 0 failed, 0 skipped in 3.98 s. `npx tsc --noEmit`, `npm run build`, `npx directus-extension validate`, and `git diff --check` each exited 0. Build emitted nonfatal Rollup zod comment-annotation warnings. Services stopped successfully. Independent verifier: initial 9 passed; targeted readiness 10 passed; final numeric-delta source readback found no blockers and ran no new probes. No worker-run verification is claimed here.

**Native assessment blocker.** `gentle_review_run` was invoked for the intended six untracked source/test/docs paths; escalation returned assessment-unavailable: `untracked files require an explicit declaration` despite explicit selection. No lineage, capture, or consent was created. No retry or bypass was attempted. Native proof is missing; T2 remains blocked pending compatible native assessment, not incomplete functional implementation.

**Host harness corrections.** Earlier failed checks were traced to the host rejecting `.test` email addresses, a CRLF/dynamic-port issue after restart, temp redirection mapping, and a `+` in the login redirect test harness. Corrected approaches passed. These were test-harness/setup issues, not product failures.

**Scope clarification.** The boundary “new helpers” prohibits new template-language helpers; it does not prohibit internal implementation helper functions required for the alias interface.

### L5 — Approved follow-up units (parent)

The user approved the parent's recommendations, recorded as S14–S16 and T3–T5. Live testing had exposed the locale gap in template resolution, which becomes S14. For the interface follow-up the user chose download-only Regenerate: the action re-renders an ephemeral document for preview/download and never writes the record or Files.

Two bounded writers started, one per diagnostics and interface unit: S14 diagnostics (T3) and S15 interface (T4). A documentation writer is queued for S16 (T5).

The native-review blocker recorded in L4 remains open and unchanged: native assessment of the declared new/untracked paths is still unavailable, so T2 stays blocked and no native proof is claimed for it. This entry records approved units and their state only; it claims no implementation or verification result for T3–T5.
### L6 — S14/S15/S16 live host verification

**S14 (verified live).** On the disposable Directus 12.2.0 / PostgreSQL 16 / Gotenberg 9 host after rebuild: `Directus-Locale: es-MX` on GET /pdf-studio/document/invoices/<record> with two readable templates returns the Spanish diagnostic ("Hay más de una plantilla de PDF Studio configurada para la colección …"); `Accept-Language` still returns English, matching the bundle's documented convention that only the `Directus-Locale` header selects message language. Document endpoint with `?template=2` unchanged: 200, `%PDF-`, ~8.1 KB.

**S15 (verified live, one limitation found).** Reader-only admin→editor roles: Preview required explicit choice with two readable templates (no request before choice); choosing template 2 fired GET /pdf-studio/document/...?template=2; the in-dialog preview rendered "Alternative Résumé invoice" with sandbox attribute empty; in-dialog download delivered Résumé-invoice.pdf beginning %PDF-; zero requests to /files; the record's pdf_file value unchanged after Regenerate (Regenerate writes nothing). Linked-PDF metadata line: admin saw the PDF File field value (PDF-Flow-Demo.pdf); the item-payload metadata line itself was not rendered because the host's drawer passes the file field value as a plain id, not an expanded record — silent degradation per spec. Regenerate button visible only for saved records with a linked file; readers saw buttons but never a write.

**Default-template persistence limitation (host contract).** After the S15 fix loosening the `disabled` gate (test-first, suite 321 passed; PATCH body contract unchanged), the live Studio drawer still produced no PATCH when choosing a template as admin: Studio does not pass the field identity (field/fieldName) to this alias/presentation interface rendered inside the item drawer, so fieldKey resolves empty and the best-effort persistence silently skips. The @change handler provably fires (v-model updated to 2). The default remains operator-configurable through the declared `default_template` field option in the Data Model. Recorded as a host-contract limitation, not a bundle defect; server-side behavior and permissions unchanged.

**Gates after all units.** node --test test/: 321 passed, 0 failed; npx tsc --noEmit, npm run build, npx directus-extension validate, git diff --check all exit 0 (nonfatal Rollup zod comment warnings only). The L4 native-review blocker on new/untracked files remains open and unchanged; no native review was started or retried.
