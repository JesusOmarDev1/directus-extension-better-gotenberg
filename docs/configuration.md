# Configuration

Three collections carry the configuration. The initialization hook creates them; they are
edited in the Studio like any other collection. Two more settings live on Directus's own
collection metadata: the PDF Studio toggle and the template assigned to a collection.

## Enable PDF Studio for a collection

1. As an administrator, open **Settings → Data Model → [collection] → Collection Configuration**.
2. Under **PDF Studio actions** (`Acciones de PDF Studio`), turn on **Enable PDF Studio**.
3. In **PDF Template** (`Plantilla PDF`), select a readable template and click Directus's **Save**.

The field is Directus's own item dropdown over `pdf_templates`. It lists all readable templates. You can reuse a template across collections if its
markup matches their fields. The native field menu lets you edit, copy or paste the raw
value, `{"key": 3, "collection": "pdf_templates"}`, where `key` is the template ID. Turning PDF Studio off makes the selector
read-only without clearing the saved assignment.

- **No automatic migration.** Initialization never assigns a template to a collection; you assign
  it explicitly where needed, even when there is only one template.
- **Every path uses the assignment.** HTML preview, PDF, merged PDF and ZIP resolve the one
  assigned template for all users, respecting permissions; no path picks a template implicitly.
- **No API override.** `?template=<id>` is accepted only when it restates the assigned id. A
  malformed or repeated value is refused with `PDF_STUDIO_REQUEST_INVALID` (400) before any read;
  a well-formed value is compared only after the assigned template is read with the caller's
  permissions, and a mismatch is refused with the same code without fetching the requested id.
- **Unassigned or unusable assignment.** A collection with no assignment, an unreadable
  assignment, or an assigned template that is missing or unreadable for the requester answers one
  uniform `PDF_STUDIO_INVALID_CONFIGURATION` (500) message, so the assignment state is not
  disclosed before the assigned template is authorized. The server reads the assignment and
  `pdf_settings` as instance configuration, and the template's `pdf_password_field`, `pdf_password` and
  `pdf_watermark` after the caller has read that template; the caller's permissions still decide which records,
  templates and themes are readable.

## Template logo

Each PDF template can carry one optional logo in its `pdf_templates.logo` field, a nullable
UUID relation to Directus Files. Select a readable PNG or JPEG (up to 512 KiB) in the template form; an
existing file can be reused across templates. A template without a logo is unchanged, and the
logo is configured per template, never globally.

