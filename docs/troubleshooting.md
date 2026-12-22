# Troubleshooting

## Where the evidence is

- **API log** — every initialization pass and every endpoint failure logs a line starting with
  `[pdf-studio]`.
- **Endpoint response** — neutral JSON with the same code:

  ```json
  { "errors": [ { "message": "…", "extensions": { "code": "PDF_STUDIO_ENGINE_FAILED" } } ] }
  ```

- **Studio entries** — the item interface and the collection sidebar show that same localized
  message (`errors[0].message`) for a failed request, including a failed download.

Messages are written to be shown: they name the record, field or setting to fix and never print
a field value, a record body or any part of the Gotenberg payload.

## Message language

Diagnostics are answered in the language the request asks for, from a dictionary that ships with
the bundle; there is no translation file to install.

- The endpoint reads the `Directus-Locale` request header (`Directus-Locale: es-MX`). Directus
  itself does not send that header, so write it from your client; without it the answer is
  English.
- The item interface and the collection sidebar send `Directus-Locale` from the resolved Studio
  language and display the endpoint's localized `errors[0].message`. A network failure or a
  non-JSON body falls back to the localized generic message.
- Supported locales are `es-MX` and `en-US`. Anything else — an absent header, `fr-FR`, an
  unsupported variant — falls back to `en-US` instead of failing.
- Only the wording changes. Codes, statuses, trace ids, and values reported in a message are the
  same in both languages, so a runbook keyed on a code keeps working.
- Technical parts stay English on purpose: the `[pdf-studio]` log lines, the schema conflict
  detail an administrator sees, engine supplied text (status and trace id), renderer causes, and
  setting field paths. They are read by whoever fixes the instance, not by the person who asked
  for a PDF.

## Error codes

