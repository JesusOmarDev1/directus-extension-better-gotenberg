# Configuration

Three collections carry the configuration. The initialization hook creates them; they are
edited in the Studio like any other collection.

## `pdf_settings` (singleton)

One row. Generation reads it as system, so no role needs a permission on it. It is read on
every run: a changed value applies to the next generation, with no restart.

| Field | Type | Behavior |
| --- | --- | --- |
| `gotenberg_url` | string, required | Base URL of the Gotenberg service, for example `http://gotenberg:3000`. Must be an absolute `http`/`https` URL; trailing slashes are removed. It is used to call `/forms/chromium/convert/html` and `/forms/pdf/pipe` with `stages=[{"op":"merge"}]`. Empty or malformed: `PDF_STUDIO_SETTINGS_INVALID` naming the field, nothing is generated. |
| `filename_prefix` | string | Prepended verbatim to the generated filename. `acme-` produces `acme-OS-104.pdf` for one record and `acme-3-documents.pdf` for a three-record merged PDF. |
| `batch_size` | integer | Maximum records per request. Whole number from 1 to 100; it can only lower the hard ceiling of 100 (`MAX_BATCH_RECORDS`). Empty means the hard ceiling of 100 applies. Above the effective limit: `PDF_STUDIO_BATCH_TOO_LARGE` (413 on the endpoint) and nothing is read or converted. Below 1 or above 100: `PDF_STUDIO_SETTINGS_INVALID`. |
| `timeout_seconds` | integer | How long one conversion (or the merge) may take. Empty falls back to 30 seconds; zero or negative is `PDF_STUDIO_SETTINGS_INVALID`. A timeout raises `PDF_STUDIO_ENGINE_TIMEOUT`, which names the setting to raise. |
| `color_mode` | string | `color` (default when empty) keeps the document colors; `gray` converts every color of the generated PDF to grayscale through the engine's convert-colors stage (S33/S34). Anything else is `PDF_STUDIO_SETTINGS_INVALID`. |
| `optimize` | boolean | When true (the default when empty), a lossless `optimize` stage runs after each conversion and after the merge: packed object streams, deduplicated identical streams, recompressed images, compressed streams and font subsetting. It never lowers image quality; recompressing large images takes time. |
| `optimize_passes` | json | The optimizer's five pass switches: `object_streams`, `dedup`, `recompress_images`, `compress_streams`, `subset_fonts`. An absent or null pass means true. Only applies when `optimize` is true. |

**Where to edit these.** The collection sidebar's **Advanced** section edits `color_mode`, `optimize` and `optimize_passes` directly from the collection view, in the Studio, with the current row values as starting point. Values an administrator or editor without permission on `pdf_settings` writes are refused by the API (403) and the panel shows the endpoint's message; the download actions keep working. The remaining fields (`gotenberg_url`, `filename_prefix`, `batch_size`, `timeout_seconds`) are edited in the Data Model as before.

A missing `pdf_settings` row is `PDF_STUDIO_INVALID_CONFIGURATION`: generation refuses before
reading any record.

The row is validated on every run, before any template or record is read, and nothing is coerced.
`gotenberg_url` must be a required absolute `http`/`https` URL with a host; `filename_prefix` is at
most 64 characters; `batch_size` is a whole number from 1 to 100 when set; `timeout_seconds` is a
positive whole number when set; `color_mode` is `color` or `gray` when set; `optimize` is a boolean;
every `optimize_passes` key is a boolean. A value that fails is refused with
`PDF_STUDIO_SETTINGS_INVALID`, whose message names the exact field (for example
`pdf_settings.batch_size is invalid: it must be a positive whole number no greater than 100`) and
never the validator's own error. Correcting the row applies to the next run; nothing needs a
restart.

