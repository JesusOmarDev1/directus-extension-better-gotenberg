# Implementation-ready syntax runner

Added after foundation plan. Replaces previous attribute-based syntax with the
user-approved `$`/`@item`/`#if`/`#each`/`{{blank}}` contract. Date and image
markers stay unratified; do not publish them as stable API in this cycle.

Registry entry: `syntax-approved-recording`. 

## Specs

- **S1 — contract.** “`$` means the selected record.” “`@item` means the current
  related item.” “`#` opens a block; `/` closes it.” `{{#each $lines}}…{{else}}
  …{{/each}}` repeats content; else renders once on zero items. `{{#if $notes}}`
  hides `null`, `false`, empty or whitespace-only strings, empty lists; numeric
  `0`, `true`, and non-empty values show. Error on markers in HTML attributes,
  unclosed blocks, duplicate else, blank outside padded loop, padTo without
  blank, nested loops, `@item` outside loop/body.
- **S2 — padding.** `{{#each $lines padTo=4}} … {{blank}} … {{/each}}`. Rendered
  result: 0→0+4, 2→2+2, 4→4+0, 6→6+0 real+blank rows. Padding never truncates
  real items. No `@item` in blank branch. Labels: `padTo=4` exact token.
- **S3 — scope.** Inside an `#each` body, unscoped `$field` keeps reading the
  root record, and `@item` exists only in the real branch (not blank/else).
  Either branch stays intact after an intervening row is inserted between them.
- **S4 — escaping and β.** Field content prints as text; `<` and `&` never become
  executable HTML. `{{else}}` never doubles as `{{blank}}` and vice versa.
- **S5 — availability.** Inaccessible fields produce a neutral “campo no
  disponible” diagnostic with the N-ésimo source block where applicable; N counts
  all source blocks, not branch index. Diagnostics and positions must not expose
  field paths or stored template/HTML text. Marker in attribute value errors
  before data loads.
- **S6 — fixture table.** Reference fixture uses `order OS-104` with two lines.
  Expected output for each 0/2/4/6 length is exactly 1 `<h1>Order OS-104</h1>`,
  else branch html when notes empty, and the table body with N real then 4-N
  blank rows for N<4, or N real rows for N>=4.
- **S7 — docs.** README section uses only forms that appear in tests as-is.

## Tasks

- **T1 · S1–S4** delegated writer — values, conditions, unpadded repeat scope,
  and escaping; tests RED→GREEN per rule + regression tests for rows and markers.
  Padding (`padTo`/`{{blank}}`) remains deferred to T2.
- **T2 · S2, S5** route inline — padTo/blank and diagnostics; tests RED→GREEN; regression: rows and markers unchanged until padding rule lands.
- **T3 · S6** route inline — reference fixture sync (write template once, assert outputs for 0/2/4/6). Evidence in Log.
- **T4 · S7** route inline — README syntax section matches tests only after T1–T3 pass total suite.

## Log

### L1 — Establishment (structured from this session)
planned syntax cycle; parent authorization recorded 2026-12-02 (this file replaces
the old data-* contract for rendering, not for static analysis of legacy content).

### L2 — T1 post-cut-B defect fix (three defects reported by independent verification)
- S1: attribute scan toggled `inTag` on raw `<`/`>`, so a `>` inside a quoted
  attribute value ended the tag early and a marker in that attribute was
  accepted; the scan now skips quoted attribute values.
- S5: block numbering counted only opens strictly before the marker, so a
  condition on an open marker reported the previous block (or none for the
  first); the number is now the containing block, 1-based. Existing positional
  phrase and Line/column/snippet position object kept.
- S5: unknown-marker and unknown-close diagnostics no longer interpolate author
  template text into `message`.
- Evidence: RED — `node --test test/repeat.test.js test/conditions.test.js
  test/values.test.js` exit 1, 38 tests / 35 pass / 3 fail (the three new
  conditions.test.js cases). GREEN — same command exit 0, 38/38 pass. PRESERVE
  differential against the pre-fix file: attribute rejection, "2-ésimo bloque"
  for nested blocks, and repeat body output unchanged; the first-block case now
  reports "1-ésimo bloque" instead of no number, as intended.
