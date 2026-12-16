# Usage

Both paths need the same two things first:

1. At least one row in `pdf_templates` with `collection` set to the collection you generate
   from, and a body written with the [template syntax](template-syntax.md).
2. A `pdf_settings` row with `gotenberg_url` pointing at your Gotenberg service.

Exactly one template per collection is the normal case: none is
`PDF_STUDIO_INVALID_CONFIGURATION` and more than one is too, until you select one explicitly
with the `template` option or query parameter.

## The Flow path (administrators and automation)

A Manual Trigger can generate a file for the selected records. Use a separate, guarded flow to
link that file back to one selected record; a batch result is one ZIP or merged PDF per run, not
one output per record.

### Generate for a selection

1. Create an active Flow named **PDF Studio — batch** with a **Manual Trigger** bound to
   `invoices`; require a selection. Use a unique operation key `generate_batch` for **PDF Studio:
   generate**.
2. Set **Collection** to `{{ $trigger.body.collection }}` and **Record IDs** to
   `{{ $trigger.body.keys }}`. Leave **Template** empty for collection-based resolution and keep
   **Batch output** at `Separate PDFs in a ZIP` (or explicitly choose `One merged PDF`). Select
   records in the collection page and run the flow.
3. The result is one file per execution: one PDF for one selected record, or one ZIP/merged PDF
   for a multi-record selection. The operation returns `{ file_id, filename, count }`; it does not
   link a batch file to each selected record.

