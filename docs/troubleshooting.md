# Troubleshooting

## Where the evidence is

- **API log** — every initialization pass and every endpoint failure logs a line starting with
  `[pdf-studio]`.
- **Flow log** — the operation's failure, with the diagnostic code and message, plus the
  resolved options of the run.
- **Endpoint response** — neutral JSON with the same code:

  ```json
  { "errors": [ { "message": "…", "extensions": { "code": "PDF_STUDIO_ENGINE_FAILED" } } ] }
  ```

Messages are written to be shown: they name the record, field or setting to fix and never print
a field value, a record body or any part of the Gotenberg payload.

## Message language

Diagnostics are answered in the language the request asks for, from a dictionary that ships with
the bundle; there is no translation file to install.

- The Flow operation has a **Message language** option (`en-US` by default, `es-MX`). It applies
  to the diagnostics of that run, including the ones the shared pipeline raises.
- The endpoint reads the `Directus-Locale` request header (`Directus-Locale: es-MX`). Directus
  itself does not send that header, so write it from your client; without it the answer is
  English.
- Supported locales are `es-MX` and `en-US`. Anything else — an absent header, `fr-FR`, an
  unsupported variant — falls back to `en-US` instead of failing.
- Only the wording changes. Codes, statuses, trace ids, and values reported in a message are the
  same in both languages, so a runbook or a Flow condition keyed on a code keeps working.
- Technical parts stay English on purpose: the `[pdf-studio]` log lines, the schema conflict
  detail an administrator sees, engine supplied text (status and trace id), renderer causes, and
  option/settings field paths. They are read by whoever fixes the instance, not by the person who
  asked for a PDF.

## Error codes

