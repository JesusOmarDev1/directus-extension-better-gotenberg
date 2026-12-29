# Security policy

This repository is a Directus extension bundle: it reads records, renders HTML, calls a Gotenberg
service and returns the result as a download. It never writes to Directus Files or Directus
Folders and has no Flow operation. Security reports about the bundle itself are welcome and should
be private.

## Supported versions

This is a pre-release line. Only the current line receives security fixes.

| Version | Supported |
| --- | --- |
| `0.1.x` (this cycle) | yes |
| anything else | no — no earlier release exists |

Host versions this line is verified against: Directus `^12.2.0` (tested on every release from 12.2.0 to 12.8.0),
PostgreSQL, Gotenberg 9.16.0. Anything outside that is unsupported, not merely
untested.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub Security Advisories: repository **Security** tab →
**Report a vulnerability**. That keeps the report private while a fix is prepared.

Include:

- what you did and what happened, with the exact request (route, query parameters, headers) or the
  interface or sidebar action;
- the diagnostic code or status you received, and the `[pdf-studio]` API log line if you have it;
- the host versions: Directus, PostgreSQL, Gotenberg, and whether the bundle was installed from a
  mounted `dist/` or from the Marketplace;
- what an attacker gains — a read, a write, a network destination, code execution, a denial of
  service.

There is no SLA and no paid support. A report that includes the diagnostics above is what makes a
fix possible without access to your instance; never send secrets, tokens, database dumps or the
contents of user records.

## In scope

- The HTTP endpoint mounted at `/pdf-studio` — authentication and authorization of every
  request, the record and template it resolves, the batch limit, the response.
- The collection template selector, item interface and collection sidebar layout — the requests they build, their use of the
  collection's template assignment, and how they surface endpoint errors.
- The initialization hook and the readiness gate, including the theme-deletion guard.
- Template rendering and document composition: escaping, marker parsing, the removal of
  `<script>` and inline handlers, the template logo read and validation, and the resolution of
  every reference to an asset the request sends.
- The Gotenberg request path: URL construction from `pdf_settings.gotenberg_url`, the multipart
  body, the merge stage, timeouts, and the handling of an engine answer.

## Out of scope

- **Directus itself** — permissions, authentication, Directus Files, the Studio. Report to the
  Directus project.
- **Gotenberg itself** — the Chromium conversion, the engine's own endpoints and resource
  limits. Report to the Gotenberg project.
- **The operator's instance configuration**, including `MARKETPLACE_TRUST=all` (an instance-wide
  setting that admits non-sandboxed extensions), `SECRET`, database credentials, network policy,
  and the fact that the compose host is a test host rather than a hardened production template.
- **Template CSS and markup written by an operator**, as long as the documented rules hold:
  remote references are refused, scripts are stripped, and only validated `data:` images are
  embedded. A template that renders a value an operator granted read on is doing what it was
  asked to do.
- **Data stored by the operator** in `pdf_templates`, `pdf_themes`, `pdf_settings` and the
  collection template assignment (`directus_collections.pdf_studio_template_ref`).

## Documented security properties

These are the guarantees the code is written to keep. A report that breaks one of them is a
vulnerability; a report that asks for a different design is a feature request.

- **Record, template, theme and template logo reads are accountability-scoped.** The endpoint
  uses the caller's identity and never retries those reads as system: no identity is `401`, a
  record id that comes back empty is `403`, a field the requester cannot read fails the generation
  instead of rendering as empty, and a template logo is read through Directus `AssetsService` with
  the request accountability (never a null/system fallback or an HTTP `/assets` request).
- **A fixed PDF password is stored encrypted.** `pdf_templates.pdf_password` uses Directus's
  reversible `encrypt` special, keyed by the instance `SECRET`. API reads answer `**********`;
  only the system read made for generation, after the requester has read the template, gets the
  plain text. It goes only into the `encrypt` stage sent to `pdf_settings.gotenberg_url`, never
  into a log, diagnostic, filename, title, header, HTML preview, draft or MCP answer. A stored
  value that cannot be decrypted refuses every output. After a `SECRET` change, type the
  password again. A hash cannot replace it: a hash is one-way and cannot encrypt a PDF. Whoever
  has the database and the `SECRET` can recover it.
