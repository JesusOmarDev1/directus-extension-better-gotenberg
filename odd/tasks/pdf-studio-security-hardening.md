# PDF Studio security hardening

Baseline: `main` at `fdb88b8`; scope: source fixes for the corroborated defensive audit findings. Local delivery only.

## Specs

- **S1** — “Dale entonces haz las correcciones correspondientes”

## Tasks

- **T1 · S1** — document HTML/CSS validation and Gotenberg conversion defense · bounded writer · uncommitted.
- **T2 · S1** — bound engine response reads · bounded writer · uncommitted.
- **T3 · S1** — fail closed on theme deletion during initialization; preserve operator-owned field metadata and unspecified constraints · bounded writer · uncommitted.
- **T4 · S1** — do not expose assignment state before reader authorization · bounded writer · uncommitted.
- **T5 · S1** — integrate, check the repository gates and record evidence · parent · uncommitted.

## Log

### L1 — Authorization

> Dale entonces haz las correcciones correspondientes

### L2 — Scope and safeguards

The immediately preceding audit identified incomplete HTML/CSS validation, unbounded Gotenberg response reads, legacy theme-delete behavior, destructive defaults in field updates, and assignment disclosures. Preserve legitimate templates, normal request behavior and the authorized user's access. Use only benign fixtures that exercise protection contracts; do not develop bypass samples or exploitation tests. The transitive development Axios advisory stays follow-up: production bundle reachability was not verified. No changes to unrelated deployment, no staging, commit, push, or PR.

### L3 — Verification and remaining checks

T1–T4 passed local and independent verification. The final integrated suite passed 523/523; types, build, manifest and diff checks passed. The HTML verifier found a language-metadata regression; the focused RED and 30/30 independent recheck verified the correction. See [L67 and L68](pdf-studio-bundle.md#l67--defensive-security-hardening) for measurements and details.

T5 local verification is complete. Live E2E is pending disposable Directus configuration, and native review did not start (`managed_assets_outdated`). Changes remain uncommitted on `fix/pdf-studio-security`; `main` is unchanged.
