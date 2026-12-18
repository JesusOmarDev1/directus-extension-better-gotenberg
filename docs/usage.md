# Usage

Every generation needs the same two things first:

1. At least one row in `pdf_templates` with `collection` set to the collection you generate
   from, and a body written with the [template syntax](template-syntax.md).
2. A `pdf_settings` row with `gotenberg_url` pointing at your Gotenberg service.

Exactly one template per collection is the normal case: none is
`PDF_STUDIO_INVALID_CONFIGURATION` and more than one is too, until you select one explicitly
with `?template=`.

## Template names and selection

`pdf_templates.name` is a required, non-null, searchable field. It is presentation only:
selectors in the item interface and the collection sidebar display the name and fall back to
`Template {id}` for legacy or malformed rows; resolution is always by template id, never by name.
On upgrade, existing rows with a null or blank name are filled as `Template {id}` before the
column becomes `NOT NULL`, so initialization never blocks on legacy data.

The endpoint accepts `?template=<id>` on every route. Without it the template is resolved from
the record's collection. An explicit selection wins: a template bound to another collection, or
an id that is not readable, is treated as missing (`PDF_STUDIO_INVALID_CONFIGURATION`) and never
falls back to the collection lookup.

## The Studio entries

Both Studio entries call the endpoint with the signed-in user's permissions. They send
`Directus-Locale` from the resolved Studio language (`es-MX` or `en-US`), and when a request
fails they show the endpoint's own localized message (`errors[0].message`), including the JSON
body of a failed download. Network or non-JSON failures keep the localized generic message, and
a 404 carries the cached-extension refresh advisory described in
[Item actions](item-actions.md#after-an-update). Nothing is written to Directus Files or
Directus Folders.

### Item actions

The optional **PDF Studio actions** alias presentation field adds **Preview** and **Download
PDF** to a record page. It lists the readable templates of the record's collection with `id`,
`name` and collection, displays them by name with the `Template {id}` fallback, and never picks
one silently when several are readable. A selection made while editing is stored as the field
default when the user is permitted to write field configuration. Setup, field options and
removal are in [Item actions](item-actions.md).

### Collection sidebar

The **PDF** section of the native collection sidebar acts on the table selection:

- It fetches the collection's readable templates, shows guidance when there are none, uses the
  only readable template automatically, and asks you to choose when several are readable.
  The chosen template is passed as `?template=<id>`, and downloads stay disabled until a template
  is chosen.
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

Every route accepts `?template=<id>`; without it the template is resolved from the record's
collection. The document routes also accept `?output=zip` (the default) or `?output=merged`;
`merged` combines a multi-record selection into one PDF. An unsupported output value is
`PDF_STUDIO_REQUEST_INVALID`.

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

# Override the template for one request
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
