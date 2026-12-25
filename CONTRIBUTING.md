# Contributing

## Setup

Requirements, running a local host, architecture and the disposable E2E host are in
[docs/development.md](docs/development.md).

```sh
npm install          # npm, not pnpm: no pnpm lockfile ships
node --test test/    # the suite: node:test, no runner dependency
```

Docker is needed to run the compose host (`docker-compose.yml`) end to end and to run the
Playwright suite (`npm run test:e2e`), which targets a disposable host. Nothing else in the
workflow requires it.

### PDF.js worker packaging

`pdfjs-dist` is pinned to `6.4.299` in `devDependencies`. Studio's CSP blocks PDF.js's default
data-URL worker, so `scripts/pdf-worker.mjs` reads
`node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs` and writes the exact bytes into a string
module at `src/interface/pdf-worker-source.js`. That module is generated and ignored: never edit
or commit it. `prebuild` and `predev` regenerate it before every build or watch run, and
`test/interface/pdf-renderer.test.js` runs the script first so the suite works from a fresh
checkout. Bump the exact `pdfjs-dist` pin and regenerate together.

## Verification gates

All gates must pass before a change is proposed. Run them in this order; the first two are fast.

| Gate | Command | What it proves |
| --- | --- | --- |
| Tests | `node --test test/` | Behavior, through the public entry points of each entry. |
| Types | `npx tsc --noEmit` | Strict checking of TypeScript modules; no emit. This does not type-check Vue SFCs or JavaScript tests. |
| Build | `npm run build` | The bundle produces `dist/app.js` and `dist/api.js`. |
| Manifest | `npx directus-extension validate` | `package.json` still declares a valid bundle: five entries (endpoint, hook, interface, layout, interface) and `host: ^12.2.0`. |
| E2E | `npm run test:e2e` | The Playwright suite against a disposable host: native collection settings (including raw ID editing and clipboard), Studio opt-in, PDF.js preview, theme styles, merged/ZIP downloads, localized diagnostics, and zero Files/Folders mutations. |

`npm test`, `npm run typecheck`, `npm run build` and `npm run validate` are the same
commands without `npx`. The E2E suite needs the disposable compose host and its credentials in
`PDF_STUDIO_E2E_URL` (fallback `http://127.0.0.1:8066`; set `http://127.0.0.1:8055` for the default Compose port), `PDF_STUDIO_E2E_EMAIL` and
`PDF_STUDIO_E2E_PASSWORD`; run `npx playwright install chromium` once per machine. The suite
changes settings, collections, users and rows on the host, so it refuses to run unless
`PDF_STUDIO_E2E_DISPOSABLE=1` is set: set it only for a host you can throw away. It creates the
`pdf_audit_records` collection it needs when the host has none. On a fresh host
with no `pdf_settings` row the suite creates the minimal row using `PDF_STUDIO_E2E_GOTENBERG_URL`
(default `http://gotenberg:3000`); it never overwrites an existing row. See
[Installation](docs/installation.md).

## Branch and commits

- Branch from the current feature branch (`feat/pdf-studio-bundle` in this cycle) with a
  descriptive name: `feat/header-footer`, `fix/theme-guard-escapes`.
- [Conventional Commits](https://www.conventionalcommits.org/), in English:
  `feat(design): document the preset variables`,
  `fix(endpoint): answer 403 when a selected id is unreadable`,
  `test(hook): pin the guarded field list`,
  `docs(design): correct the preset table`.
  Scopes follow the directory or the concern: `render`, `generate`, `endpoint`, `interface`,
  `layout`, `hook`, `schema`, `i18n`, `docs`, `test`, `build`, `deps`.
- One logical change per commit. `dist/` and `node_modules/` are ignored; never commit them.
- Nothing is published from this repository in this cycle: no `npm publish`, no Marketplace
  listing.

## Adding a feature

Test-first. The behavior of record is `src/`, `test/` and `docs/`:

1. **Specify.** State the rule, including exact messages and examples, in the issue or pull
   request before writing code.
2. **Red.** Add the behavior-level test that states the rule and watch it fail for the reason you
   expect. Assert the observable effect: the returned document, the error code, the status, the
   exact message, and that a rejected input left stored data and counters untouched.
3. **Green.** Implement the minimum change in `src/`.
4. **Preserve.** Add one test per existing behavior that shares the code you touched.
5. **Document.** Update `README.md` or the page under `docs/` that describes the behavior, the
   error table in `docs/troubleshooting.md` when a code is added, and the interface field
   options or Studio copy whose surface changed.
6. **Record.** In the commit message or pull request, give the decision, the RED and GREEN
   evidence (commands and counts) and anything you could not verify.

## Adding a theme preset

1. Add the entry to `THEME_SEEDS` in `src/shared/schema/definition.ts`: `name`,
   `description`, and `css` that styles `:root` variables plus only the allowed
   element selectors — `src/shared/schema/preset-css.ts` validates the seed at module
   load and rejects `!important`, `@page` and any selector outside the closed set
   (see `.agents/rules/business.md` for the list). The preset must name a family that
   `fonts/` delivers, through its `--font-*` variable with a quoted fallback.
2. Update the pinned list and count in the tests that assert the seeds
   (`test/hook/plan.test.js`, `test/hook/initialize.test.js`, `test/shared/preset-css.test.js`), then extend
   [docs/configuration.md](docs/configuration.md), the preset table in
   [DESIGN.md](DESIGN.md), and the collections table in [README.md](README.md).
3. Accept the seam: seeds are inserted only while `pdf_themes` is empty. A new preset reaches
   fresh installs and instances whose `pdf_themes` has no rows; an existing instance keeps its
   current rows, so the docs must not promise that an upgrade adds a preset.

A theme a user creates needs none of this: it is a row with CSS.

## Documentation rules

- Every template-syntax example in `docs/template-syntax.md` is rendered by a test, and the
  complete example there must stay byte-for-byte identical to the `TEMPLATE` constant in
  `test/render/fixture.test.js`. Adding an example means adding the test that renders it.
- Every error code documented must exist in the source (`src/shared/errors.ts` and the
  diagnostics modules), with the status the docs state.
- Documented versions are the tested ones: Directus `^12.2.0` (tested on every release from 12.2.0 to 12.8.0),
  PostgreSQL only, Gotenberg 9.16.0. Do not write "works with any version" style
  claims.
- Always pin the exact latest Gotenberg release, and re-run E2E on each bump.
- CSS snippets in `DESIGN.md` are illustrative; only the template syntax page is bound to
  tests.
- All artifacts are English.