- **Per-record PDF passwords come from the record, and win over the fixed one.**
  `pdf_templates.pdf_password_field` names a field read
  with the requester's accountability; an unreadable or empty value fails closed. The value is
  sent only in the `encrypt` stage, the last one, to `pdf_settings.gotenberg_url` (keep that link
  private, because it is plain HTTP by default). It is not stored, cached, logged, or put in a
  filename, title or diagnostic; engine and transport text is withheld for an encrypted request.
  The Studio preview dialog, `output=preview` and the HTML preview are unencrypted, and a
  template that prints the field prints the password. The password protects the delivered file,
  not the data from users who can read it, and is only as strong as the field's value.
  A role's `pdf_templates` field permissions cannot switch protection off: which field protects
  the PDF, and the watermark, are read as system configuration.
- **The template logo is bounded and validated.** `pdf_templates.logo` is optional; when set, its
  Directus Files asset is read once per request with a 512 KiB cap while streaming, the stream is
  closed on every exit, the declared MIME must be PNG or JPEG and match the image signature, and
  the bytes are embedded only as a validated `data:` URI in the fixed decorative
  `<img class="pdf-logo" … alt="">` element. The logo is validated even when the markup has no
  `{{logo}}` marker; a missing, unreadable or invalid asset fails with a localized diagnostic.
- **Choice labels are read as the requester.** `{{label}}` and `{{badge}}` read field
  configuration and translation strings with the request accountability. Texts are escaped, and
  only a hex color from that configuration reaches a `style` attribute.
- **Template images are read as the requester.** `{{image}}` reads through `AssetsService` with the
  request's accountability, never as system; a missing and a forbidden file answer the same. Only
  PNG, JPEG, GIF, WEBP and AVIF whose signature matches are embedded, under fixed size limits. A
  template author chooses fixed file ids, but each reader still needs their own read access.
  Resizing makes Directus cache the derivative in its storage, as an `/assets` request does.
- **Nothing is written to Directus Files.** No code path creates files in `directus_files` or
  folders in `directus_folders`; every deliverable is built in memory and returned in the
  response. There is no Flow operation to configure or grant.
- **System reads are limited to these places:** `pdf_settings`, the assigned template identifier,
  and the template's `pdf_password_field`, `pdf_password` and `pdf_watermark` after the requester has read that
  template (configuration only), the schema-initialization pass, and the theme-deletion guard's check of
  `pdf_templates` — the last one on purpose, so refusing a delete does not depend on the caller's
  grants. None of them reads user content into a response.
- **Template resources are checked before conversion.** The bundle parses markup, inline CSS,
  and stylesheets. Detected references must resolve to a delivered asset, a fragment, or a
  validated `data:` image (PNG, JPEG, GIF, WEBP, AVIF). A charset other than UTF-8 and a `url()`
  written with CSS escapes are refused, because the browser would read them differently from the
  check. A template logo is PNG or JPEG only and
  never yields a public asset URL. As defense in depth, restrict outbound connections from the
  Gotenberg deployment independently of the extension. The compose file denies private addresses
  to Chromium and turns off JavaScript, download-from and webhooks
  ([flags](docs/installation.md)). Public addresses are not denied by the engine.
- **Executable markup is filtered.** The HTML parser removes `<script>` elements and inline
  `on*` handlers from the body, header, and footer, and rejects embedded documents and foreign
  content. Field values are escaped. The HTML preview also uses a Content Security Policy that
  allows no scripts or forms. The record dialog renders authenticated PDF bytes, not template HTML.
- **Diagnostics do not leak content.** Messages name the record, field or setting to fix and never
  print a field value, a record body or part of the engine payload; the schema conflict detail
  reaches only an administrator, and is always logged.

- **One document's work is bounded.** A field path, the rows and characters one field prints, the
  rows its totals and filters read, the nodes and nesting of the parsed markup, the sizes one run
  asks of one image file, and the messages of one MCP request all have fixed limits
  ([template limits](docs/template-syntax.md#limits)). Above one, the request is refused.

Not claimed by this bundle: rate limiting and content moderation. Bound a request with the hard
ceiling of 100 records (`MAX_BATCH_RECORDS`), `pdf_settings.batch_size` (which can only lower it)
and `timeout_seconds`. The API also reads each successful Gotenberg response as a stream capped
at 64 MiB. An error response contributes at most 1 KiB of input to its diagnostic.
