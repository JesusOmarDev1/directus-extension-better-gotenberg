# Business rules

The product rules below are what this bundle is. A refactor may change how they are implemented;
it may not change what they promise. Each one is pinned by a test or by an explicit decision in
the feature document's log.

## Template resolution: bound to a collection, never guessed

`pdf_templates.collection` binds a template to one collection, and generation resolves the
template from the collection of the records it was asked for.

- **Exactly one readable template, or a refusal.** Zero templates for a collection, or more than
  one matching, is `PDF_STUDIO_INVALID_CONFIGURATION`. Never pick one silently, never merge two.
- **A template bound to another collection, or a `?template=` id that is not readable, is treated
  as missing** — also `PDF_STUDIO_INVALID_CONFIGURATION`. An unreadable template must not become
  "use the default".
- **An empty template body is a refusal**, not a blank page.
- **An explicit selection wins.** `?template=<id>` on the endpoint and the operation's `Template`
  option resolve before the collection lookup; they do not fall back after a failure.

## Themes: mandatory to render, optional to save

- **Saving an incomplete template is allowed.** A template with no theme can be stored and edited.
- **Preview and generation require a readable theme.** Empty, missing or unreadable is
  `PDF_STUDIO_THEME_UNAVAILABLE` (403 on the endpoint). This is deliberate: "no theme" is a
  half-configured template, not "unstyled document".
- **A theme is CSS, and only CSS.** It may set `--pdf-*` custom properties and normal rules.
- **A theme may not define `@page`.** Page geometry belongs to the template stylesheet; a theme
  that defines `@page` fails the generation with an actionable `PDF_STUDIO_TEMPLATE_INVALID`. The
  guard masks comments and strings and decodes CSS escapes, so it is not fooled by `@p\61 ge`.
- **A referenced theme cannot be deleted.** Two layers, and the database is the invariant: the
  `pdf_templates.theme` FK is `RESTRICT` (non-deferred), and the `pdf_themes.items.delete` filter
  refuses the whole selection with `PDF_STUDIO_THEME_IN_USE` (409) before the database sees it. A
  mixed selection is refused as a whole; unreferenced themes delete normally. Do not "improve" a
  refuse into a cascade, a `SET NULL`, or a silent reassignment.
- **Copying a theme creates a row and reassigns nothing.** Templates keep pointing at the
  original.
- **A preset seed may style `:root` and a closed set of elements, nothing else.** Allowed
  selectors: `:root`, `body`, `h1`… `h6`, `p`, `table`, `thead`, `th`, `td`, `tr`, `pre`, `code`,
  `ol`, `ul`, `li`, `blockquote`, `hr`, `a`, `img` — each optionally narrowed by a pseudo-class
  and combined with the descendant and child combinators — plus the two wrapper classes
  `pdf-studio-header` and `pdf-studio-footer`. Forbidden: `!important`, `@page`, any id, and any
  class the bundle does not own, because a template's classes are its own business.
  `presetCssViolations` in `src/shared/schema/preset-css.ts` enforces it over the seeds at module
  load. Do not relax the list to make a new preset compile: change this rule first.
- **One preset per delivered font family.** Nine presets over the eight families `fonts/` ships —
  Inter serves Professional, Modern and Software, Lato serves Editorial and Executive — so no
  seed opens its font stack with a family this bundle does not deliver. An operator's stored
  theme may name anything the engine carries; a shipped seed may not.
- **The nine presets are seeded only into an empty `pdf_themes`.** An edited preset survives every
  restart and a deleted preset stays deleted — so the docs must never promise that an upgrade adds
  a preset.

## Generation: the endpoint writes nothing, nothing is ever deleted

- **The endpoint persists nothing.** It builds the deliverable in memory and answers it. There is
  no Files port in that path at all, and an editor needs no `directus_files` permission.
- **The Flow path writes, and only writes.** One folder per run under the bundle's `PDF Studio`
  folder in Directus Files, one file inside it.
- **Nothing deletes anything, anywhere.** No retention sweep, no cleanup of a failed run's empty
  folder, no removing a generated file. Accumulation is documented and belongs to the operator.
  A "cleanup" feature would be a new decision, not a fix.
- **No generation history is stored** beyond the Flow log.
- **A failure must not answer a partial document.** Bytes are written once, with an explicit
  `Content-Length`, and a response that already started is destroyed rather than completed short.

## Document shell: PDF Studio owns the frame, the template owns the body

- **PDF Studio owns `<!DOCTYPE>`, the `<head>`, the `<meta charset="utf-8">`, the stylesheet links
  (order included) and the `<body>` wrapper.** A template supplies body markup only.
- **Stylesheet order is part of the contract**: `global.css`, then `theme.css`, then
  `template.css`, then `fonts.css` when fonts are delivered. Later wins in a cascade, so the order
  is the override policy.
- **A full-HTML template is a usage error to document, not a mode to support.** Its `<html>`,
  `<head>` and `<body>` end up nested inside PDF Studio's wrapper. Do not add a "full document"
  toggle to make that shape work.
- **The header and footer are composed inside the one `index.html`**, not sent as the engine's
  separate header/footer parts, so a run stays one conversion per record and `@page` margins keep
  controlling the content area.

## Defaults and naming

- **A4 portrait, 12 mm margins on every side**, from `global.css`. A template overrides page
  geometry with `@page` in its own stylesheet and inherits the default when it says nothing.
- **Two names exist per run, and they are different on purpose.** The operator-facing filename
  (`{prefix}{readable}.{pdf|zip}`) and the internal entry name (`0001.pdf`, `0002.pdf`, … zero
  padded), which is also the merge order, so selection order survives. Never make them the same
  name.
- **`pdf_settings` is read per run**, so a change applies to the next generation with no restart.
  `batch_size` is a cap when set, and empty means no cap of that kind. `timeout_seconds` defaults
  to 30.

## Locale and diagnostics

- **Diagnostics are answered in the requester's language**: `es-MX` and `en-US`, from the catalog
  that ships with the bundle, `en-US` as the fallback. A locale never changes a code, a status, a
  value or a permission — only wording.
- **The nine preset theme names stay English.** They are stored data a template references by
  relation, not interface copy; translating them would rename rows on existing instances.
- **A message names what to fix and never what was read.** No field value, no record body, no
  settings value, no engine payload. See [architecture.md](architecture.md#diagnostics).
- **Privileged detail is administrator-only.** The schema conflict is shown to an administrator
  because they can correct it, hidden from everyone else, and always logged.

## Permissions, as a product rule

- **No content role is granted `directus_flows`.** Permission filters are license-gated on an
  unlicensed instance, so that read exposes every flow on the instance and lets the role trigger
  all of them. Editors use the endpoint; Flows are the administrator and automation path. Do not
  "fix" the missing Studio button by granting the permission.
- **`pdf_settings` is never granted to a role.** Generation reads it as system in both paths.
- **Every user data read carries the requester's accountability.** A hidden field fails the
  generation instead of rendering as empty.
