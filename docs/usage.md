# Usage

Every generation needs the same three things first:

1. A row in `pdf_templates` with a body written with the [template syntax](template-syntax.md).
2. That template assigned to the collection in its native configuration: **Settings → Data
   Model → [collection] → Collection Configuration → PDF Template** (`Plantilla PDF`).
3. A `pdf_settings` row with `gotenberg_url` pointing at your Gotenberg service.

For the Studio entries there is one more per-collection switch: the collection's PDF Studio
toggle (`directus_collections.pdf_studio_enabled`, off by default) must be on. Without it, and
without a valid template assignment, **Preview**, **Download PDF**, merge and ZIP stay disabled in
Studio with a localized explanation; the endpoint itself is unchanged and never reads the toggle.

There is no implicit choice: an absent or unreadable assignment is
`PDF_STUDIO_INVALID_CONFIGURATION`, even when the collection holds exactly one template.

## Editing templates and themes

The template form is grouped into **General** (name, theme, logo), **Content** (HTML, CSS, header
and footer), **Document options** (watermark, fixed password, password field, time zone) and **Accessibility**.
The theme form is grouped into **General** (name, description) and **Styles** (CSS). Each group
starts with a short note on what it is for.

Templates and themes have the native Directus **Archive** action. An archived row leaves the
content lists, the template's theme selector, the collection's template selector and the MCP
`list_templates` answer. A template or theme already assigned keeps generating until you change
the assignment.

## Template names and assignment

`pdf_templates.name` is a required, non-null, searchable field. It is presentation only: the
collection's **PDF Template** selector lists all readable templates by name; resolution is always by template id, never by name.
On upgrade, existing rows with a null or blank name are filled as `Template {id}` before the
column becomes `NOT NULL`, so initialization never blocks on legacy data.

