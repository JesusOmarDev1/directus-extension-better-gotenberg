# Usage

Both paths need the same two things first:

1. At least one row in `pdf_templates` with `collection` set to the collection you generate
   from, and a body written with the [template syntax](template-syntax.md).
2. A `pdf_settings` row with `gotenberg_url` pointing at your Gotenberg service.

Exactly one template per collection is the normal case: none is
`PDF_STUDIO_INVALID_CONFIGURATION` and more than one is too, until you select one explicitly
with the `template` option or query parameter.

## The Flow path (administrators and automation)

1. Create a Flow with a **Manual Trigger** and bind it to the collection. Directus then shows a
   button on the collection page with multi-record selection.
2. Add the **PDF Studio: generate** operation.
3. Map the trigger payload into the operation's options:

   | Option | Value |
   | --- | --- |
   | `Collection` | `{{ $trigger.body.collection }}` |
   | `Record IDs` | `{{ $trigger.body.keys }}` |

   The bare `{{ $trigger }}` is the whole trigger object and yields no ids. The two paths above
   were verified on Directus 12.2.0: the flow log records the resolved options.
4. Select the records on the collection page and press the button.

The other options:

| Option | Behavior |
| --- | --- |
| `Collection` | Empty means "take it from the trigger payload". A payload carrying `{ collection, ids }` supplies it. |
| `Record IDs` | Accepts the key array, a JSON document, a comma separated list, a bare key list, or the whole payload object. Blanks and repeats are dropped and selection order is kept. |
| `Template` | A template id. Leave empty to resolve the template from the record's collection. |
| `Batch output` | `Separate PDFs in a ZIP` (default) or `One merged PDF`. A single record always produces one PDF. |
| `Filename suffix` | Replaces the readable part of the filename; the configured prefix stays. Up to 80 characters. |
| `Message language` | `en-US` (default) or `es-MX`: the language of the diagnostics this run reports. Codes and statuses are unchanged; see [message language](troubleshooting.md#message-language). |

The operation returns `{ file_id, filename, count }`. Generated output is uploaded to Directus
Files, inside a `PDF Studio` folder, one `run-<timestamp>` folder per run. The flow log shows the
resolved options and, on failure, the diagnostic code and message.

## The endpoint path (content editors)

The endpoint is mounted at `/pdf-studio`.

| Route | Answer |
| --- | --- |
| `GET /pdf-studio/preview/:collection/:id` | `text/html; charset=utf-8` for one record |
| `GET /pdf-studio/document/:collection/:id` | one `application/pdf` |
| `GET /pdf-studio/document/:collection?id=a&id=b` | one PDF for a single id, otherwise `application/zip` |

Every route accepts `?template=<id>`; without it the template is resolved from the record's
collection.

Failures answer in `en-US` unless the request carries a `Directus-Locale` header with a supported
locale (`es-MX` or `en-US`). Directus does not send it by itself, so add it from your client:

```sh
curl -H "Authorization: Bearer $TOKEN" -H "Directus-Locale: es-MX" \
  "https://directus.example.com/pdf-studio/document/invoices/42"
```

The header only chooses the message language; codes and statuses are the same in both. The full
rule is under [message language](troubleshooting.md#message-language).

The `id` query parameter may be repeated (`?id=42&id=43`) or comma separated (`?id=42,43`), and
both may be mixed. Blanks and repeats are dropped, order is kept. A selection larger than
`pdf_settings.batch_size` is refused; the whole archive is built in memory before the response
is written, so the batch cap is what bounds the response size.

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

Nothing on this path is persisted: there is no Files write, and a failed run sends no bytes.

## Failures

Failures answer JSON in the Directus error shape:

```json
{ "errors": [ { "message": "…", "extensions": { "code": "PDF_STUDIO_BATCH_TOO_LARGE" } } ] }
```

| Status | Codes |
| --- | --- |
| 400 | `PDF_STUDIO_REQUEST_INVALID`, `PDF_STUDIO_NO_RECORDS`, `PDF_STUDIO_OPTIONS_INVALID` |
| 401 | `PDF_STUDIO_UNIDENTIFIED_REQUEST` |
| 403 | `PDF_STUDIO_RECORD_UNREADABLE`, `PDF_STUDIO_THEME_UNAVAILABLE` |
| 413 | `PDF_STUDIO_BATCH_TOO_LARGE` |
| 500 | `PDF_STUDIO_TEMPLATE_INVALID`, `PDF_STUDIO_FIELD_UNAVAILABLE`, `PDF_STUDIO_REMOTE_RESOURCE`, `PDF_STUDIO_ASSET_MISSING`, `PDF_STUDIO_ASSET_INVALID`, `PDF_STUDIO_INVALID_CONFIGURATION`, `PDF_STUDIO_SETTINGS_INVALID`, `PDF_STUDIO_PAYLOAD_INVALID`, `PDF_STUDIO_INTERNAL_ERROR` |
| 502 | `PDF_STUDIO_ENGINE_FAILED` |
| 503 | `PDF_STUDIO_NOT_READY` |
| 504 | `PDF_STUDIO_ENGINE_TIMEOUT` |

`PDF_STUDIO_UPLOAD_FAILED` exists only on the Flow path, where an upload happens. Each code and
its fix is in [troubleshooting](troubleshooting.md).

## Output and retention

The Flow path leaves output in Directus Files, under `PDF Studio` → `run-<timestamp>` → one file
per run. Nothing is ever deleted automatically: the folder accumulates and cleanup is yours. An
upload that fails after the run folder was created can leave that folder empty; remove it
manually if you care.

The endpoint leaves nothing behind. Save the response yourself.
