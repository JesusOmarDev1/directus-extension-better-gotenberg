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

Host versions this line is verified against: Directus `^12.2.0` (tested on 12.2.0 and 12.6.1),
PostgreSQL, Gotenberg 9.x. Anything outside that is unsupported, not merely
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
- The item interface and collection sidebar layout — the requests they build, the template
  selector, and how they surface endpoint errors.
- The initialization hook and the readiness gate, including the theme-deletion guard.
- Template rendering and document composition: escaping, marker parsing, the removal of
  `<script>` and inline handlers, and the resolution of every reference to an asset the request
  sends.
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
- **Data stored by the operator** in `pdf_templates`, `pdf_themes` and `pdf_settings`.

## Documented security properties

These are the guarantees the code is written to keep. A report that breaks one of them is a
vulnerability; a report that asks for a different design is a feature request.

- **Reads are accountability-scoped.** The endpoint uses the identity Directus resolved for the
  request and never falls back to a system read: no identity is `401`, an id that comes back
  empty is `403`, and a field the requester cannot read fails the generation instead of rendering
  as empty.
- **Nothing is written to Directus Files.** No code path creates files in `directus_files` or
  folders in `directus_folders`; every deliverable is built in memory and returned in the
  response. There is no Flow operation to configure or grant.
- **System reads are limited to three places:** `pdf_settings` (operational configuration, never
  granted to a role), the schema-initialization pass, and the theme-deletion guard's check of
  `pdf_templates` — the last one on purpose, so refusing a delete does not depend on the caller's
  grants. None of them reads user content into a response.
- **No template-controlled network destination.** Every reference in the markup or in a
  stylesheet resolves to an asset the request sends, a fragment, or a validated `data:` image
  (PNG, JPEG, GIF, WEBP, AVIF). A remote URL, `url()`, `@import` or a filename that is not sent
  fails the generation before anything leaves the server.
- **No scripts in a document.** `<script>` elements and inline `on*` handlers are removed from
  the body, the header and the footer; field values are escaped. The preview also answers with a
  Content-Security-Policy that allows no scripts and no forms.
- **Diagnostics do not leak content.** Messages name the record, field or setting to fix and never
  print a field value, a record body or part of the engine payload; the schema conflict detail
  reaches only an administrator, and is always logged.

Not claimed by this bundle: rate limiting and content moderation. Bound a request with the hard
ceiling of 100 records (`MAX_BATCH_RECORDS`), `pdf_settings.batch_size` (which can only lower it)
and `timeout_seconds`.