Follow [collection configuration](configuration.md#enable-pdf-studio-for-a-collection) to set the
assignment. All Studio actions and endpoint routes use the saved ID; content editors cannot
choose a replacement.

The endpoint accepts `?template=<id>` on every route only as a restatement of the assignment. A
malformed or repeated value is `PDF_STUDIO_REQUEST_INVALID` (400) before any read. A well-formed
value is compared only after the assigned template has been read with the signed-in user's
permissions, so a requester who cannot read the assigned template learns nothing about whether
the value matched; a matching id then behaves like omitting the parameter, and any other value is
refused with `PDF_STUDIO_REQUEST_INVALID` (400) without fetching the requested id. The server reads
the assignment and `pdf_settings` as instance configuration, and the template's `pdf_password_field`, `pdf_password`
and `pdf_watermark` after you have read that template; the template, the theme, the
template logo file and the records are still read with the signed-in user's permissions. An absent
or unreadable assignment, or an assigned template that is missing or unreadable for the requester,
answers one uniform `PDF_STUDIO_INVALID_CONFIGURATION` (500) message that does not distinguish
those states, and never falls back to another template.

## Watermark and password

Both are optional and set per template, in `pdf_templates`.

1. Open the template that is assigned to the collection.
2. For a watermark, write its text in **Watermark** (`pdf_watermark`). Field markers work, for
   example `COPY {{ $number }}`.
3. For one password for every PDF, type it in **PDF password** (`pdf_password`). It is masked,
   stored encrypted and never shown again. For a different password per record, write in
   **Record field holding the password** (`pdf_password_field`) the name of a field of
   the record, for example `tax_id`. Do not type the password itself, and do not use a related
   path such as `customer.tax_id`. When both are set, the record field wins.
4. Save. With a record field, check that every record to be generated has a value in that field and that the users
   who generate can read it; no permission on the two template fields is needed.
5. Download one record, or a ZIP of several. With a record field each PDF opens with its own
   record's value and a merged download of several records is refused; with a fixed password
   the merged file opens with it.

The Studio **Preview** shows the PDF unencrypted; **Download PDF** delivers it encrypted. Full
rules and limits are in
[configuration](configuration.md#pdf-title-watermark-and-password-per-template).

## Choosing a template

The **PDF Template** field is Directus's own item dropdown: it opens a drawer with every readable
template, and the choice is persisted by the collection's Save button. To see how a template
renders, use **Preview** on a record.

## Template logo

A template can carry one optional logo selected in Directus Files on `pdf_templates.logo`. Write
`{{logo}}` in the body, header or footer text where the logo should appear; see
[template syntax](template-syntax.md#template-logo) and
[configuration](configuration.md#template-logo). A template without a logo renders the marker
empty and keeps its layout unchanged when the marker is absent.

The configured file is read once per request under the requesting user's permissions, validated
as PNG or JPEG up to 512 KiB with a matching declared MIME and signature, and embedded as a
validated `data:` image in the HTML preview, single PDF, merged PDF and ZIP. A missing,
unreadable or invalid logo fails with `PDF_STUDIO_INVALID_CONFIGURATION` (500) before any record
is read; nothing is written to Directus Files or Folders.

## The Studio entries

The item actions interface and the collection sidebar call the endpoint with the signed-in user's
permissions. They send `Directus-Locale` from the resolved Studio language (`es-MX` or
`en-US`), and when a request fails they show the endpoint's own localized message
(`errors[0].message`), including the JSON body of a failed download. Network or non-JSON failures
keep the localized generic message, and a 404 carries the cached-extension refresh advisory
described in [Item actions](item-actions.md#after-an-update). Nothing is written to Directus
Files or Directus Folders. The **PDF Template** field in a collection's configuration writes only that collection's saved
assignment (see [template names and assignment](#template-names-and-assignment)).

The item actions and sidebar offer downloads only for a collection an administrator turned on
(`directus_collections.pdf_studio_enabled`) and that has a valid template assignment; otherwise
the buttons are disabled with a localized explanation. The toggle is a Studio-only switch: the
endpoint never reads it, so the routes, statuses and error codes below are the same whatever it
says. A collection that already had a template assigned keeps it, and stays off until it is
turned on explicitly, one collection at a time.

### Item actions

The optional **PDF Studio actions** alias presentation field adds **Preview** and **Download
PDF** to a record page. Preview opens the dialog at once and renders the generated PDF inside
it with a local PDF.js engine: every page in one continuous scroll with selectable text, a
thumbnail rail, a floating dock with page navigation, zoom and a Page|Width fit switch, 90-degree
rotation, text search across all pages (`Ctrl+F` / `Cmd+F`), and download and open in new tab (only for a PDF) over the same blob. Search reads up to two
million characters from the first pages and says when the document has more. Closing the preview,
leaving the record or changing the table selection cancels the request and the server's work. The server
`GET /pdf-studio/preview/:collection/:id` route still renders HTML for API clients. There is no
template picker: both actions request the record without a template query, and the endpoint's
localized message is shown if the saved ID points to a missing or unreadable template.
Setup and removal are in [Item actions](item-actions.md).

### Collection sidebar

The **PDF** section of the native collection sidebar acts on the table selection:

- It shows no template selector and sends no template query: both actions use the template
  assigned to the collection in its configuration, and the endpoint's localized message is shown in
  the section if the saved ID points to a missing or unreadable template.
- It disables merge and ZIP with a localized explanation while the collection is turned off or has
  no valid template assignment; the **PDF settings** below keep working either way.
- It shows how many records are selected and what each action produces: one merged PDF, or a
  ZIP with one PDF per selected record.
- It disables downloads with an explanation when the selection exceeds `pdf_settings.batch_size`,
  capped at 100 records (`MAX_BATCH_RECORDS`). A user who cannot read `pdf_settings` gets the
  limit of 100, and the endpoint still enforces the configured one. A batch-limit refusal offers
  no **Retry**.

## The endpoint

The endpoint is mounted at `/pdf-studio`.

| Route | Answer |
| --- | --- |
| `GET /pdf-studio/preview/:collection/:id` | `text/html; charset=utf-8` for one record |
| `GET /pdf-studio/document/:collection/:id` | one `application/pdf` |
| `GET /pdf-studio/document/:collection?id=a&id=b` | one PDF for a single id, otherwise `application/zip` |
| `GET /pdf-studio/document/:collection?id=a&id=b&output=merged` | one merged `application/pdf` for the selection |

Every route renders with the template assigned to the record's collection in its configuration.
`?template=<id>` is accepted only when it matches that assignment after the assigned template is
authorized; a malformed or repeated value is refused before any read, and a valid non-matching
value is `PDF_STUDIO_REQUEST_INVALID` (400) without fetching the requested id. The document routes also accept `?output=zip` (the default) or `?output=merged`.
A single record always returns one PDF; `merged` combines a multi-record selection into one PDF.
The one-record document route also accepts `output=preview`, which the Studio dialog uses: the
same PDF without the password of a [protected template](configuration.md#pdf-title-watermark-and-password-per-template).
With a record password field, the requester still needs to read that field. Every document response of a protected
template (preview copy, single PDF or ZIP) carries `X-PDF-Studio-Protected: true`. A merged
selection of several records of a protected template is refused.
The endpoint trims whitespace and ignores letter case in output strings. Blank values and
non-string values are treated as omitted; unsupported non-blank strings return
`PDF_STUDIO_REQUEST_INVALID`. A configured template logo is validated once per
request and rendered into the preview, single PDF, ZIP entries and merged PDF; an invalid logo is
`PDF_STUDIO_INVALID_CONFIGURATION` (500).

### Document language

Every preview and document route accepts `?lang=<code>`: one code of letters and digits, optionally joined by `-` or
`_`, at most 35 characters (`es`, `es-MX`, `spanish`). A repeated, empty or malformed value is
`PDF_STUDIO_REQUEST_INVALID` (400) before any read. It applies to the whole request, including
every record of a ZIP or merged PDF.

- It picks the row of [translated fields](template-syntax.md#translations).
- When it is also a language tag, it replaces the template's `pdf_language` for the run:
  `<html lang>`, the PDF's language, format helpers and `sort` order. Otherwise
  (such as `spanish`) those keep the template's setting.
- `$t:` labels use the translation with exactly that code, else the template's `pdf_language`,
  else `en-US`.
- It does not change the language of error messages; that is `Directus-Locale`.

```sh
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/products/42?lang=es-MX"
```

`GET /pdf-studio/languages/:collection` answers `{ "data": [{ "code", "name" }] }` for the Studio
selector: the rows the requester can read of the languages collections behind the translated fields
that the assigned template prints in one language (body, header, footer and watermark). `name` is
that collection's `name` field, or `null`. The list is empty when the template only loops over or
counts translations, or when no language is readable. It takes `template` like the other routes.

PDF Studio's localized errors use `en-US` unless the request carries a supported `Directus-Locale`
header (`es-MX` or `en-US`). This header is part of the PDF Studio contract, not a guarantee about
Directus or proxy errors. Send it from your client:

```sh
curl -H "Authorization: Bearer $TOKEN" -H "Directus-Locale: es-MX" \
  "https://directus.example.com/pdf-studio/document/invoices/42"
```

The header only chooses the message language; codes and statuses are the same in both. The full
rule is under [message language](troubleshooting.md#message-language).

The `id` query parameter may be repeated (`?id=42&id=43`) or comma separated (`?id=42,43`), and
both may be mixed. Blanks, repeated IDs, and object values are ignored; the first occurrence of
each ID keeps its position. An empty selection returns `PDF_STUDIO_REQUEST_INVALID` (400).
Unrecognized query parameters are ignored. A record id in the `/document/:collection/:id` path is
one literal id and is never split on commas; only the `id` query parameter uses comma separation.

The effective batch limit is `pdf_settings.batch_size` when set, otherwise the hard ceiling of
100 records (`MAX_BATCH_RECORDS`); the setting can only lower that ceiling, and installation seeds it
as `10`. A larger selection
returns `PDF_STUDIO_BATCH_TOO_LARGE` (413) before any template or record is read. A large list of
IDs, especially UUIDs, can hit a proxy's URL limit first (for example, 414). Send smaller
selections if this happens; proxy limits depend on the deployment.

PDF Studio caps each Gotenberg PDF response, including the merged PDF, at 64 MiB. A multi-record
run additionally has a fixed 128 MiB cumulative budget for the converted input PDFs held in
memory to build the ZIP or merge. Exceeding that budget returns `PDF_STUDIO_BATCH_TOO_LARGE`
(413) with a localized message asking for a smaller selection or smaller batches, before any bytes
are delivered; a single-record download is bounded by the 64 MiB response ceiling alone. These
limits are separate from Gotenberg's [`API_BODY_LIMIT`](https://gotenberg.dev/docs/configuration),
which applies to incoming multipart uploads including the merge request, and from Directus's
[`MAX_PAYLOAD_SIZE`](https://directus.com/docs/configuration/security-limits), which is a request
limit, not a limit on the PDF or ZIP returned by PDF Studio.

```sh
# Preview: HTML only, no Gotenberg call, no settings read
curl -H "Authorization: Bearer $TOKEN" \
  "https://directus.example.com/pdf-studio/preview/invoices/42" > preview.html

# One record as a PDF, saved under the generated filename
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices/42"

# A batch as a ZIP
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices?id=42&id=43"

# A batch as one merged PDF
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices?id=42&id=43&output=merged"

# Restate the collection's assigned template id (any other value is refused)
curl -H "Authorization: Bearer $TOKEN" -OJ \
  "https://directus.example.com/pdf-studio/document/invoices/42?template=7"
```

Send the user's own token: records are read under that identity. If a request reaches PDF Studio
with no identity, the extension refuses it with 401. For a browser tab, use a Directus session
cookie; from a script, send a bearer token. Directus may reject a request before the extension
sees it, and that error uses the host's response contract.

Downloads are sent as `Content-Disposition: attachment` with both a plain `filename` and an RFC
5987 `filename*`, so accented names survive. `Cache-Control: no-store` is set on preview, document and error answers.

The preview sets a restrictive `Content-Security-Policy` — inline styles, `data:` images, no
scripts, no forms — because it renders in an editor's browser. It embeds composed stylesheets in
order, including PDF Studio's A4 portrait/12 mm print defaults. Generated PDFs use those
defaults unless template CSS defines `@page`; themes cannot define `@page`. A remote stylesheet or
script in a template would not load there, and composition already refuses it.

Nothing on this path is persisted: there is no Files write, and a failed request sends no bytes.

### Warning header

A `/document/…` answer carries `X-PDF-Studio-Warning: optimize-passes-unreadable` when `optimize`
is on and the stored `optimize_passes` could not be read, so all five passes ran. The status and the
body are those of a normal answer, and the stored value is never sent. Cross-origin browser code can
read the header only if Directus lists it in `CORS_EXPOSED_HEADERS`. See
[troubleshooting](troubleshooting.md#the-studio-warns-about-the-optimization-passes).

## MCP server

`POST /pdf-studio/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server that
helps an AI assistant author templates. It only reads: it never creates or changes anything. To
save a template, the assistant uses Directus's own MCP server after you say OK.

It is off by default. An administrator turns on **MCP server** in **PDF Studio Settings**; no
restart is needed.

- **URL:** `<PUBLIC_URL>/pdf-studio/mcp`, Streamable HTTP.
- **Authentication:** the access token of a Directus user, only as `Authorization: Bearer <token>`.
  Session cookies, `?access_token=` and the public role are refused.
- **Permissions:** every answer is what that user may read.

Below the switch, **How to connect your agent** has the configuration of both servers, PDF Studio's
and Directus's own, ready to copy for Claude Code, Cursor, VS Code, Codex, Pi and OpenCode. Set
`DIRECTUS_URL` to your Directus address (sub-path kept, no trailing slash) and `DIRECTUS_TOKEN` to
the token; VS Code asks for the token instead. Codex and Pi do not expand variables in the URL, so
replace `${DIRECTUS_URL}` in their configuration. It never contains a token. For Claude Code, the command line works too:

```sh
claude mcp add --transport http pdf-studio https://cms.example.com/pdf-studio/mcp \
  --header "Authorization: Bearer $DIRECTUS_TOKEN"
```

| Tool | Answers |
| --- | --- |
| `template_guide` | The [template skill](../skills/pdf-studio-templates/SKILL.md) by topic; without a topic, the list of topics. |
| `describe_collection` | The fields you may read, as markers to copy: format helpers by type, choice values and colors, relations one hop deep, translations. `language` sets the choice texts. |
| `list_templates` | The templates and themes you can read: id, name, language, theme, and the collections that use each template when you can read `directus_collections` (app users can). |
| `validate_template` | `OK`, or the problems of an unsaved draft (the first one in the body, and any in the CSS or theme) with their code, message and position. Gotenberg is not called. |
| `preview_template` | One page of the real PDF of an unsaved draft with one real record, as a PNG image, and the page count. |

The recommended order, which the server also gives the assistant: `template_guide`,
`describe_collection`, `validate_template`, `preview_template`, your OK, save through Directus's
MCP server, and an administrator assigns the template to the collection.

**Drafts.** `validate_template` and `preview_template` take `collection`, `body` (up to 200,000
characters), `css` (up to 100,000), `theme` and `language`; `preview_template` also takes `id` and
`page`. Any other argument is refused, so a draft has no password, watermark, header, footer, logo
or time zone (timestamps print in UTC). Without `id` the first record you can read is used, and
without `theme` the first theme you can read; the answer names both. To preview a particular record,
find its id with the Directus MCP server's items tool, or give an id you already have. A draft goes
through the same checks, limits and conversion queue as generation; the optimizer and color settings
are not applied. `validate_template` reports a collection that does not exist, or that you cannot
read, as a problem. As in generation, CSS left open at the end (`p {`) is accepted: CSS closes it
there.

A check runs one record: a field used only in a branch or loop that record does not run is not
checked. Without any readable record, `validate_template` checks syntax, theme and CSS only.

**The preview image.** Gotenberg converts the draft as generation would, and
[PDFium](https://pdfium.googlesource.com/pdfium/) inside the Directus process turns the page asked
for (`page`, default 1, one per call) into a PNG on white, so page breaks, repeated table headers
and `@page` margin boxes are the real ones. A page past the end answers the page count. The image
is at 108 dpi (892 × 1263 for A4), and a larger page is scaled down to at most 1.2 megapixels and
1568 pixels on a side. Each page is drawn in a worker thread, so a complex drawing does not stall
the Directus process; it is given up after 30 seconds or when the client disconnects. PDFium is
loaded only when a preview is asked for.

The server is stateless: no session and no stream, and each answer is plain JSON. It speaks the
protocol revisions 2025-03-26 to 2026-07-28. `GET` and `DELETE` answer 405. The body limit is
Directus's `MAX_PAYLOAD_SIZE`. A request with an `Origin` header is accepted only when it is the
origin of `PUBLIC_URL`, which protects against DNS rebinding.

## Filenames

A single-record PDF keeps the readable record suffix (`{prefix}{title}.pdf`, falling back through
`description` and the record id). A multi-record merged PDF is `{prefix}{count}-documents.pdf`,
and a ZIP of separate PDFs is `{prefix}{count}-documents.zip`; each ZIP entry is `0001.pdf`,
`0002.pdf`, … in selection order. The complete rules are in
[configuration](configuration.md#names-of-generated-files).

## Failures

Failures answer JSON in the Directus error shape:

```json
{ "errors": [ { "message": "…", "extensions": { "code": "PDF_STUDIO_BATCH_TOO_LARGE" } } ] }
```

| Status | Codes |
| --- | --- |
| 400 | `PDF_STUDIO_REQUEST_INVALID` |
| 401 | `PDF_STUDIO_UNIDENTIFIED_REQUEST` (no accountability at all; see below for anonymous requests) |
| 403 | `PDF_STUDIO_RECORD_UNREADABLE`, `PDF_STUDIO_THEME_UNAVAILABLE`, `PDF_STUDIO_MCP_OFF`, `PDF_STUDIO_MCP_REFUSED` |
| 413 | `PDF_STUDIO_BATCH_TOO_LARGE` |
| 422 | `PDF_STUDIO_PASSWORD_EMPTY` |
| 500 | `PDF_STUDIO_TEMPLATE_INVALID`, `PDF_STUDIO_FIELD_UNAVAILABLE`, `PDF_STUDIO_REMOTE_RESOURCE`, `PDF_STUDIO_ASSET_MISSING`, `PDF_STUDIO_ASSET_INVALID`, `PDF_STUDIO_FONT_CONFLICT`, `PDF_STUDIO_INVALID_CONFIGURATION`, `PDF_STUDIO_SETTINGS_INVALID`, `PDF_STUDIO_PAYLOAD_INVALID`, `PDF_STUDIO_INTERNAL_ERROR` |
| 502 | `PDF_STUDIO_ENGINE_FAILED` |
| 503 | `PDF_STUDIO_NOT_READY`, `PDF_STUDIO_ENGINE_BUSY` |
| 504 | `PDF_STUDIO_ENGINE_TIMEOUT` |

A request without a token is not a 401: Directus gives it the public accountability. Unless the
Public policy can read the assigned template, preview and document routes answer
`PDF_STUDIO_INVALID_CONFIGURATION` (500).

The theme-deletion guard's `PDF_STUDIO_THEME_IN_USE` is not an endpoint error. The pipeline's
`PDF_STUDIO_NO_RECORDS` does not reach the endpoint: an empty selection is rejected at the HTTP
boundary. Gotenberg's statuses are also separate: a rejected engine response, including an
engine-side 413, maps to `PDF_STUDIO_ENGINE_FAILED` (502), except an engine 429 or 503, which
maps to `PDF_STUDIO_ENGINE_BUSY` (503); the extension's own engine request timeout maps to
`PDF_STUDIO_ENGINE_TIMEOUT` (504).

`PDF_STUDIO_TEMPLATE_SYNTAX` and `PDF_STUDIO_TEMPLATE_VALUE` are internal renderer codes: no
route returns them today. A syntax error is found when the template is loaded and answers
`PDF_STUDIO_TEMPLATE_INVALID` (500). A value the record cannot supply answers
`PDF_STUDIO_FIELD_UNAVAILABLE` (500) on preview and document routes. The endpoint status map lists both internal
codes as 500.

Each public code and its fix is in [troubleshooting](troubleshooting.md).

## Nothing is stored

Every response is built in memory and returned; nothing is written to Directus Files or Directus
Folders. Save the response yourself.
