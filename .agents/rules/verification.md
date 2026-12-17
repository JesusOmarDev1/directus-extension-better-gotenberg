# Verification

A change is not done because it compiles. These are the gates, in this order, run from the
repository root.

| Gate | Command | What it proves |
| --- | --- | --- |
| Tests | `node --test test/` | Behaviour, through the public entry points. `npm test` is the same command. |
| Types | `npx tsc --noEmit` | `strict` TypeScript over `src/` and `test/`, no emit. `npm run typecheck` is the same command. |
| Build | `npm run build` | `dist/app.js` and `dist/api.js` are produced. |
| Manifest | `npx directus-extension validate` | `package.json` still declares a valid bundle: four entries (endpoint, hook, interface, layout), `host: ^12.2.0`. |
| E2E | `npm run test:e2e` | The Playwright suite against a disposable host: multi-record merged and ZIP downloads, template selection, localized copy, endpoint error surfacing, and zero `directus_files`/`directus_folders` mutations. |

A single file is `node --test test/render/fixture.test.js`. Run the focused file while working and
the full suite before reporting; broad suites, builds and formatters run only when the task
authorizes them. The E2E suite needs the disposable compose host up; the `node:test` suite never
boots Directus.

No formatter or linter is configured. There is nothing to run beyond these gates, and adding
one is a decided change, not a convenience.

## What "done" means

All of the following, or an honest report of which one is missing and why:

1. **RED observed.** The new behaviour-level test failed for the expected reason before the
   implementation existed, and the log entry states the command and the counts. "The test file did
   not exist yet" is a valid RED only when said explicitly (`ERR_MODULE_NOT_FOUND` for the module
   you were about to write).
2. **GREEN observed.** The focused test passes, and then the full suite is green.
3. **PRESERVE covered.** Every existing command, option or message that shares the code you
   touched still has a test proving it behaves as before.
4. **No weakened assertion.** No skipped test, no loosened expectation, no deleted case. When a
   pinned shape changes by design, the assertion is updated and the log entry says which shape
   changed and why.
5. **Docs and help text updated** for every surface the change touched, including the error table
   when a code is added.
6. **`git status --short` shows only the files the change is supposed to touch**, with no scratch
   directory, no tool cache and no generated output.
7. **An `L<n>` entry appended** to [`odd/tasks/pdf-studio-bundle.md`](../../odd/tasks/pdf-studio-bundle.md),
   never rewriting an earlier one.

A failing gate is an obstacle to correct, not a result to report around. If the same cause fails
again after a real fix attempt and the next step would need a weakened check or a file outside
your edit surface, stop and report the failing command, its output and the diagnosed cause.

## When a claim needs live-host evidence

Unit tests prove what this bundle sends. They cannot prove what the engine does with it.

Live-host evidence is required **only for engine-interop changes** — the shape of the request the
engine consumes:

- multipart part names and the workdir layout the engine writes them into;
- which fonts actually embed in the PDF (`/BaseFont`, `/FontFile2`, Type3 vs CIDFontType2);
- print geometry: `@page` size and margins, the placement of the fixed header and footer across
  pages, `preferCssPageSize` behaviour;
- the merge stage's real answer and page order.

Everything else — permission checks, diagnostics, resolution, naming, ZIP structure — is proven by
the suite and needs no host.

Rules for that evidence:

- **A disposable fixture, never the operator's instance.** This repository's compose file
  (`docker-compose.yml`) is the fixture host; do not mutate an instance someone depends on, and do
  not leave probe data behind.
- **Read-only probes over the wire are fine**; a probe that writes goes to the fixture only.
- **Record the command and the observed output** in the log entry — the exact bytes, the
  `/BaseFont` line, the file listing. A claim that was not observed does not go in the docs.
- **State what was not verified.** A log entry that ends with "not verified: the printed placement
  on multi-page output" is a completed unit; a log entry that implies it was checked is a lie.

## Supported hosts

The declared host range is `^12.2.0`. The compose fixture (`docker-compose.yml`) runs the 12.2.0
floor; 12.6.1 is verified on its own disposable fixture with the Playwright E2E suite. Record
which host each observation came from in the log entry.

## Reference

- [`CONTRIBUTING.md`](../../CONTRIBUTING.md) — the same gates from a human contributor's side.
- [`docs/troubleshooting.md`](../../docs/troubleshooting.md) — codes, statuses, the trace id.
- [`odd/tasks/pdf-studio-bundle.md`](../../odd/tasks/pdf-studio-bundle.md) — the spec, and the log
  entries that record what was verified on which host.
