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
- **An explicit selection wins.** `?template=<id>` on the endpoint resolves before the collection
  lookup; it does not fall back after a failure.
- **`pdf_templates.name` is presentation only.** It is optional and nullable; the item interface
  and the collection sidebar display it when non-empty and fall back to `Template {id}`. Resolution
  is always by template id, never by name. The selectors list the collection's readable templates
  with `id`, `name` and collection, pass the chosen one as `?template=<id>`, auto-select the only
  one, and never silently guess when several are readable.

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

## Generation: download-only, nothing is persisted

- **There is no Flow operation and no Files port.** No runtime code path creates anything in
  `directus_files` or `directus_folders`; the deliverable is built in memory and returned in the
  response. An editor needs no `directus_files`, `directus_folders` or `directus_flows`
  permission.
- **No generation history is stored.** Nothing is written anywhere; the response is the only
  output.
- **The UI surfaces the endpoint's message.** Both Studio entries send `Directus-Locale` and show
  the endpoint's localized `errors[0].message`, including a JSON body received as a Blob on a
  failed download. Network or non-JSON failures keep a localized generic message; a 404 carries the
  cached-extension refresh advisory.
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
- **Two names exist per request, and they are different on purpose.** The operator-facing
  filename — single-record PDF `{prefix}{readable}.pdf` (title, then description, then record id);
  multi-record merged PDF `{prefix}{count}-documents.pdf`; ZIP `{prefix}{count}-documents.zip` —
  and the internal entry name (`0001.pdf`, `0002.pdf`, … zero padded), which is also the merge
  order, so selection order survives. Never make them the same name.
- **`MAX_BATCH_RECORDS = 100` is a hard ceiling for every generation request.**
  `pdf_settings.batch_size` must be a whole number from 1 to 100 and can only lower it; an empty
  value means the ceiling of 100 applies. A request over the effective limit fails before any
  template or record is read with `PDF_STUDIO_BATCH_TOO_LARGE` (413). The sidebar states the
  selection count and output format and disables downloads above 100 with an explanation.
- **`pdf_settings` is read per run**, so a change applies to the next generation with no restart.
  `timeout_seconds` defaults to 30.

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
  all of them. There is no Flow operation: editors use the endpoint through the item interface and
  the collection sidebar. Do not add a Flow path by granting the permission.
- **`pdf_settings` is never granted to a role.** Generation reads it as system.
- **Every user data read carries the requester's accountability.** A hidden field fails the
  generation instead of rendering as empty.