- **Placement.** Add the `{{logo}}` marker in the body, header or footer text where the logo
  should appear (see [template syntax](template-syntax.md#template-logo)). A marker in an HTML
  attribute is rejected like every other marker. With no logo configured the marker renders
  empty; a template without the marker keeps its layout unchanged.
- **Validation.** A configured logo is loaded once per request under the requesting user's
  accountability through Directus `AssetsService`, even when the markup has no `{{logo}}`
  marker. The read is capped at 512 KiB (`MAX_LOGO_BYTES`) while streaming, the stream is closed
  on every exit, and the bytes are used only when the declared MIME is `image/png` or
  `image/jpeg` and matches the image signature. PNG or JPEG of at most 512 KiB is supported.
- **Output.** A valid logo is embedded into `index.html` as a validated `data:` URI inside the
  fixed decorative `<img class="pdf-logo" … alt="">` element, so the HTML preview, single PDF,
  merged PDF and ZIP all render the same logo without adding a multipart part. No public asset
  URL, filename or other operator data enters the markup, and nothing is written to Directus
  Files or Folders.
- **Failures.** A missing, unreadable, oversized, wrong-type or mismatched-signature logo is
  refused before records are read or anything is converted, with the localized
  `PDF_STUDIO_INVALID_CONFIGURATION` (500) diagnostic. For a logo the requesting user cannot
  read, grant read on that `directus_files` file or select a readable PNG/JPEG file.

## Time zone and language of formatted values (per template)

The [format helpers](template-syntax.md#format-helpers) write in the request's `?lang=`, else the
template's `pdf_language` (`en-US` when empty) and convert `timestamp` values to `pdf_timezone`.

| Field | Effect |
| --- | --- |
| `pdf_timezone` | IANA name such as `America/Mexico_City`; the dropdown also accepts other names. New templates default to `UTC`; a row with no value also uses UTC. `date` and `dateTime` values never shift. |

An invalid stored zone fails with `PDF_STUDIO_TEMPLATE_INVALID` (500) before any record is read.
Existing installations gain the field and its default at the next start; stored rows are not rewritten.

## Accessible PDF (per template)

The **Accessibility** options of a template are off by default and then add nothing to the
engine request.

| Field | Effect |
| --- | --- |
| `pdf_tagged` | Sends `nativeTaggedPdf=true`: headings, lists and tables are tagged for screen readers. |
| `pdf_bookmarks` | Sends `nativeBookmarks=true`: an outline built from `h1`–`h6`. Implies tagging. |
| `pdf_language` | Adds `lang` to the composed `<html>` and sets the language of the format helpers; a `?lang=` request overrides both. The dropdown offers only `es-MX` and `en-US` (no other value and no empty one, unless an administrator customized its choices); new templates default to `en-US`. A row with no value uses `en-US`, and another tag already stored (for example `pt-BR`) keeps working. |

- The language is stored in the PDF only when the PDF is tagged. A tagged PDF with no language
  says `en-US`.
- An invalid stored tag fails with `PDF_STUDIO_TEMPLATE_INVALID` (500) before the engine is called.
- Observed with Gotenberg 9: tags, language and bookmarks were still present after merge,
  optimization and `gray`, `cmyk` and `rgb` conversion. This checked that the structures exist;
  it is not a PDF/UA validation or certification.

## PDF title, watermark and password (per template)

Every generated PDF carries a title in its metadata: the download filename without `.pdf`. A
ZIP entry is titled as that record's single download would be; a merged PDF takes the merged
filename.

| Field | Effect |
| --- | --- |
| `pdf_watermark` | Text drawn diagonally, gray and translucent, over every page. It takes the [template markers](template-syntax.md#watermark). Empty, or blank after rendering, means no watermark. |
| `pdf_password` | A fixed password that opens every PDF of the template. Studio masks it, Directus stores it encrypted with its `SECRET`, and every API read answers `**********`. Empty means none. |
| `pdf_password_field` | The **name** of a field of the record itself (not the password, and not a related path), for example `tax_id`. Each PDF opens only with that record's value. Empty means none. |

With neither, the PDF is not protected. **When both are set, the record field wins**: the fixed
password is ignored, also when the record field is empty or unreadable.

With a fixed password:

- A single PDF, each ZIP entry and a merged PDF are encrypted with it. The ZIP itself is not.
- It is stored reversibly on purpose: a hash (Directus's `hash` field type) is one-way, so it
  could not be used to encrypt a PDF.
- If Directus's `SECRET` changes, the stored password cannot be decrypted. Every output is then
  refused with `PDF_STUDIO_TEMPLATE_INVALID` (500) until you type the password again and save.
  An unprotected PDF is never produced instead.
- The column is `text`, so any length can be stored. PDF readers use at most the first 127 bytes
  of a password.
- The Studio preview works as described below. Anyone allowed to edit the template can replace
  the password, but nobody can read it back through the API.

With a password field:

- The value must be non-blank text or a number. Anything else is
  `PDF_STUDIO_PASSWORD_EMPTY` (422), and nothing is generated for any record.
- The requester must be able to read the field, or the answer is
  `PDF_STUDIO_RECORD_UNREADABLE` (403). A concealed or hashed field reads as a mask and is refused.
- Encryption is the last stage, applied to a single PDF and to each ZIP entry; the ZIP itself
  is not encrypted. A merged PDF of several records is refused (`PDF_STUDIO_REQUEST_INVALID`,
  400): one file cannot have several passwords.
- The value is left out of filenames and titles: with `pdf_password_field` set to `title`, the
  file is named after `description` or the record id.
- The Studio **Preview** dialog and the HTML preview are not encrypted. The dialog's
  **Download** requests the encrypted file again, and offers no new-tab link.
- A template that prints the field (body, header, footer or watermark) prints the password.

The protection applies to the delivered file. It does not restrict a user who can already read
the record.

## Per-collection opt-in

Studio offers the PDF Studio actions for a collection only when an administrator turned the
collection on and it has a valid template assignment. Two collection metadata values decide it,
both saved with the native **Save** button in the collection configuration:

| Field | Type | Behavior |
| --- | --- | --- |
| `pdf_studio_enabled` | boolean | `false` by default: Studio offers no PDF Studio action for a collection nobody turned on. |
| `pdf_studio_template_ref` | nullable json | The assigned template as `{key, collection}` (see above). A value of any other shape counts as not assigned. An enabled collection without a valid assignment withholds the actions too. |

- **Studio only.** The item interface and the collection sidebar read the toggle from the
  collection metadata Studio already holds. The endpoint never reads it: the API routes, the
  `?template=<id>` rule, the error codes and the statuses are unchanged, so existing API clients
  keep working whatever the toggle says.
- **Withheld actions.** While a collection is off, or on without a valid assignment,
  **Preview**, **Download PDF**, merge and ZIP are disabled with a localized explanation of what
  an administrator has to change. Nothing is generated and no request is made.
- **Existing assignments are retained.** Releases before this one stored an integer in
  `pdf_studio_template`. On startup each such value is copied into `pdf_studio_template_ref`. The
  old column stays, hidden, and every save writes the same assignment to it, so an
  earlier release still reads the assignments, but see [going back](installation.md#going-back). If the copy fails, the old value is still used, the failure
  is logged and the next start tries again.
  Meanwhile the field looks empty. Saving it, with a template or empty, replaces the old value for good;
  to unassign, choose a template, save, then clear it and save.
  After an upgrade the actions stay off until each collection is turned on explicitly,
  one collection at a time — initialization never turns a collection on.
- **Unrelated settings keep working.** The sidebar's **PDF settings** section edits `pdf_settings`
  as before, whatever the toggle says for the collection being viewed.

## `pdf_settings` (singleton)

One row. Generation reads it as system, so no role needs a permission on it. It is read on
every run: a changed value applies to the next generation, with no restart.

The form is grouped into **Connection** (`gotenberg_url`, `timeout_seconds`), **Downloads**
(`filename_prefix`, `batch_size`), **PDF output** (`color_mode`, `optimize`, `optimize_passes`) and
**AI agents (MCP)** (`mcp_enabled` and a [setup guide](usage.md#mcp-server) with the configuration to
copy for each agent).

Installation seeds the row only when `pdf_settings` has no row (a fresh collection or an
existing empty one). A collection that already holds a row is never replaced or re-seeded, so
operator changes survive every restart. The seeded defaults are:

| Field | Seeded default |
| --- | --- |
| `gotenberg_url` | `http://gotenberg:3000` |
| `filename_prefix` | empty |
| `batch_size` | `10` |
| `timeout_seconds` | `30` |
| `color_mode` | `color` |
| `optimize` | `true` |
| `optimize_passes` | `["object_streams","dedup","compress_streams"]` |

These are installation defaults, not generator fallbacks: a row that leaves an optional field
empty keeps the generation fallback described in the table below (for example, empty `batch_size`
keeps the hard ceiling of 100, and an empty `optimize_passes` runs every pass).

**Gotenberg not running in Compose.** The seeded `http://gotenberg:3000` uses the compose service
name and resolves only inside that network. On any other host, edit `gotenberg_url` in the row to
the absolute `http`/`https` URL the Directus API can reach (a hostname, IP, or shared container
network address). Saving it applies to the next generation with no restart.

| Field | Type | Behavior |
| --- | --- | --- |
| `mcp_enabled` (MCP server) | boolean | Off by default. Turns on the read-only MCP server ([usage](usage.md#mcp-server)) at `/pdf-studio/mcp`; applies without a restart. Its tools read, with the calling user's permissions, the templates and themes, collection fields and their choices, language codes, and the one record a draft is rendered with. |
| `gotenberg_url` | string, required | Base URL of the Gotenberg service, for example `http://gotenberg:3000`. Must be an absolute `http`/`https` URL without a user name or password; trailing slashes are removed. It is used to call `/forms/chromium/convert/html` and `/forms/pdf/pipe` with a `merge` stage. Empty, malformed or carrying credentials: `PDF_STUDIO_SETTINGS_INVALID` naming the field, nothing is generated. |
| `filename_prefix` | string | Prepended to the generated filename after sanitizing: characters other than letters, digits, `.`, `_` and `-` become `-`, repeated dashes collapse, surrounding spaces are trimmed, it is cut at 80 characters and leading dots are removed. `acme-` produces `acme-OS-104.pdf` for one record and `acme-3-documents.pdf` for a three-record merged PDF. |
| `batch_size` | integer | Maximum records per request. Whole number from 1 to 100; it can only lower the hard ceiling of 100 (`MAX_BATCH_RECORDS`). Empty means the hard ceiling of 100 applies. Above the effective limit: `PDF_STUDIO_BATCH_TOO_LARGE` (413 on the endpoint) and nothing is read or converted. Below 1 or above 100: `PDF_STUDIO_SETTINGS_INVALID`. |
| `timeout_seconds` | integer | How long one conversion (or the merge) may take. Empty falls back to 30 seconds; zero or negative is `PDF_STUDIO_SETTINGS_INVALID`. The settings form accepts 1 to 300 when saving; a larger value already stored keeps working, up to a maximum of 3600 (anything higher is applied as 3600). Gotenberg has its own limit, `--api-timeout` (30 seconds by default): a value above it has no effect. A timeout raises `PDF_STUDIO_ENGINE_TIMEOUT`, which names the setting to raise. |
| `color_mode` | string | `color` (default when empty) keeps the document colors; `gray` (**Gray** / **Grises**), `cmyk` (for print; vivid colors may look duller) and `rgb` (for screens) convert the generated PDF through the engine's convert-colors stage. Anything else is `PDF_STUDIO_SETTINGS_INVALID`. |
| `optimize` | boolean | When true (the seeded value), a lossless `optimize` stage runs after each conversion and after the merge: packed object streams, deduplicated identical streams, recompressed images, compressed streams and font subsetting. It never lowers image quality; recompressing large images takes time. Empty does not optimize, and the sidebar's **PDF settings** panel shows the toggle as off. |
| `optimize_passes` | json | The list of active optimizer passes, shown as five checkboxes while `optimize` is on: `object_streams`, `dedup`, `recompress_images`, `compress_streams`, `subset_fonts`. An empty list turns all five off; an empty value (`null`) or an unusable one runs all five. Unusable means a value that is not a list of names, an object or empty (a list with unknown names and an object with non-boolean flags are read as they are); Studio then [warns](troubleshooting.md#the-studio-warns-about-the-optimization-passes) whoever generates. Only applies when `optimize` is true. |

**Where to edit these.** The collection sidebar's **PDF settings** section edits `color_mode`, `optimize` and `optimize_passes` directly from the collection view, in the Studio, with the current row values as starting point. Values an administrator or editor without permission on `pdf_settings` writes are refused by the API (403) and the panel asks them to contact an administrator; the download actions keep working. Edit the remaining fields (`gotenberg_url`, `filename_prefix`, `batch_size`, `timeout_seconds`) in the **PDF Settings** singleton. See [Permissions](permissions.md#pdf_settings).

A missing `pdf_settings` row is `PDF_STUDIO_INVALID_CONFIGURATION`: generation refuses before
reading any record. To recover, open **PDF Settings** in the content module, enter
`gotenberg_url` and save; no restart is needed.

**What a restart keeps.** Initialization adds only what is missing: operator-added field choices,
edited choice texts and edited labels or translations stay. A changed interface on one of the
bundle's fields is kept too, and logged as a warning. A failed translation or passes-migration
step is logged and does not close the generator. A pass that fails, for example because another
instance is installing into the same database, is retried up to four times (about 8 seconds).

The row is validated on every run, before any template or record is read, and nothing is coerced.
`gotenberg_url` must be a required absolute `http`/`https` URL with a host and without a user name or password; `filename_prefix` is at
most 64 characters; `batch_size` is a whole number from 1 to 100 when set; `timeout_seconds` is a
positive whole number when set; `color_mode` is `color`, `gray`, `cmyk` or `rgb` when set; `optimize`
is a boolean. `optimize_passes` is never refused: an unusable value runs every pass. A value that fails is refused with
`PDF_STUDIO_SETTINGS_INVALID`, whose message names the exact field (for example
`pdf_settings.batch_size is invalid: it must be a positive whole number no greater than 100`) and
never the validator's own error. Correcting the row applies to the next run; nothing needs a
restart.

**Form validation.** When saving, the Studio form also requires `gotenberg_url` to start with
`http://` or `https://` with no user name or password, and `timeout_seconds` to be empty or from 1
to 300. The URL rule accepts a port of up to five digits, so a port above 65535 saves but is
refused at generation. A validation rule an administrator already set on either field is kept.

**Upgrading.** Initialization turns the JSON editor of `optimize_passes` into checkboxes and
rewrites the stored object (`{"dedup": false, …}`, or an empty value) as the list of passes that
were active. A value holding unknown keys or non-boolean entries is left as stored. An earlier
release refuses to start on the changed field: see [going back](installation.md#going-back).

Initialization also replaces the URL rule and the message that an earlier release seeded on
`gotenberg_url`, only while each still holds exactly that text; customized ones are kept. A stored
URL with a user name or password now fails with `PDF_STUDIO_SETTINGS_INVALID` until you remove
them from the row.

What one run asks of the Gotenberg service, and how to size it, is in
[engine capacity](#engine-capacity).

## Engine capacity

`batch_size` and `timeout_seconds` decide what a run asks of the engine. Neither adds capacity
to it, and both are read on every run.

**Both are checked before anything is read.** The row is parsed, `gotenberg_url` is resolved
and `batch_size` is applied before any template or record is read. A URL the row cannot use
is refused with `PDF_STUDIO_SETTINGS_INVALID` naming `pdf_settings.gotenberg_url`; a missing
`pdf_settings` row is `PDF_STUDIO_INVALID_CONFIGURATION`. A selection over the effective limit is refused with `PDF_STUDIO_BATCH_TOO_LARGE` (`413` on
the endpoint). A run refused there reads no template or record, converts nothing and returns
nothing.

**`batch_size` caps records, and a record is one conversion.** `MAX_BATCH_RECORDS = 100` is a hard
ceiling for every generation request; `batch_size` can only lower it, and an empty value means the
ceiling of 100 applies. Because one record becomes one Chromium conversion, the effective limit is
also the largest number of conversion requests a single run can make.

**One run is bounded; runs are not.** The records of one run are converted with at most
four `POST /forms/chromium/convert/html` requests in flight at once, plus one
`POST /forms/pdf/pipe` after the last conversion when several records are selected in
`merged` mode. Every conversion request carries a `stages` field, in this order: `convert-colors` and
`optimize` when the settings ask for them, `set-metadata` (the title), then `stamp-text` and
`encrypt` when the template asks for them. The merge request runs `merge`, the same color and
optimizer stages, and `set-metadata`. `optimize` never lowers image
quality; converting colors is not guaranteed to shrink the file. Results keep selection
order and the internal filenames stay zero-padded.
Runs in one
API process share the limits described below; several API processes each have their
own. The
preview route (`GET /pdf-studio/preview/…`) renders HTML locally and never calls the engine,
so it consumes no engine capacity.

**`timeout_seconds` bounds one request, not the run.** Every conversion, and the merge as a
request of its own, gets the full `timeout_seconds` (30 seconds when empty). Raising
`batch_size` therefore lengthens a run without shrinking any single conversion's allowance.
When a request does not answer in time the run fails with `PDF_STUDIO_ENGINE_TIMEOUT` (`504`
on the endpoint), whose message names the setting to raise; the PDFs already converted are
discarded and nothing is returned. Raise `timeout_seconds` when a single conversion is
legitimately slow — a large template, many fonts, a small engine container. It is not a fix
for concurrent load, which appears as every request in flight timing out at once.

**One API process runs at most six document conversions at once** (a single run keeps at most
four in flight), and up to 32 more wait.

**Merges have their own limit:** two run at once per API process and eight more wait (log when
full: `merge queue full`). A waiting merge holds its run's converted PDFs in memory, up to 128 MiB
per run.

Work that finds its queue full fails with `PDF_STUDIO_ENGINE_BUSY` (`503`). The wait does not
count against `timeout_seconds`, and closing the preview or leaving the page gives the place up.

**Engine-side limits are outside this bundle.** How many conversions the engine accepts at a
time, and its own request ceiling, belong to Gotenberg's configuration, not to
`pdf_settings`: this bundle sets no engine limit and cannot raise one. Keep the engine's own
`--api-timeout` above `timeout_seconds` (the compose file starts it with `60s`) so a slow
conversion reports a timeout instead of a transport reset, and give the engine container
enough CPU and memory for the runs you allow to be in flight.

Size `batch_size` against that headroom. Raising it does not raise the four-conversion bound:
a larger batch only adds serial waves, so the run gets longer and every conversion still has
its own `timeout_seconds` budget, which raises the chance that a request is waiting at the
engine and loses the whole run when one times out. Keep the cap at what the engine keeps up
with, raise `timeout_seconds` for a slow conversion, and split work with several smaller
executions instead of one large one.

**Output is one file per response.** A selection of several records never produces one file
per record: `zip` (the default) returns one ZIP holding one PDF per record (`0001.pdf`,
`0002.pdf`, …), and `merged` returns one combined PDF. A one-record request returns that PDF
directly rather than a ZIP of one. The response is the deliverable: nothing is written to
Directus Files or Folders and nothing is linked to a record.

## Names of generated files

Two names exist per request, and they are different on purpose.

**Operator-facing filename** (`{prefix}{suffix}.{pdf|zip}`):

- Single-record PDF: the readable part is the record's `title`, then `description`, then the
  record id, first non-empty wins.
- Multi-record merged PDF: the readable part is `{count}-documents`, so the name is
  `{prefix}{count}-documents.pdf`.
- ZIP of separate PDFs: the readable part is `{count}-documents`, so the name is
  `{prefix}{count}-documents.zip`.
- Unsafe characters become `-`, runs collapse, the segment is trimmed and cut at 80 characters.
  An empty result falls back to `document`.

**Internal entry name** inside the ZIP and behind the merge order: `0001.pdf`, `0002.pdf`, …
zero padded to four digits (more if the batch is larger). The engine orders a merge by
filename, so selection order survives.

## Bundled themes

`pdf_themes` holds reusable CSS. A template must point at a readable theme through its `theme`
field; a missing or unreadable theme stops generation.

- The CSS is editable and read on each generation. The bundled presets do not draw header or
  footer separators. Upgrading does not replace saved CSS, so on an existing installation,
  remove the separator rules from any stored theme where you no longer want them.
- All nine bundled presets include complete visual styles in their editable **CSS** field. Select
  one on a template and save. Headings, lists, tables, quotes and code are styled without
  adding classes or template CSS. Use `.pdf-note`, `.pdf-status` and `.pdf-total` for optional
  emphasis. Change the theme to affect every linked template; use template CSS for exceptions.
  Existing installations keep their saved CSS: to try a new design without losing local edits,
  create a separate theme and copy its complete stylesheet from `src/shared/schema/definition.ts`.
- For a multi-page invoice, put the last item and the total in a separate final `tbody` and
  set `break-inside: avoid` on that group. A paragraph after the table can end up on its own page.
- Nine presets are seeded: Professional, Modern,
  Corporate, Welcoming, Playful, Editorial, Executive, Technical and Software. They are only
  inserted into an **empty** collection, so an edited preset survives every restart, and a
  deleted preset stays deleted while the collection still has any row. (Emptying the whole
  collection brings the nine presets back on the next start.)
- A preset sets `--pdf-*` custom properties on `:root` and styles common HTML elements. It may not use `!important`, may not define `@page`, and
  may not select by id or by classes outside the shell wrappers and the three optional classes
  above. Seeded presets are checked against that rule when the bundle loads, and
  `DESIGN.md` lists the allowed selectors. A theme you write yourself is not validated, beyond
  the `@page` guard below, so it keeps working however you wrote it.
- Copying a theme creates a new row. Templates keep pointing at the original: a copy does not
  reassign anything.

Deleting a theme that a template still references is blocked in the data path, not only in the
Studio. The `pdf_templates.theme` foreign key is `ON DELETE RESTRICT`, so the delete fails
whatever route it takes, and the hook's `pdf_themes.items.delete` filter refuses the whole
selection with `PDF_STUDIO_THEME_IN_USE` (409) instead of letting a raw foreign-key error
surface. Select another theme for those templates, then delete it; a theme no template
references deletes normally. The guard and its limits are in
[theme references and deletion](permissions.md#theme-references-and-deletion), and the code's
status and fix are in the [error-code table](troubleshooting.md#error-codes).

## What the document is made of

PDF Studio writes the shell; the template supplies the body:

- `index.html` — the composed document (`<html>` carries `lang` when the template sets a
  [language](#accessible-pdf-per-template)): head with `<meta charset="utf-8">`, the stylesheet
  links, and the rendered template inside `<body>`. A configured template logo is embedded here
  as a validated `data:` image, not as a separate multipart part.
- `global.css` — PDF Studio's print defaults: A4 portrait with 12 mm margins on every side.
- `theme.css` — the theme's `css`, when the template has a readable theme.
- `template.css` — the template's `css` field, when it is not empty.
- `fonts.css` — one `:root` block naming every sent family plus one `@font-face` per font
  file, when the CSS or markup names at least one delivered family (see [Fonts](#fonts)).

The assets are sent as multipart form data under `files`, in the order `global.css`,
`theme.css`, `template.css`, then `fonts.css` and its font binaries, to
`POST {gotenberg_url}/forms/chromium/convert/html` with `preferCssPageSize=true`. This lets Chromium honor page settings from the template stylesheet.
A theme cannot define `@page`; generation fails with an actionable `PDF_STUDIO_TEMPLATE_INVALID`
diagnostic so page rules belong to template CSS. A template that omits `@page` inherits the
A4 portrait and 12 mm defaults. A merge sends the converted PDFs to
`POST {gotenberg_url}/forms/pdf/pipe` with a `merge` stage followed by the tail stages; inputs retain their
zero-padded filenames so page order follows selection order.

Two safety rules apply to the template body before it is sent:

- `<script>` elements and inline `on*` handlers are removed.
- Anything that would make the engine fetch something is refused: a remote URL in an attribute
  or in a stylesheet (`src`, `href`, `srcset`, `url()`, `@import`) fails the whole generation.
  A `data:` image is allowed after its media type and base64 payload are validated; PNG, JPEG,
  GIF, WEBP and AVIF only. The template logo uses the same validator and data URI rule, limited
  to PNG or JPEG of at most 512 KiB.

## Fonts

Fonts are configuration without a collection: the operator drops files into a directory and the
next generation carries them.

- **Where.** `PDF_STUDIO_FONTS_DIR`, or `fonts/` below the API process' working directory when it
  is unset. It is resolved on every request, not at startup, so a host that mounts fonts somewhere
  else only needs the variable.
- **What is read.** The first level of subdirectories under that path, one family per directory,
  and only `.ttf`, `.otf`, `.woff` and `.woff2` files. Names may use letters, digits, dot,
  underscore and hyphen; anything else (this includes the README, dotfiles and nested
  directories) is skipped. The tree is listed once per generation request; a file's bytes are read
  again only when its modification time or size changes.
- **A missing directory is not an error.** The document is generated with no font part and the
  request succeeds.
- **What is sent.** Only the families that the CSS or the rendered markup names, by family name,
  `--font-<directory>` or file name: a `fonts.css` part, after the stylesheets, with one
  `@font-face` per file and one `--font-<directory>` variable per family, plus each file as a
  binary multipart part. Inside
  the document a font is addressed by its **bare file name**, the name the engine writes the part
  under, so `fonts.css` says `src: url("inter-variable.ttf")` and a theme or template stylesheet
  uses the same `url()`. Nothing is fetched from a network: a remote `url()` in a stylesheet is
  still `PDF_STUDIO_REMOTE_RESOURCE`.
- **File names must be unique across families.** Two files named `regular.ttf` in two family
  directories would mean one silently replacing the other, so the generation stops with
  `PDF_STUDIO_FONT_CONFLICT` and names both paths. Nothing is converted.

The layout, the weight/style inference and the `--font-*` contract are in
[fonts/README.md](../fonts/README.md).