| Code | Status (endpoint) | Meaning | What to do |
| --- | --- | --- | --- |
| `PDF_STUDIO_NOT_READY` | 503 | The readiness gate is closed: initialization never completed in this process, or it reported a conflict. | Read the `[pdf-studio]` line in the API log. Fix what it names, then restart Directus. See [installation](installation.md#recovering-from-a-schema-conflict). |
| `PDF_STUDIO_INVALID_CONFIGURATION` | 500 | A configuration value is missing or unusable: no template for the collection, more than one, a template bound to another collection, a template id that is not readable, an empty template body, or no `pdf_settings` row. A malformed `gotenberg_url` is `PDF_STUDIO_SETTINGS_INVALID` instead. | The message names the collection, template or field. Correct it in the Studio, or pass the right `Template` option / `?template=` value. |
| `PDF_STUDIO_SETTINGS_INVALID` | 500 | A `pdf_settings` value failed validation: a `gotenberg_url` that is not an absolute `http`/`https` URL with a host, a `filename_prefix` over 64 characters, or a `batch_size`/`timeout_seconds` that is not a positive whole number. | The message names the field. Correct it in the Studio and run again; nothing was read or converted. See [configuration](configuration.md). |
| `PDF_STUDIO_OPTIONS_INVALID` | 400 | An operation option is the wrong shape: `ids` is not a string, string array or trigger payload, an unknown `output`, or a `filename_suffix` over 80 characters. | The message names the option. Correct it in the Flow and run it again. Nothing was read. |
| `PDF_STUDIO_PAYLOAD_INVALID` | 500 | The payload the bundle would send to Gotenberg failed its own check: a part name with characters the engine cannot address, a missing `index.html`, or unusable merge stages. | This is a bundle or template-supplied name problem; nothing was sent. Report it with the API log line if it persists. |
| `PDF_STUDIO_TEMPLATE_INVALID` | 500 | The template body is invalid, or the theme defines an `@page` rule. | Correct the template syntax or move `@page` to the template CSS. See [template syntax](template-syntax.md#what-is-rejected-and-when) and [print settings](configuration.md). |
| `PDF_STUDIO_THEME_UNAVAILABLE` | 403 | The template has no theme selected, or its theme is missing or unreadable. | Select a readable theme or grant access to the existing one. Saving an incomplete template is allowed; preview and generation require a theme. |
| `PDF_STUDIO_THEME_IN_USE` | 409 | A `pdf_themes` delete selected a theme that at least one `pdf_templates` row references. | Select another theme for those templates, then delete it. The whole selection was refused and nothing was deleted; unreferenced themes delete normally. See [theme references](permissions.md#theme-references-and-deletion). |
| `PDF_STUDIO_RECORD_UNREADABLE` | 403 | One or more selected ids came back empty for this requester, which means "not readable" (or does not exist). | Grant read on those records, or check the ids. Nothing was uploaded or returned. |
| `PDF_STUDIO_FIELD_UNAVAILABLE` | 500 | The template reads a field the record does not carry for this requester: missing on the collection, or hidden by permissions. | Add the field, fix the template, or grant the field. A hidden field is never rendered as empty. |
| `PDF_STUDIO_REMOTE_RESOURCE` | 500 | The template makes the engine load something from the network (`src`, `href`, `srcset`, `url()`, `@import` with a remote URL). | Remove the remote reference. Send the asset with the request or embed a permitted `data:` image. |
| `PDF_STUDIO_ASSET_MISSING` | 500 | The template references a file by name that this generation does not send. | Only the assets sent with the request exist inside the document. Reference one of those, or embed a `data:` image. |
| `PDF_STUDIO_ASSET_INVALID` | 500 | An embedded `data:` image is unusable: not base64, empty or malformed payload, or a refused media type. | Use PNG, JPEG, GIF, WEBP or AVIF bytes, base64 encoded. |
| `PDF_STUDIO_FONT_CONFLICT` | 500 | Two files under the font directory share one file name, so the document cannot address both: a font is addressed by its file name alone. | Rename one of the two files the message names. Nothing was converted. |
| `PDF_STUDIO_ENGINE_FAILED` | 502 | Gotenberg rejected the request, answered with something that is not a PDF, or the request failed before an answer arrived. | Check that Gotenberg is reachable at `pdf_settings.gotenberg_url` and that its log line for the trace id exists. The message carries the engine status and a short engine text. |
| `PDF_STUDIO_ENGINE_TIMEOUT` | 504 | No answer within `pdf_settings.timeout_seconds` (30 seconds when empty). | Raise `timeout_seconds` (keep it under the engine's `--api-timeout`, which compose sets to `60s`), or check the Gotenberg service. |
| `PDF_STUDIO_BATCH_TOO_LARGE` | 413 | The selection is larger than `pdf_settings.batch_size`. | Reduce the selection or raise the batch size. |
| `PDF_STUDIO_NO_RECORDS` | 400 | The run carries no record ids: nothing was selected, or the trigger payload was not mapped into `Record IDs`. | Map `{{ $trigger.body.keys }}` into the operation, or select at least one record. |
| `PDF_STUDIO_UPLOAD_FAILED` | — (Flow only) | The document was generated but could not be stored in Directus Files. | Check create on `directus_files` and `directus_folders` for the triggering user. The conversion is repeated on the next run; nothing was deleted. |
| `PDF_STUDIO_REQUEST_INVALID` | 400 | The request itself is unusable: no collection in the path, or no id. | Use `/pdf-studio/preview/:collection/:id` or `/pdf-studio/document/:collection?id=…`. |
| `PDF_STUDIO_UNIDENTIFIED_REQUEST` | 401 | The request carries no identity. | Send an authenticated request: the endpoint never falls back to a system read. |
| `PDF_STUDIO_INTERNAL_ERROR` | 500 | An unexpected failure. The message is deliberately generic, because the real one may quote a connection string or a field value. | Read the API log: the code and the server-side error are logged there. |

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

## A failed upload leaves an empty run folder

The Flow path creates `PDF Studio` → `run-<timestamp>` **before** uploading. If the upload then
fails, the folder stays, empty, in Directus Files. There is no automatic cleanup: the bundle
never deletes generated files or folders, by design. Remove it manually if it bothers you.

A run that fails during rendering or conversion creates no folder at all, because generation
completes before the Files port is touched.

## The preview works but the PDF does not

That is expected: a preview renders HTML and never calls Gotenberg, and never reads
`pdf_settings`. If the preview renders and the document fails with `PDF_STUDIO_ENGINE_FAILED` or
`PDF_STUDIO_ENGINE_TIMEOUT`, the problem is the engine, not the template. Check
`pdf_settings.gotenberg_url` from inside the Directus container — with compose, it is the service
name (`http://gotenberg:3000`), not `localhost`.

## A rebuild changed nothing

On a Windows host the extension watcher does not see a rebuilt `dist/` unless
`CHOKIDAR_USEPOLLING=true` is set. Without it, restart the Directus container; the rebuilt bundle
is loaded on start.

## What to include in a report

The diagnostic code, the trace id when the message has one, the `[pdf-studio]` API log line with
its timestamp, and the collection and template id involved. That is enough to locate the request
on both sides without sharing a record's content.