The Manual Trigger supplies `body.collection` and `body.keys`; the bare `{{ $trigger }}` is the
whole trigger object, not the ID list. These paths were observed in the Directus 12.2.0 flow log
and are also the operation's documented option templates. Manual Trigger requires authentication
and read permission on the selected collection (and verifies the selected keys for non-admins).
Do not grant content roles `directus_flows`; see [permissions](permissions.md#why-no-content-role-gets-directus_flows).

### Generate and link one selected record

Use this separate flow only when exactly one invoice is selected. Its first operation is a guard,
so an empty or multi-selection throws before generation or any write. Then generate one PDF and
update only that selected invoice's file relation.

1. Create an active Flow named **PDF Studio — invoice PDF** with a **Manual Trigger** bound to
   `invoices`; require a selection. Add these operations in order, using the exact unique keys:
   `guard_one_invoice`, `generate_invoice_pdf`, `link_invoice_pdf`.
2. **Run Script** (`guard_one_invoice`), with this code:

   ```js
   module.exports = (data) => {
     const keys = data.$trigger?.body?.keys;
     const key = Array.isArray(keys) && keys.length === 1 ? keys[0] : null;
     if (!(typeof key === 'string' && key.length > 0) &&
         !(typeof key === 'number' && Number.isFinite(key))) {
       throw new Error('Select exactly one invoice with a valid key before generating its PDF.');
     }
     return [key];
   };
   ```

   Connect its success path to the generator and its reject path to the end of the flow. The
   generator receives the unchanged Manual Trigger selection; the guard's returned key is used by
   Update Data.
3. **PDF Studio: generate** (`generate_invoice_pdf`): set **Collection** to
   `{{ $trigger.body.collection }}`, **Record IDs** to `{{ $trigger.body.keys }}`, and leave
   **Template** empty. Its output is available under its operation key, not as `file_id` itself.
4. **Update Data** (`link_invoice_pdf`): collection `invoices`, **IDs** `{{ guard_one_invoice }}`
   (the whole one-element array, unchanged), **Payload** `{"pdf_file":"{{ generate_invoice_pdf.file_id }}"}`, and
   **Permissions** `$trigger`. Replace `pdf_file` with the actual Directus File relation field on your
   invoice collection. IDs select which row is updated; Payload contains the field values to write.
   The guard returns an array so Update Data's `toArray(key)` always receives a truthy key list;
   do not change this to a scalar. Leave **Emit Events** off (the default) to avoid event-trigger
   loops. Connect the generator's success path to Update Data; connect the guard's reject path to
   the flow end and do not connect it to generation or a write. Do not connect a failed generation
   to a write.
5. Select one invoice and run the flow. Confirm that only its `pdf_file` relation points to the
   generated file in `directus_files`.

For a concrete test record, use **Create Item** on `invoices` with this example payload (only if
these fields exist and the key is unused):

```json
{"id":"pdf-flow-demo-001","title":"PDF Flow Demo","pdf_file":null}
```

This example assumes a string primary key and a file relation named `pdf_file`; replace the
relation field with the actual field name. Select exactly `pdf-flow-demo-001` in Studio. The guard
accepts exactly one nonempty string key or finite numeric key (including numeric zero), and returns
`[key]`; it rejects missing, empty, multi-key, empty-string, and non-finite/non-string/non-number
keys. The Update Data IDs expression `{{ guard_one_invoice }}` resolves to that one-element array
unchanged, and its payload shape is `{"pdf_file":"<returned file_id>"}`. This prevents a falsy
scalar key from taking Update Data's unfiltered `updateByQuery({})` path. To replay, reset the
relation to `null` and select only that key. For the batch flow, select two existing invoice keys;
no creation or per-record link is needed. A Manual Trigger configured to require selection rejects
empty selections before the flow starts; the Run Script guard independently enforces one valid key
before generation or update.

**Permissions and trigger safety.** The Manual Trigger runs as the triggering user. That user
needs read access to `invoices`; Update Data uses `$trigger` accountability and therefore also
needs update access to the selected invoice and permission to write its file relation. Keep this
as a Manual Trigger flow, not an `items.update` event flow: linking the relation must not retrigger
generation. Update Data's `emitEvents` defaults off in the pinned Directus 12.2.0 source; leave it
off. No access to `pdf_settings` is needed by the user-facing role; the generator reads settings
as system. The flow creator still needs the appropriate administrative permission to configure
and run flows.

**Studio verification (Directus 12.2.0, PostgreSQL 16, Gotenberg 9.x).** The documented single-
record flow was triggered from Studio with `pdf-flow-demo-001`; the observed trigger body was
`{ collection: 'invoices', keys: ['pdf-flow-demo-001'] }`. The public data API showed the new PDF
linked only to that invoice, while `pdf-flow-demo-002` remained unlinked. The downloaded file had
`application/pdf` and a `%PDF-` signature. A multi-key trigger was also rejected without changing
invoice relations or the Files count. Separately, ZIP and merged batch executions each created
exactly one file with the expected MIME type and ZIP/`%PDF-` signature; invoice relations were
unchanged. These observations verify one output per batch execution, not one per selected record.

The other options:

| Option | Behavior |
| --- | --- |
| `Collection` | Empty means "take it from the trigger payload". A payload carrying `{ collection, ids }` supplies it. |
| `Record IDs` | Accepts the key array, a JSON document, a comma separated list, a bare key list, or the whole payload object. Blanks and repeats are dropped and selection order is kept. |
| `Template` | A template id. Leave empty to resolve the template from the record's collection. |
| `Batch output` | `Separate PDFs in a ZIP` (default) or `One merged PDF`. A single record always produces one PDF. |
| `Filename suffix` | Replaces the readable part of the filename; the configured prefix stays. Up to 80 characters. |
| `Message language` | `en-US` (default) or `es-MX`: the language of the diagnostics this run reports. Codes and statuses are unchanged; see [message language](troubleshooting.md#message-language). |
| `Store output` | `Upload to Files` (default) or `None (report only)`. With `None` the run is still recorded in the Flow log, but the document is not uploaded to Directus Files and the result carries no `file_id`. |

The operation returns `{ file_id, filename, count }` by default. Generated output is uploaded to
Directus Files, inside a `PDF Studio` folder, one `run-<timestamp>` folder per run. With `Store
output: None` it returns `{ filename, count }` and stores nothing: useful when a downstream step
only reads the Flow log. The flow log shows the resolved options and, on failure, the diagnostic
code and message.

## The endpoint path (content editors)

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
| 409 | `PDF_STUDIO_THEME_IN_USE` (raised by the theme-deletion guard, not by this endpoint) |
| 413 | `PDF_STUDIO_BATCH_TOO_LARGE` |
| 500 | `PDF_STUDIO_TEMPLATE_INVALID`, `PDF_STUDIO_FIELD_UNAVAILABLE`, `PDF_STUDIO_REMOTE_RESOURCE`, `PDF_STUDIO_ASSET_MISSING`, `PDF_STUDIO_ASSET_INVALID`, `PDF_STUDIO_FONT_CONFLICT`, `PDF_STUDIO_INVALID_CONFIGURATION`, `PDF_STUDIO_SETTINGS_INVALID`, `PDF_STUDIO_PAYLOAD_INVALID`, `PDF_STUDIO_INTERNAL_ERROR` |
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
