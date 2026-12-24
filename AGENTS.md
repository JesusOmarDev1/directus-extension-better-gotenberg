# AGENTS.md

Instructions for AI coding agents working in this repository. Human contributors want
[CONTRIBUTING.md](CONTRIBUTING.md); operators want [README.md](README.md).

This is a Directus 12 extension bundle: one HTTP endpoint, one initialization hook, one item
interface, one collection sidebar layout and one collection settings interface that turn collection records into PDFs through
Gotenberg. It is download-only: there is no Flow operation, and no code path writes to Directus
Files or Directus Folders.

## Orchestrator Delegation (Quota Discipline)
- You ONLY plan, break down tasks, make architectural decisions, and review short diffs/summaries.
- Do NOT read large files, grep across the repo, edit source files, or run `pnpm lint` / `typecheck` / `vitest` / `build` directly.
- Always delegate:
  - Codebase discovery & searches -> `gentle-ai-explore`
  - File edits, scaffolding, refactors -> `gentle-ai-worker`
  - Test/lint/typecheck/build execution -> `gentle-ai-verify`
- Request concise summaries (file paths, changed behavior, failing lines) from subagents instead of raw full logs or whole file dumps.

## Where the truth lives

1. **`odd/tasks/pdf-studio-bundle.md` is the spec.** Read it from the top and stop at
   `## Log`. Its `## Specs` (`S1`…`S9`) are authoritative, and the quoted strings, error
   messages and examples in them are exact; a later unit (`S10`…`S26`) gets its spec inside the
   log entry that introduces it. Everything from `## Log` down is append-only
   history: entries record what was decided, what was observed on a live host, and what was
   deliberately left out. Read the latest entries before changing behavior — an entry usually
   explains why the code looks the way it does.
2. **`src/` and `test/` are the source of truth for behavior.** Where this file, `docs/` or
   the feature document disagree with them, the code and its tests win, and the disagreement is
   a documentation bug to fix.
3. **`docs/template-syntax.md` is a contract, not prose.** Every form on that page is rendered
   by a test, and the complete example there is byte-for-byte the `TEMPLATE` constant in
   `test/render/fixture.test.js`. Change one side without the other and the contract is broken,
   even when the suite is green.

## The rule set

[`.agents/rules/`](.agents/rules/) is the rule set this file defers to: architecture
boundaries (`architecture.md`), conventions (`code.md`), product rules a refactor must not break
(`business.md`) and the verification gates (`verification.md`). Precedence is the feature
document's `## Specs` first, then `.agents/rules/`, then general style. The rules below are the short
form; where both exist, `.agents/rules/` is the detail.

## Commands

```sh
npm install                  # dependencies (npm only; no pnpm lockfile)
node --test test/            # the suite; `npm test` is the same command
npx tsc --noEmit             # types; `npm run typecheck`
npm run build                # dist/app.js + dist/api.js
npx directus-extension validate
npm run test:e2e             # Playwright E2E against a disposable host
```

The suite is plain `node:test` with no runner dependency, so a single file is
`node --test test/render/fixture.test.js`. Node strips the TypeScript types of `src/` directly;
there is no compile step for tests. `npm run test:e2e` runs the Playwright suite against a
disposable Directus host configured with `PDF_STUDIO_E2E_URL`, `PDF_STUDIO_E2E_EMAIL` and
`PDF_STUDIO_E2E_PASSWORD`.

## Rules

- **Test first.** Add the failing test for the rule you are about to implement, watch it fail for
  the reason you expect, then implement. `node --test test/` is the gate for every change.
- **Never weaken a test to make it pass.** No skipped tests, no loosened assertions, no deleted
  cases. When a pinned shape changes by design (a field list, an exact stylesheet string), update
  the assertion and say so in the log entry.
- **No new dependency without a stated reason.** `valibot` validates inputs; `parse5` and
  `css-tree` parse the HTML and CSS that the extension checks before conversion. These packages
  are bundled into `dist/api.js`. A new package needs its reason in the feature document's log.
- **Don't regress the shell contract.** PDF Studio owns `<!DOCTYPE>`, the `<head>`, the
  stylesheet links (order included) and the `<body>` wrapper. A template supplies body markup
  only.
- **Don't relax the document safety rules** in `src/generate/document.ts`: remote references
  are refused, `<script>` and inline handlers are stripped, and only validated `data:` images
  of an allowed type pass.
- **Stay download-only.** No code path writes to `directus_files` or `directus_folders`; the
  bundle has no Flow operation. A download is built in memory and returned.
- **Never commit unless asked.** Leave the working tree for the caller to review; do not stage,
  commit, push or publish.
- **English** in code, tests, comments and every artifact in this repository. Two exceptions are
  existing stored data and are not retranslated: the seeded theme `description` values in
  `src/shared/schema/definition.ts`, and the verbatim quoted request in the feature document's
  `## Log`.
- **Report what you verified.** A claim in the docs or in a log entry must be reproducible from
  the repository or from a command whose output you actually saw.

## Layout

| Path | What it is |
| --- | --- |
| `src/render/` | The template syntax engine. Marker parsing and HTML escaping; no I/O. |
| `src/generate/` | The shared pipeline: template and theme loading, document composition, Gotenberg calls, ZIP and merge, naming, diagnostics. |
| `src/endpoint/` | `GET /pdf-studio/preview/…` and `GET /pdf-studio/document/…`. |
| `src/interface/` | The optional alias presentation interface: **Preview** and **Download PDF**; the template comes from the collection configuration. |
| `src/layout/` | The collection sidebar layout: merged-PDF and ZIP downloads using the collection's assigned template. |
| `src/collection-template/` | The collection configuration interface: the **PDF Template** selector that saves `directus_collections.pdf_studio_template`. |
| `src/hook/` | Startup initialization, readiness gate, theme-deletion guard. |
| `src/shared/` | Schema definition and initialization plan, i18n catalog, Valibot schemas, batch ceiling (`limits.ts`), error codes. |
| `test/` | Mirrors `src/`; every directory is behavior-level, not unit-per-function. |
| `docs/` | The seven human pages linked from the README. |

`.codegraph/` holds a local code-intelligence database (symbols, callers, impact). It is not
part of the product: its own `.gitignore` keeps its files out of commits, so never treat its
absence as a missing dependency.

## Editing documentation

- `README.md`, `docs/`, `DESIGN.md`, `CONTRIBUTING.md`, `SECURITY.md` and `AGENTS.md` are
  for humans: concise, direct, examples only where they carry information.
- Every error code mentioned in docs must exist in the source and in the endpoint status map,
  with the status the docs state.
- A syntax example in `docs/template-syntax.md` without a rendering test is a bug.
- The feature document is append-only below the first `## Log` entry: add a new `L<n>` entry,
  never rewrite an earlier one.
