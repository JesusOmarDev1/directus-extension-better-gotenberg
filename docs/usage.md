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

There is no implicit choice: a collection with no assignment is
`PDF_STUDIO_INVALID_CONFIGURATION`, even when it holds exactly one template.

## Template names and assignment

`pdf_templates.name` is a required, non-null, searchable field. It is presentation only: the
collection's **PDF Template** selector lists all readable templates by name and falls back to
`Template {id}` for legacy or malformed rows; resolution is always by template id, never by name.
On upgrade, existing rows with a null or blank name are filled as `Template {id}` before the
column becomes `NOT NULL`, so initialization never blocks on legacy data.

Follow [collection configuration](configuration.md#enable-pdf-studio-for-a-collection) to set the
assignment. All Studio actions and endpoint routes use the saved ID; content editors cannot
choose a replacement.

The endpoint accepts `?template=<id>` on every route only as a restatement of the assignment: an
id that matches the assigned template behaves like omitting the parameter, and any other value is
refused with `PDF_STUDIO_REQUEST_INVALID` (400) before any template is read. The server reads the
assignment and `pdf_settings` as instance configuration; the template, the theme, the template
logo file and the records are still read with the signed-in user's permissions. A collection with
no assignment, or an assigned template that is missing or unreadable for the requester, is
`PDF_STUDIO_INVALID_CONFIGURATION` (500) and never falls back to another template.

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
Files or Directus Folders. The third Studio entry, `collection-template`, renders the **PDF
Template** selector in a collection's configuration and writes only that collection's saved
assignment (see [template names and assignment](#template-names-and-assignment)).

The item actions and sidebar offer downloads only for a collection an administrator turned on
(`directus_collections.pdf_studio_enabled`) and that has a valid template assignment; otherwise
the buttons are disabled with a localized explanation. The toggle is a Studio-only switch: the
endpoint never reads it, so the routes, statuses and error codes below are the same whatever it
says. A collection that already had a template assigned keeps it, and stays off until it is
turned on explicitly, one collection at a time.

### Item actions

The optional **PDF Studio actions** alias presentation field adds **Preview** and **Download
PDF** to a record page. Preview renders the generated PDF inside the dialog with a local
PDF.js engine (one canvas and a selectable text layer, with page navigation, zoom, fit page
and width, 90-degree rotation, download and open in new tab over the same blob); the server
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
  no valid template assignment; the **Advanced** settings below keep working either way.
- It shows how many records are selected and what each action produces: one merged PDF, or a
  ZIP with one PDF per selected record.
- It disables downloads with an explanation when the selection exceeds the hard ceiling of 100
  records (`MAX_BATCH_RECORDS`). A lower `pdf_settings.batch_size` is enforced by the endpoint
  and its `PDF_STUDIO_BATCH_TOO_LARGE` message is shown in the section.

## The endpoint

The endpoint is mounted at `/pdf-studio`.

| Route | Answer |
| --- | --- |
| `GET /pdf-studio/preview/:collection/:id` | `text/html; charset=utf-8` for one record |
| `GET /pdf-studio/document/:collection/:id` | one `application/pdf` |
| `GET /pdf-studio/document/:collection?id=a&id=b` | one PDF for a single id, otherwise `application/zip` |
| `GET /pdf-studio/document/:collection?id=a&id=b&output=merged` | one merged `application/pdf` for the selection |

Every route renders with the template assigned to the record's collection in its configuration.
`?template=<id>` is accepted only when it matches that assignment; any other value is
`PDF_STUDIO_REQUEST_INVALID` (400). The document routes also accept `?output=zip` (the default)
or `?output=merged`; `merged` combines a multi-record selection into one PDF. An unsupported
output value is `PDF_STUDIO_REQUEST_INVALID`. A configured template logo is validated once per
request and rendered into the preview, single PDF, ZIP entries and merged PDF; an invalid logo is
`PDF_STUDIO_INVALID_CONFIGURATION` (500).

Failures answer in `en-US` unless the request carries a `Directus-Locale` header with a supported
locale (`es-MX` or `en-US`). Directus does not send it by itself, so add it from your client:

```sh
curl -H "Authorization: Bearer $TOKEN" -H "Directus-Locale: es-MX" \
  "https://directus.example.com/pdf-studio/document/invoices/42"
```

The header only chooses the message language; codes and statuses are the same in both. The full
rule is under [message language](troubleshooting.md#message-language).

The `id` query parameter may be repeated (`?id=42&id=43`) or comma separated (`?id=42,43`), and
both may be mixed. Blanks and repeats are dropped, order is kept. The effective batch limit is
`pdf_settings.batch_size` when set, otherwise the hard ceiling of 100 (`MAX_BATCH_RECORDS`);
`batch_size` must be between 1 and 100 and can only lower that ceiling. A selection larger than
the effective limit is refused before any template or record is read with
`PDF_STUDIO_BATCH_TOO_LARGE` (413). The whole archive is built in memory before the response is
written, so the batch limit is what bounds the response size.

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

Send the user's own token: reads use that identity. A request with no identity is refused with
401, so a plain browser tab only works when the request carries a Directus session cookie; from
a script, send the bearer token.

Downloads are sent as `Content-Disposition: attachment` with both a plain `filename` and an RFC
5987 `filename*`, so accented names survive. `Cache-Control: no-store` is set on every answer.

The preview sets a restrictive `Content-Security-Policy` — inline styles, `data:` images, no
scripts, no forms — because it renders in an editor's browser. It embeds composed stylesheets in
order, including PDF Studio's A4 portrait/12 mm print defaults. Generated PDFs use those
defaults unless template CSS defines `@page`; themes cannot define `@page`. A remote stylesheet or
script in a template would not load there, and composition already refuses it.

Nothing on this path is persisted: there is no Files write, and a failed request sends no bytes.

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
| 400 | `PDF_STUDIO_REQUEST_INVALID`, `PDF_STUDIO_NO_RECORDS` |
| 401 | `PDF_STUDIO_UNIDENTIFIED_REQUEST` |
| 403 | `PDF_STUDIO_RECORD_UNREADABLE`, `PDF_STUDIO_THEME_UNAVAILABLE` |
| 409 | `PDF_STUDIO_THEME_IN_USE` (raised by the theme-deletion guard, not by this endpoint) |
| 413 | `PDF_STUDIO_BATCH_TOO_LARGE` |
| 500 | `PDF_STUDIO_TEMPLATE_INVALID`, `PDF_STUDIO_FIELD_UNAVAILABLE`, `PDF_STUDIO_REMOTE_RESOURCE`, `PDF_STUDIO_ASSET_MISSING`, `PDF_STUDIO_ASSET_INVALID`, `PDF_STUDIO_FONT_CONFLICT`, `PDF_STUDIO_INVALID_CONFIGURATION`, `PDF_STUDIO_SETTINGS_INVALID`, `PDF_STUDIO_PAYLOAD_INVALID`, `PDF_STUDIO_INTERNAL_ERROR` |
| 502 | `PDF_STUDIO_ENGINE_FAILED` |
| 503 | `PDF_STUDIO_NOT_READY` |
| 504 | `PDF_STUDIO_ENGINE_TIMEOUT` |

Each code and its fix is in [troubleshooting](troubleshooting.md).

## Nothing is stored

Every response is built in memory and returned; nothing is written to Directus Files or Directus
Folders. Save the response yourself.
