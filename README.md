# directus-extension-better-gotenberg

A Directus extension bundle that turns collection records into PDF documents through
[Gotenberg](https://gotenberg.dev). Rather than adding a Studio module, it ships a Flow
operation: you build a Flow once, attach its trigger to the collections you care about, and
the Flow does the rest.

## Requirements

| Component | Version |
| --- | --- |
| Directus | `^12.2.0` (tested floor: 12.2.0) |
| Database | PostgreSQL only |
| Gotenberg | 9.x, pinned |
| Web SQL engines | not supported |

## What the bundle contains

| Entry | Type | Purpose |
| --- | --- | --- |
| `generate-document` | operation | Renders records, converts them with Gotenberg, uploads the result to Directus Files. |
| `preview` | endpoint | Renders the HTML for one record, or streams a single PDF, without persisting. |
| `initialize` | hook | Creates the three collections on startup and gates readiness. |

## Installing

The extension is not sandboxed: it uses Directus services, the database, and server-side
HTTP to your Gotenberg instance. Two consequences, both of which are configuration, not bugs:

- **From a mounted build** (the path used in development): build the bundle and mount the
  package into `./extensions`. `docker-compose.yml` in this repository does exactly that.
- **From the Marketplace**: the instance must run with `MARKETPLACE_TRUST=all`. The default,
  `sandbox`, only admits sandboxed API extensions, and this handler cannot be sandboxed
  because the Gotenberg URL is configured per instance rather than fixed at publish time.
  `MARKETPLACE_TRUST` is **instance-wide**: it is not trust granted to this package, it is
  trust granted to every non-sandboxed extension anyone later installs.

`docker-compose.yml` also sets `MARKETPLACE_TRUST=all` because the bundled services are meant
to be usable as a complete host.

## Getting a PDF out

1. A template lives in `pdf_templates` and is bound to a collection.
2. A Flow with a Manual Trigger names that collection, so Directus shows a button on the
   collection page; the selected record IDs arrive in `$trigger`.
3. The `PDF Studio: generate` operation reads those records with the triggering user's
   accountability, renders the template, and posts the result to Gotenberg.
4. Output lands in Directus Files. Separate PDFs in one ZIP by default; a Flow option selects
   one merged PDF for a run.

Generated files are **never deleted automatically**. Each run writes to its own folder and
cleanup is yours: the folder grows for as long as the Flow keeps running.

## Status

This is the first slice. The bundle, its entries and the build are in place; the initialization
hook, the rendering engine, the Gotenberg call and the endpoint are implemented in the
following work units. Template syntax reference, theme guide and troubleshooting are published
once the behavior they describe is covered by tests.