| Code | Status (endpoint) | Meaning | What to do |
| --- | --- | --- | --- |
| `PDF_STUDIO_NOT_READY` | 503 | The readiness gate is closed: initialization never completed in this process, or it reported a conflict. | Read the `[pdf-studio]` line in the API log. Fix what it names, then restart Directus. See [installation](installation.md#recovering-from-a-schema-conflict). |
| `PDF_STUDIO_INVALID_CONFIGURATION` | 500 | A configuration value is missing or unusable: the collection has no template assigned in its configuration, the assigned template is missing or unreadable for this request, the assigned template logo is missing, unreadable, over 512 KiB, not PNG/JPEG or has a signature that does not match its declared type, or no `pdf_settings` row exists. A malformed `gotenberg_url` is `PDF_STUDIO_SETTINGS_INVALID` instead. | The message names the collection, template or field. Correct it in the Studio: assign a template in the collection configuration (**Settings → Data Model → [collection] → Collection Configuration → PDF Template**), grant read access to the assigned template or logo file, or select a readable PNG/JPEG logo within 512 KiB in `pdf_templates.logo`. |
| `PDF_STUDIO_SETTINGS_INVALID` | 500 | A `pdf_settings` value failed validation: a `gotenberg_url` that is not an absolute `http`/`https` URL with a host, a `filename_prefix` over 64 characters, a `batch_size` that is not a whole number from 1 to 100, a `timeout_seconds` that is not a positive whole number, a `color_mode` that is not `color` or `gray`, a non-boolean `optimize`, or an `optimize_passes` entry that is not a boolean. | The message names the field. Correct it in the Studio and run again; nothing was read or converted. See [configuration](configuration.md). |
| `PDF_STUDIO_PAYLOAD_INVALID` | 500 | The payload the bundle would send to Gotenberg failed its own check: a part name with characters the engine cannot address, a missing `index.html`, or unusable merge stages. | This is a bundle or template-supplied name problem; nothing was sent. Report it with the API log line if it persists. |
| `PDF_STUDIO_TEMPLATE_INVALID` | 500 | The template body is empty or invalid, or the theme defines an `@page` rule. | Correct the template syntax or move `@page` to the template CSS. See [template syntax](template-syntax.md#what-is-rejected-and-when) and [print settings](configuration.md). |
| `PDF_STUDIO_THEME_UNAVAILABLE` | 403 | The template has no theme selected, or its theme is missing or unreadable. | Select a readable theme or grant access to the existing one. Saving an incomplete template is allowed; preview and generation require a theme. |
| `PDF_STUDIO_THEME_IN_USE` | 409 | A `pdf_themes` delete selected a theme that at least one `pdf_templates` row references. | Select another theme for those templates, then delete it. The whole selection was refused and nothing was deleted; unreferenced themes delete normally. See [theme references](permissions.md#theme-references-and-deletion). |
| `PDF_STUDIO_RECORD_UNREADABLE` | 403 | One or more selected ids came back empty for this requester, which means "not readable" (or does not exist). | Grant read on those records, or check the ids. Nothing was generated or returned. |
| `PDF_STUDIO_FIELD_UNAVAILABLE` | 500 | The template reads a field the record does not carry for this requester: missing on the collection, or hidden by permissions. | Add the field, fix the template, or grant the field. A hidden field is never rendered as empty. |
| `PDF_STUDIO_REMOTE_RESOURCE` | 500 | The template makes the engine load something from the network (`src`, `href`, `srcset`, `url()`, `@import` with a remote URL). | Remove the remote reference. Send the asset with the request or embed a permitted `data:` image. |
| `PDF_STUDIO_ASSET_MISSING` | 500 | The template references a file by name that this generation does not send. | Only the assets sent with the request exist inside the document. Reference one of those, or embed a `data:` image. |
| `PDF_STUDIO_ASSET_INVALID` | 500 | An embedded `data:` image is unusable: not base64, empty or malformed payload, or a refused media type. | Use PNG, JPEG, GIF, WEBP or AVIF bytes, base64 encoded. |
| `PDF_STUDIO_FONT_CONFLICT` | 500 | Two files under the font directory share one file name, so the document cannot address both: a font is addressed by its file name alone. | Rename one of the two files the message names. Nothing was converted. |
| `PDF_STUDIO_ENGINE_FAILED` | 502 | Gotenberg rejected the request, answered with something that is not a PDF, or the request failed before an answer arrived. | Check that Gotenberg is reachable at `pdf_settings.gotenberg_url` and that its log line for the trace id exists. The message carries the engine status and a short engine text. |
| `PDF_STUDIO_ENGINE_TIMEOUT` | 504 | No answer within `pdf_settings.timeout_seconds` (30 seconds when empty). | Raise `timeout_seconds` (keep it under the engine's `--api-timeout`, which compose sets to `60s`), or check the Gotenberg service. |
| `PDF_STUDIO_BATCH_TOO_LARGE` | 413 | The selection is larger than the effective limit: `pdf_settings.batch_size` when set, or the hard ceiling of 100 (`MAX_BATCH_RECORDS`). A request over the limit fails before any template or record is read. | Reduce the selection to the effective limit. If `batch_size` is set below 100, raise it (to at most 100) or reduce the selection further. |
| `PDF_STUDIO_NO_RECORDS` | 400 | A generation request carried no record ids. | Select at least one record. An endpoint request with no `id` is refused earlier as `PDF_STUDIO_REQUEST_INVALID`. |
| `PDF_STUDIO_REQUEST_INVALID` | 400 | The request itself is unusable: no collection in the path, no id, an `output` value other than `zip` or `merged`, or a `template` value that does not match the collection's assigned template. | Use `/pdf-studio/preview/:collection/:id` or `/pdf-studio/document/:collection?id=…`, with `output=zip` or `output=merged`; omit `template` or repeat the assigned id. |
| `PDF_STUDIO_UNIDENTIFIED_REQUEST` | 401 | The request carries no identity. | Send an authenticated request: the endpoint never falls back to a system read. |
| `PDF_STUDIO_INTERNAL_ERROR` | 500 | An unexpected failure. The message is deliberately generic, because the real one may quote a connection string or a field value. | Read the API log: the code and the server-side error are logged there. |

## The template logo fails

A template logo (`pdf_templates.logo`) is read with the requesting user's permissions and must be
a PNG or JPEG file of at most 512 KiB whose declared MIME matches the image signature. A
missing, unreadable, oversized, wrong-type or mismatched-signature logo fails every path — HTML
preview, single PDF, merged PDF and ZIP — with the localized `PDF_STUDIO_INVALID_CONFIGURATION`
(500) before any record is read. The logo is validated even if the template has no `{{logo}}`
marker. Check that the file exists in Directus Files, the requester can read it, and
`pdf_templates.logo` points to a PNG or JPEG file under the size limit.

## The Gotenberg trace id

When Gotenberg rejects a request, or answers with something that is not a PDF, the error message
ends with the engine's trace id:

```
Gotenberg rejected record 1: status 422. invalid form data. (trace id: trace-abc123)
```

That id comes from the `Gotenberg-Trace` response header and is the key to the engine's own
access log line for the same request: quote it when you look there or ask for help. It appears
only when the engine returned one; a timeout or a connection failure has no trace id, which is
itself a useful signal that the request never reached the engine.

## The Studio shows a failure

The item interface and the collection sidebar show the endpoint's own localized message
(`errors[0].message`), so the code, trace id and setting name in the message are the same ones
the endpoint answers with. A network failure or a non-JSON body keeps the localized generic
message instead.

If a preview or download answers HTTP 404 after updating the bundle, Studio may still be running
a cached app extension: hard-refresh Studio (`Ctrl+Shift+R`, or `Cmd+Shift+R` on macOS) and try
again. On a mounted build, restart the Directus container first so the served app extensions
bundle is regenerated from the new `dist/`.

## The preview dialog and the HTML preview route

The Studio **Preview** dialog renders the generated PDF through the same engine path as
**Download PDF**, so an engine failure (`PDF_STUDIO_ENGINE_FAILED`,
`PDF_STUDIO_ENGINE_TIMEOUT`, `PDF_STUDIO_SETTINGS_INVALID`) fails the preview exactly like the
download. Check `pdf_settings.gotenberg_url` from inside the Directus container — with compose,
it is the service name (`http://gotenberg:3000`), not `localhost`.

The endpoint route `GET /pdf-studio/preview/:collection/:id` still renders HTML and never calls
Gotenberg or reads `pdf_settings`. If that route works and the Studio dialog fails, the problem
is the engine or its settings, not the template.

If the dialog shows that the PDF preview could not be rendered, the response was not a usable
PDF or the bundled PDF.js worker could not start. Confirm **Download PDF** delivers a valid
file, then hard-refresh Studio so a cached app extension is replaced.

## A rebuild changed nothing

On a Windows host the extension watcher does not see a rebuilt `dist/` unless
`CHOKIDAR_USEPOLLING=true` is set. Without it, restart the Directus container; the rebuilt bundle
is loaded on start.

## What to include in a report

The diagnostic code, the trace id when the message has one, the `[pdf-studio]` API log line with
its timestamp, and the collection and template id involved. That is enough to locate the request
on both sides without sharing a record's content.