What one run asks of the Gotenberg service, and how to size it, is in
[engine capacity](#engine-capacity).

## Engine capacity

`batch_size` and `timeout_seconds` decide what a run asks of the engine. Neither adds capacity
to it, and both are read on every run.

**Both are checked before anything is read.** The row is parsed, `gotenberg_url` is resolved
and `batch_size` is applied before any template or record is read. A URL the row cannot use
is refused with `PDF_STUDIO_SETTINGS_INVALID` naming `pdf_settings.gotenberg_url`, and the
same value is resolved again as an absolute `http`/`https` URL before it is used
(`PDF_STUDIO_INVALID_CONFIGURATION` if that fails; a missing `pdf_settings` row is the same
code). A selection over the effective limit is refused with `PDF_STUDIO_BATCH_TOO_LARGE` (`413` on
the endpoint). A run refused there reads no template or record, converts nothing and returns
nothing.

**`batch_size` caps records, and a record is one conversion.** `MAX_BATCH_RECORDS = 100` is a hard
ceiling for every generation request; `batch_size` can only lower it, and an empty value means the
ceiling of 100 applies. Because one record becomes one Chromium conversion, the effective limit is
also the largest number of conversion requests a single run can make.

**One run is bounded; runs are not.** The records of one run are converted with at most
four `POST /forms/chromium/convert/html` requests in flight at once, plus one
`POST /forms/pdf/pipe` after the last conversion when several records are selected in
`merged` mode. When `color_mode` is `gray` or `optimize` is true the conversion requests
also carry a `stages` field (`convert-colors`, `optimize`, or both in that order), and the
merge request runs `merge` followed by the same tail stages. `optimize` never lowers image
quality; converting to gray is not guaranteed to shrink the file. Results keep selection
order and the internal filenames stay zero-padded.
The bundle holds
no queue and no semaphore, so a second `GET /pdf-studio/document/…` request sends its own
requests alongside the first: what the
engine receives is the sum of the bounded runs in flight. The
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

`pdf_themes` holds reusable CSS. A template points at exactly one theme through its `theme`
field; templates without a theme render with their own `css` only.

- The CSS is editable. A saved change applies to the next generation, because the theme is read
  per run.
- Nine presets are seeded, one per font family this bundle delivers: Professional, Modern,
  Corporate, Welcoming, Playful, Editorial, Executive, Technical and Software. They are only
  inserted into an **empty** collection, so an edited preset survives every restart, and a
  deleted preset stays deleted while the collection still has any row. (Emptying the whole
  collection brings the nine presets back on the next start.)
- A preset sets `--pdf-*` custom properties on `:root` plus a closed set of element rules —
  headings, table cells, code blocks. It may not use `!important`, may not define `@page`, and
  may not select by id or by a class other than the bundle's own `pdf-studio-header` and
  `pdf-studio-footer`. Seeded presets are checked against that rule when the bundle loads, and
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

- `index.html` — the composed document: head with `<meta charset="utf-8">`, the stylesheet
  links, and the rendered template inside `<body>`.
- `global.css` — PDF Studio's print defaults: A4 portrait with 12 mm margins on every side.
- `theme.css` — the theme's `css`, when the template has a readable theme.
- `template.css` — the template's `css` field, when it is not empty.
- `fonts.css` — one `:root` block naming every delivered family plus one `@font-face` per font
  file, when the operator's font directory holds at least one font (see [Fonts](#fonts)).

The assets are sent as multipart form data under `files`, in the order `global.css`,
`theme.css`, `template.css`, then `fonts.css` and its font binaries, to
`POST {gotenberg_url}/forms/chromium/convert/html` with `preferCssPageSize=true`. This lets Chromium honor page settings from the template stylesheet.
A theme cannot define `@page`; generation fails with an actionable `PDF_STUDIO_TEMPLATE_INVALID`
diagnostic so page rules belong to template CSS. A template that omits `@page` inherits the
A4 portrait and 12 mm defaults. A merge sends the converted PDFs to
`POST {gotenberg_url}/forms/pdf/pipe` with `stages=[{"op":"merge"}]`; inputs retain their
zero-padded filenames so page order follows selection order.

Two safety rules apply to the template body before it is sent:

- `<script>` elements and inline `on*` handlers are removed.
- Anything that would make the engine fetch something is refused: a remote URL in an attribute
  or in a stylesheet (`src`, `href`, `srcset`, `url()`, `@import`) fails the whole generation.
  A `data:` image is allowed after its media type and base64 payload are validated; PNG, JPEG,
  GIF, WEBP and AVIF only.

## Fonts

Fonts are configuration without a collection: the operator drops files into a directory and the
next generation carries them.

- **Where.** `PDF_STUDIO_FONTS_DIR`, or `fonts/` below the API process' working directory when it
  is unset. It is resolved on every request, not at startup, so a host that mounts fonts somewhere
  else only needs the variable.
- **What is read.** The first level of subdirectories under that path, one family per directory,
  and only `.ttf`, `.otf`, `.woff` and `.woff2` files. Names may use letters, digits, dot,
  underscore and hyphen; anything else (this includes the README, dotfiles and nested
  directories) is skipped. The tree is scanned once per generation request.
- **A missing directory is not an error.** The document is generated with no font part and the
  request succeeds.
- **What is sent.** A `fonts.css` part, after the stylesheets, with one `@font-face` per file and
  one `--font-<directory>` variable per family, plus each file as a binary multipart part. Inside
  the document a font is addressed by its **bare file name**, the name the engine writes the part
  under, so `fonts.css` says `src: url("inter-variable.ttf")` and a theme or template stylesheet
  uses the same `url()`. Nothing is fetched from a network: a remote `url()` in a stylesheet is
  still `PDF_STUDIO_REMOTE_RESOURCE`.
- **File names must be unique across families.** Two files named `regular.ttf` in two family
  directories would mean one silently replacing the other, so the generation stops with
  `PDF_STUDIO_FONT_CONFLICT` and names both paths. Nothing is converted.

The layout, the weight/style inference and the `--font-*` contract are in
[fonts/README.md](../fonts/README.md).
