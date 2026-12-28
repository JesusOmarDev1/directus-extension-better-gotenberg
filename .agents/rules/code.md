# Code conventions

## Language and shape

- **TypeScript, `strict`.** `npx tsc --noEmit` is a gate, so a type you had to loosen to compile
  is a design problem, not a style choice. Node strips the types directly: there is no compile
  step for `src/`, and every relative import carries its extension (`./foo.ts`).
- **Tabs for indentation**, single quotes, semicolons, as the existing files do. No formatter or
  linter is configured; match the file you are editing rather than introducing a style.
- **Named exports.** The only default exports in the repository are the five bundle entries
  (one `defineEndpoint`, one `defineHook`, two `defineInterface` and one `defineLayout`), because
  the host loads them that way.
- **Comment the non-obvious, not the obvious.** A doc comment explains why a shape exists and
  what breaks if it changes — see `src/shared/readiness.ts` or `src/generate/accountable.ts`. The
  repository favours a short "why" over a long "what".
- **English** in code, comments, tests and every artifact. One exception is stored data and is
  never retranslated: the seeded theme `description` values in `src/shared/schema/definition.ts`.
- **UI utilities** live in `src/styles/globals.css` as plain CSS classes prefixed `pdf-`
  (Tailwind-like naming without Tailwind or PostCSS). Component-specific styles stay in the Vue
  `<style scoped>` blocks; do not add element selectors or resets to `globals.css`, and keep the
  `pdf-` prefix so the injected stylesheet cannot collide with Directus Studio.

## No I/O without a port

Every external effect goes through a port, and the port is injected:

- **Network** → `HttpPort` (`src/generate/gotenberg.ts`), produced by `createHttpPort()`;
- **Directus** → `DataPort` (`src/generate/types.ts`), produced by `directus.ts` /
  `accountable.ts`;
- **Filesystem** → the fonts `FsPort` (`src/generate/fonts.ts`), produced by
  `createFontsSource()` in `fonts-node.ts`.

Consequences that are rules, not advice:

- **A test never opens a socket, reads the operator's disk or boots Directus.** It injects a fake
  port. If a new feature makes a test want the real thing, the feature needs a port.
- **Adapters are separate files.** The `node:` import belongs in the adapter (`http.ts`,
  `fonts-node.ts`), never in the module that has the logic.
- **A port's shape is data.** Requests and responses are plain values, so a fake is a plain
  object and no mocking library is needed.

## Test first

The workflow is RED → GREEN → PRESERVE → REFACTOR, with the rule stated before all of it (see
[verification.md](verification.md)).

- **RED.** Add the behaviour-level test, run it, and watch it fail for the reason you expect. A
  test that fails to load (`ERR_MODULE_NOT_FOUND` for the module you have not written yet) counts
  only when you say so explicitly in your report.
- **GREEN.** Implement the minimum, run the focused file, then `node --test test/`.
- **PRESERVE.** For each existing command, option or message the change touches, add one test that
  proves the previous behaviour still holds.
- **Assert the observable effect**, through the public entry: the returned document, the error
  code, the status, the exact message, and that a rejected input left stored data untouched.
  Never assert internal storage, a private helper or an implementation detail.
- **Test scratch stays outside the worktree.** Use a fresh system temp directory, never a path
  inside the repository, and clean up what you created.
- **No runner dependency.** Plain `node:test`; one file is `node --test test/render/fixture.test.js`.
  The Playwright suite (`npm run test:e2e`) is the separate automated E2E gate and needs a
  disposable host; the `node:test` suite still never boots Directus.

## Documentation is bound to tests

- **`docs/template-syntax.md` is a contract.** Every form on that page is rendered by a test, and
  the complete example there is byte-for-byte the `TEMPLATE` constant in
  `test/render/fixture.test.js`. Change one side without the other and the contract is broken even
  when the suite is green.
- **A changed command, option or message updates its help text and its docs** in the same change:
  the interface field options in `src/interface/index.ts`, the Studio copy in the i18n catalog,
  the page under `docs/`, the error table in `docs/troubleshooting.md` when a code is added.
- **Every error code in the docs exists in the source** (`src/shared/errors.ts` and the
  diagnostics modules) with the status the docs state.
- **Do not write version claims you did not test.** Documented versions are the tested ones:
  Directus `^12.2.0` (tested on every release from 12.2.0 to 12.8.0), PostgreSQL only, Gotenberg
  9.16.0.

## Dependencies

`valibot` validates inputs, `parse5` parses HTML, `css-tree` parses CSS, and `bignumber.js` (pinned)
does the exact decimals of template conditions and calculations. They are runtime
`dependencies` so that the API build bundles them into `dist/api.js`.

`@modelcontextprotocol/server` (pinned, Apache-2.0; brings `zod`, MIT) is the official MCP SDK
behind `POST /pdf-studio/mcp`: it follows the protocol revisions clients use, which a hand-written
handler would have to track. The API build loads it on first use from `dist/api-chunks/`, with
`zod` in its own chunk so that no chunk imports `api.js` back (an extension reload re-imports only
`api.js`).

`@hyzyla/pdfium` (pinned, MIT, no dependencies; its wasm is PDFium, BSD-3-Clause and Apache-2.0)
draws the pages `preview_template` shows: Gotenberg cannot turn a PDF into an image, and a
screenshot of the HTML shows no page breaks, repeated headers or page numbers. Only a preview loads
it. The build copies `pdfium.wasm` (5.3 MB) beside the chunk instead of inlining it as base64.

- **No new runtime dependency without a stated reason** in the commit message or pull request, and **a bundle-size check** of the built `dist/api.js` before and after.
- **Prefer writing the small thing.** The catalog, the ZIP writer and the error class are
  in-repo because the alternative was a package for a few dozen lines.
- **Package manager is npm.** No pnpm lockfile, no pnpm scripts, and `npm install` is the only
  install step.
- **Never commit `dist/` or `node_modules/`.** Both are ignored.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), in English, one logical change per
commit: `feat(design): document the preset variables`,
`fix(endpoint): answer 403 when a selected id is unreadable`. Scopes follow the directory or the
concern: `render`, `generate`, `endpoint`, `interface`, `layout`, `mcp-guide`, `hook`, `schema`, `i18n`,
`docs`, `test`, `build`, `deps`.

**Never commit, stage, tag or publish unless the caller asked for it.** Leave the working tree for
review, and report the files you changed.
