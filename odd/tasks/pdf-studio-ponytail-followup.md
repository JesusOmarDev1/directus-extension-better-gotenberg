# PDF Studio Ponytail audit follow-up

Implement the 14 numbered audit findings on `fix/pdf-studio-security` while preserving the uncommitted hardening work. Local working tree only.

## Specs

- **S1** — “Dale inicia con todo”

## Tasks

- **T1 · S1 · findings 1–3, 13** — preserve literal path IDs; cancel unfinished conversions on disconnect or first failure; bound accumulated PDF bytes; validate shared stylesheets once per generation. Keep ordered, all-or-nothing download delivery. Use a fixed 128 MiB cumulative input-PDF budget per multi-record run, separate from the existing 64 MiB engine-response ceiling. Choose a localized, actionable batch-size diagnostic and document both. No new timeout or setting. Risk: item 4 (concurrent work and cancellation). Writer. Uncommitted.
- **T2 · S1 · findings 4, 8–9 and helper half of 14** — save only edited Advanced columns, let the user reopen Advanced after a failed first load, and ignore stale preview/download outcomes on context change or unmount. Keep same-field last-write behavior and Directus permissions. Remove the unused browser HTML wrapper but preserve the server HTML endpoint. Risk: item 4 (concurrent UI and updates). Writer. Uncommitted.
- **T3 · S1 · findings 6–7** — use one safe policy for the theme foreign key before and after schema application and preserve an existing collection’s note. Confirm deferred `NO ACTION` cannot admit a referenced delete before accepting existing protection. Fresh creation remains unchanged. Risk: item 1 (schema integrity). Writer. Uncommitted.
- **T4 · S1 · findings 5, 10–11** — bound template `padTo` at 1,000 inclusive, follow a known filtered total even if Directus clamps the page, stop on empty/no-progress pages, and document the existing one-hop Directus relation expansion without widening reads. Writer. Uncommitted.
- **T5 · S1 · finding 12 and override half of 14** — describe the scope of `tsc`, explain the documented E2E port override without changing Compose defaults, and delete the two npm overrides absent from the current lockfile. Risk: item 5 (toolchain configuration). Parent. Uncommitted.
- **T6 · S1** — integrate, confirm each finding and compatibility contract, run local gates, record independent checks and any real-host gaps. Parent. Uncommitted.

## Log

### L1 — Authorization

> Dale inicia con todo

The request refers to the numbered Ponytail audit report. Baseline branch state: `fix/pdf-studio-security`, `HEAD fdb88b8`, with existing local security and API changes intentionally unstaged. No stage, commit, push, production calls or exploit reproduction. Tests use bounded benign fixtures. Preserve byte order, locale, existing permissions and static asset safety.

### L2 — Tooling and operator instructions

T5 removed the unused `css-what` and `postcss-svgo` overrides without changing the resolved dependency graph. Clarified `tsc` coverage and the default Compose versus E2E fallback port. Structural manifest/lockfile checks passed; `npx directus-extension validate` passed in a background job after the initial foreground command exceeded 20 seconds; scoped `git diff --check` passed. The disposable host variables were not configured in the session.

### L3 — Template padding and selection pagination

T4 rejects padding above 1,000 at compilation, follows a reported filtered total across short pages and detects when pagination makes no progress. Documented the existing one-hop relation expansion; the complete template example is unchanged. Focused RED: 73 passed, 3 failed. Writer and parent focused GREEN: 76/76. Scoped diff check passed.

### L4 — Delivery, Studio, and schema integration

T1 preserves path IDs, cancels pending work following disconnect or the first failure, caps accumulated converted PDFs at 128 MiB, validates shared CSS once and releases the composed document references when handed to the engine. Validation of the entire batch still precedes conversion. T2 PATCHes only edited columns, retries Advanced settings on reopen and invalidates preview/download results when leaving a record or collection. T3 preserves existing collection notes and requires a parameterized PostgreSQL catalog check before treating a non-deferrable NO ACTION theme FK as restrictive.

Focused checks reported: T1 160/160 and ownership follow-up 67/67; T2 63/63; T3 116/116. The first integrated suite passed 558/558 but TypeScript reported TS2367 on the cancellation guard. Moving the pre-abort check inside the transport try resolved the narrowing error without changing the intended behavior. The rerun passed 558/558, TypeScript, build, manifest and diff checks.

Independent verification was launched for T1/T5 and T2/T3. The native provider stopped before START at `managed_assets_outdated` after explicit case selection. No tooling sync, no live PostgreSQL or Playwright test, no staging or publication.

### L5 — Verifier regression pins and closeout gates

The independent verifiers hand back probe results rather than source, so the parent authorized authoring equivalent durable regression tests from the verified behaviors. 15 pins now cover literal path IDs, disconnect cancellation, the timeout/cancellation distinction, the 128 MiB budget, ordered payloads, one-time shared CSS build, per-record inline-style validation, removed overrides and port/type-scope docs, NO ACTION fail-closed shapes and the server preview route. The five-path focused suite passed 85/85 GREEN with no behavior change. Final integrated gates run in a parent background job; live Directus, PostgreSQL and Playwright remain unverified. Native review stayed stopped at `managed_assets_outdated`; no tooling sync, staging or publication.
