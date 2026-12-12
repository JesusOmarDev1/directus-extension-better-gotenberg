# Rules for AI agents editing this repository

This directory is the canonical rule set for an AI agent that edits this repository. It is
what [AGENTS.md](../AGENTS.md) points at, and it is written to be read before the first edit,
not after the first failure.

## Precedence

When two sources disagree, the higher one wins:

1. **The ODD feature document** — [`odd/tasks/pdf-studio-bundle.md`](../odd/tasks/pdf-studio-bundle.md),
   read from the top and stopping at `## Log`. Its `## Specs` (`S1`…`S13`) are authoritative, and
   the quoted strings, error messages and examples in them are exact. Entries below the first
   `## Log` heading are append-only history: read the latest ones before changing behaviour, and
   add a new `L<n>` entry instead of rewriting an earlier one.
2. **These rules** — the boundaries a change must keep.
3. **General style** — naming, formatting, phrasing. Follow the surrounding code.

`src/` and `test/` are the source of truth for behaviour. Where a page or a rule disagrees with
them about what the code does, the code and its tests win and the prose is a bug to fix.

## What is in here

| File | Answers |
| --- | --- |
| [architecture.md](architecture.md) | Which module may do what: boundaries, ports, the accountability rule, diagnostics, error codes. |
| [code.md](code.md) | How code is written here: TypeScript, exports, test-first, dependency policy, commits. |
| [business.md](business.md) | Product rules a refactor must not violate: template binding, themes, shell ownership, defaults, retention. |
| [verification.md](verification.md) | What must pass before a change is done, and when a claim needs live-host evidence. |

## Rules of engagement

- **One focused change.** Do not widen the edit surface you were given, do not refactor on the
  way past, and do not fix unrelated files to make a check pass.
- **Never weaken a check.** No skipped tests, no loosened assertions, no deleted cases. When a
  pinned shape changes by design (a field list, an exact stylesheet string), update the assertion
  and say so in the log entry.
- **Report only what you observed.** A claim in the docs, a rule here or a log entry has to be
  reproducible from the repository or from a command whose output you actually saw.
- **Never commit unless asked.** Leave the working tree for the caller to review.
