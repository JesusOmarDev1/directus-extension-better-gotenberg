# Business rules

The product rules below are what this bundle is. A refactor may change how they are implemented;
it may not change what they promise. Each one is pinned by a test or described in
`docs/`.

## Template resolution: assigned to a collection, never guessed

Templates are reusable. Generation resolves the template from the assignment saved on the
collection of the requested records.

- **The assignment decides; nothing is guessed.** A collection's template is the one saved in its
  native configuration (`directus_collections.pdf_studio_template_ref`). A collection with no
  assignment is `PDF_STUDIO_INVALID_CONFIGURATION`, even when it holds exactly one template; never
  pick one silently, never merge two.
- **Initialization never chooses a template.** It only moves an integer assignment an earlier release
  saved in `pdf_studio_template` into the json field: the old column is kept, never dropped, and every save of the PDF Template field, with a template or empty, writes the same assignment to it (hook `collections.update`), so a downgrade keeps working. Assignments are explicit and saved by an administrator:
  on Directus 12.2 updating collection configuration requires an admin identity.
- **Absent assignment, unreadable assignment and unreadable assigned template share one public
  refusal** — a uniform `PDF_STUDIO_INVALID_CONFIGURATION` diagnostic and status, so the assignment
  state is not disclosed before the assigned template is authorized. An unreadable assignment must
  not become "use another template", and the internal cause stays in the server log.
- **An empty template body is a refusal**, not a blank page.
- **A request may restate the assignment, never choose another one.** A malformed or repeated
  `?template=<id>` is `PDF_STUDIO_REQUEST_INVALID` (400) raised before any read. A well-formed value
  is compared only after the assigned template is read with the caller's permissions; a mismatch
  is `PDF_STUDIO_REQUEST_INVALID` (400) and the requested id is never fetched. It does not fall
  back after a failure.
- **`pdf_templates.name` is presentation only.** It is required and non-null; the collection
  configuration selector lists all readable templates by name. Resolution is always by template id, never by name.
- **Studio opt-in is per collection.** `directus_collections.pdf_studio_enabled` defaults to false;
  disabling it retains the template. Item and batch actions make no request unless enabled and
  assigned. The endpoint never reads the toggle.
- **The form layout is adopted once.** A missing group alias is created at startup and takes only
  its ungrouped declared fields; an existing group is never rearranged, and stored notes, custom
  widths and values are never touched.
- **Archiving hides, it does not disable.** An archived template or theme leaves lists, selectors
  and MCP `list_templates`; one already assigned or referenced keeps generating.
- **Content editors never select a template.** The item interface and the collection sidebar show
  no template picker, write no field configuration and send no template query; the saved
  assignment applies to every user, respecting permissions.

## Translations: the active language or an error

A translated field reads the row of the active language (`?lang=`, else `pdf_language`, else
en-US): exact code, same base language, then `pdf_language`. No match is an error, never a blank
or another language. Forms over the whole list (`#each`, counts, index paths) see every row.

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
- **All nine presets style common HTML without template CSS.** Keep all visual rules
  in each editable theme row, not in the print shell. Presets may style `:root`, the HTML elements
  listed in `preset-css.ts`, the shell wrappers `.pdf-studio-header` and `.pdf-studio-footer`,
  and the optional English classes `.pdf-note`, `.pdf-status` and `.pdf-total`. Forbidden:
  `!important`, `@page`, any id and any other class.
  `presetCssViolations` in `src/shared/schema/preset-css.ts` enforces it over the seeds at module
  load. Do not relax the list to make a new preset compile: change this rule first.
- **Complete editable stylesheets for nine presets.** Nine presets over the eight families `fonts/` ships —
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
  `<head>` and `<body>` wrappers are dropped and the content is flattened into PDF Studio's wrapper. Do not add a "full document"
  toggle to make that shape work.
- **The header and footer are composed inside the one `index.html`**, not sent as the engine's
  separate header/footer parts, so a run stays one conversion per record and `@page` margins keep
  controlling the content area.

## Watermark and password

- **Two sources, and the record field wins.** A template may hold a fixed password
  (`pdf_password`, stored with the host's reversible `encrypt` special) or name a record field
  (`pdf_password_field`). With the field set, the fixed password is never used, not even as a
  fallback.
- **A fixed password that cannot be decrypted refuses every output.** The mask is never a
  password. A merged file of several records is encrypted with the fixed password.
- **The record field names a value, it does not store one.** It is read with the requester's accountability and an unreadable, concealed or empty
  value fails the whole run.
- **Encryption is the last engine stage.** One merged file of several protected records is
  refused when the passwords are per record. No password ever reaches a filename, title or diagnostic.
- **`output=preview` (one record) and the HTML preview are unencrypted**, and still require
  reading the password field when one is named.
- **A role's field permissions cannot drop protection or watermark**: the template settings are
  read as system after the requester has read the template.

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
- **Generation reads `pdf_settings` as system.** Only operators managing the optional **PDF settings**
  panel need direct read/update access.
- **The template assignment is configuration, read as system.** Generation reads
  `directus_collections.pdf_studio_template_ref` beside `pdf_settings`, so no editor needs access to
  `directus_collections`; only an administrator can change it.
- **Every user data read carries the requester's accountability.** The assigned template, its
  theme and the records are read as the caller; a hidden field fails the generation instead of
  rendering as empty.
