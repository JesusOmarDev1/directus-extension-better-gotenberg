# Optional PDF template logo
Scope: Directus Studio and existing generation paths. No global setting, sends, staging, commits or generated files persisted.

## Specs
S1 “Si vamos a incluir un logo a la plantilla lo suyo es que se configure por plantilla y salga el logo dentro de esa plantilla con el logo seleccionado y no de manera global.” — optional native Directus Files selection on each PDF template. An existing file can be reused. Existing templates with no logo are unchanged.
S2 “Bueno dale vamos a implementarlo y a probarlo” — use an explicit placement marker; when configured, load under caller accountability and enforce an image type and byte bound before embedding. Refuse a missing, unreadable or invalid assigned asset with a localized diagnostic; no public asset URLs, arbitrary remote references or writes to Files/Folders. Preserve the HTML preview, single PDF, merged PDF and ZIP paths.

## Tasks
T1 S1 Native file relation and additive setup | scoped writer | 105/105 local checks, uncommitted
T2 S2 Accountable image read, marker, composition, diagnostics and contract docs | scoped writer | 483/483 Node, types passed, uncommitted
T3 S1-S2 Independent verification and Docker/Playwright acceptance | parent + verifier | verified, uncommitted

## Log
L1 Si vamos a incluir un logo a la plantilla lo suyo es que se configure por plantilla y salga el logo dentro de esa plantilla con el logo seleccionado y no de manera global.
L2 Bueno dale vamos a implementarlo y a probarlo
L3 T1 RED: 12 failures from missing field/relation and old counts; GREEN: 105/105 hook/selector checks. Native file-image UUID and SET NULL relation. T2 in progress. Native review assessment could not bind the untracked workspace; independent verification remains due.
L4 T2 implemented {{logo}} in body/header/footer, PNG/JPEG MIME and signature, 512 KiB streaming cap and caller-accountable asset read. Bundle, extension validation and local restart passed (job-159).
L5 Docker Directus 12.2.0/Gotenberg: optional native field, no-logo path, unchanged CSP, image operators in individual/merged/ZIP PDFs, all four routes refused the no-file-permission caller, no generation storage changes, fixtures restored. 28/28 Playwright (job-161). Positive per-file non-admin grant test unavailable: Directus restricted custom_permission_rules_enabled (job-160), no grants broadened. Independent review still running.
L6 Independent verifier mxz87wvm-1b-t64l: S1 and S2 met, 30/30 focused checks and TypeScript passed; independent boundary/permission probes passed. Native RDD assessment could not bind the workspace due to untracked paths; no review receipt, staging or commit.
