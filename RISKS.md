# Risks of using this extension

What this bundle does, where it is supported, and what it does **not** protect you from.
Every claim below is either reproducible from this repository or was observed on the test
hosts named in it. Anything outside this page is not supported, not merely untested.

## Supported hosts

| Component | Accepted | Verified against |
| --- | --- | --- |
| Directus | `^12.2.0`, within major 12 | 12.2.0, 12.3.0, 12.3.1, 12.4.0, 12.4.1, 12.5.0, 12.5.1, 12.6.0, 12.6.1, 12.7.0 and 12.8.0 (Playwright E2E); 12.2.0 is the floor, 12.8.0 the compose default |
| Database | PostgreSQL only | PostgreSQL 16 (`postgres:16-alpine`) |
| Gotenberg | 9.16.0, pinned | 9.16.0 (Playwright E2E on each Directus version above). Earlier observations: 9.13.0 with Chromium; 9.13.1 for one single-record PDF |

**Not supported, and why:**

- **Other Directus majors (11, 13, …)** — not evaluated. The initialization pass writes
  collections and a `RESTRICT` foreign key through Directus services, and the hook and endpoint
  depend on the `context` API extensions receive in 12.x. A different major is a separate
  acceptance exercise, not a bump of `directus:extension.host`.
- **SQLite, MySQL, MS SQL** — there is no fixture and no test. The schema pass and the theme
  guard assume PostgreSQL semantics (a non-deferred `RESTRICT` FK is the invariant), so another
  engine is unsupported by design rather than left as an untested maybe. The bundle does not check
  which database it runs on.
- **Gotenberg 8** — the engine changed its route layout between 8 and 9. This bundle posts to
  `/forms/chromium/convert/html` and `/forms/pdf/pipe` with a `merge` stage; the v8
  merge route 404s on 9, and the 9 routes were never exercised on 8. Pin 9.16.0 and bump it together
  with the integration checks.
- **Fonts the engine now supplies** — Gotenberg 9.16 adds font stand-ins; a template that names a
  family such as Tahoma without delivering it under `fonts/` can lay out differently than on 9.13.

## Recommended use cases

- **Documents built from Directus records, with the template maintained by staff.** Invoices,
  orders, service reports, letters: a template per collection, a theme for the house style, and a
  record that already holds the data.
- **Batches of four to six records.** That is the range the live runs used. Larger batches work up to the
  `MAX_BATCH_RECORDS = 100` hard ceiling (and a lower `pdf_settings.batch_size` if configured), but
  the whole deliverable is assembled in memory before it is returned (separate PDFs in one ZIP, or
  one merged PDF), so memory grows with the entire output — not with one record. Byte ceilings
  also apply: 64 MiB per engine response and 128 MiB of converted PDFs per multi-record run.
- **Editor self-service through the endpoint, item actions and collection sidebar.** All three use
  the same pipeline: same template resolution, same accountability, same diagnostics. There is no
  Flow operation.

## Use cases this extension is NOT for

- **Untrusted, public template editing.** A template is trusted input to the engine request. Its
  author can affect the resulting document — what is rendered, how it is laid out, and what the
  record's values look like once escaped. Scripts and remote resources are refused (see
  [SECURITY.md](SECURITY.md)), but "safe from scripts" is not "safe from a hostile author". Treat
  `pdf_templates` as code, not as content.
- **Pixel-perfect bespoke typography.** The renderer is Chromium. What Chromium's print path does
  with your CSS is the output; this is not a desktop-publishing layout engine, and it is not a
  replacement for a print-shop workflow.
- **Real-time or high-volume server rendering.** There is no worker and no rate
  control: a request converts its records inline, up to four conversions in flight at once
  (six conversions per API process, with 32 waiting; two
  merges, with 8 waiting), each bounded by `pdf_settings.timeout_seconds` (30 s by default). A burst of concurrent generation is
  a burst of concurrent Chromium work on your Gotenberg host.
- **Storing generated files inside Directus Files.** This bundle is download-only: there is no Flow
  operation and no code path writes to `directus_files` or `directus_folders`. If a workflow needs
  a stored copy, it must upload or archive the downloaded file in its own process; this bundle does
  not create folders, retain outputs or clean them up.

## Operational risks

Each risk below names what limits it, in the code or in your deployment; the point is to know it exists.

| Risk | Mitigation in place |
| --- | --- |
| The existing schema does not match what the bundle needs (a collection, a field type, an interface, a relation) | Initialization inspects before writing, writes **nothing** on a conflict, and closes the readiness gate: the endpoint and both Studio surfaces fail closed with `PDF_STUDIO_NOT_READY` (503 on the endpoint) until an administrator fixes what the log names and restarts Directus. There is no re-run endpoint; a restart is the only trigger. |
| `MARKETPLACE_TRUST=all` is instance-wide trust | Installing from the Marketplace requires it, because this handler cannot be sandboxed (the Gotenberg URL is per-instance configuration, not a URL fixed at publish time). It admits every non-sandboxed extension installed later on that instance. Set it deliberately, or install as a mounted extension instead. |
| Permission filters are license-gated on an unlicensed instance, so read on `directus_flows` cannot be narrowed | No content role needs `directus_flows`; the bundle has no Flow operation. Editors use the endpoint, the item interface and the collection sidebar. |
| Deleting a theme that templates still use would silently break them | The FK from `pdf_templates.theme` to `pdf_themes.id` is `RESTRICT` (the invariant), and the hook adds a `pdf_themes.items.delete` filter that refuses the whole selection with `PDF_STUDIO_THEME_IN_USE` (409) before the database sees it. Both are by design; see [docs/permissions.md](docs/permissions.md#theme-references-and-deletion). |
| A Gotenberg deployed without the compose flags can reach the internal network | `docker-compose.yml` sets `--chromium-deny-private-ips` and disables JavaScript, download-from and webhooks. Set the same [flags](docs/installation.md) on any other deployment; public addresses stay reachable unless the network forbids them. |
| Fonts a document names are embedded in every request | The bundle never fetches a font at runtime: the files of each family under `fonts/` that the CSS or markup names are sent inside the request body, on every generation. The tree shipped in this repository is ~4 MB of binaries in total. |
| A variable font embeds as Type3 | That is Chromium's path for a variable TTF, observed on the test host. The PDF stays self-contained, but a Type3 face is not the same compact form as the CIDFontType2 a static face yields; no size comparison between the two was measured here. If output size matters, ship a static file per weight. |
| The link to Gotenberg is plain HTTP by default: the document content, and the PDF password in the `encrypt` stage, travel to `pdf_settings.gotenberg_url` | Encryption stays in Gotenberg by decision. Keep Gotenberg on a private network. If it runs on another host, put a TLS reverse proxy in front of it and use an `https` URL (set `NODE_EXTRA_CA_CERTS` on Directus for a private CA). |
| Limits are per API process: the queues and readiness are not shared, so several Directus instances using one Gotenberg multiply the limits | There is no cross-instance coordination (the compose file runs one instance); Gotenberg's own queue is the shared bound. |
| If the startup migration of a collection's template assignment fails, the old template stays in use; if an administrator then empties the "PDF Template" field, the old template is still in use and is assigned again at the next start | Choose another template instead of emptying the field, or fix the failure and restart Directus. |
| Going back to an earlier release shows migrated collections without a template: that release reads the old value, which the migration cleared | Assign the templates again after going back. |

## Known limitations

Details live in the docs; this page only names them.

- **PDF passwords are record data.** Short or guessable values (a tax id, a date) give weak
  protection, and the Studio preview is not encrypted. [SECURITY.md](SECURITY.md)
- **No record image markers.** A template can embed a literal `data:` image (PNG, JPEG, GIF, WEBP,
  AVIF) and its own logo with `{{logo}}`; there is no syntax for an image field of a record. [README.md](README.md#status-and-limitations)
- **Page numbers are per record.** They come from `@page` margin boxes in template CSS, cannot
  print record values, are not shown by the HTML preview, and restart for each record of a merged
  PDF. [docs/template-syntax.md](docs/template-syntax.md#page-numbers)
- **The HTML preview does not render the delivered fonts.** The preview route composes HTML and
  inlines the stylesheets, but a browser in the Studio cannot resolve a multipart font part, and
  inlining ~4 MB into a preview response is not a trade this bundle makes. A preview can therefore
  look different from the PDF. [fonts/README.md](fonts/README.md)
- **Merged output is live-verified but not load-tested.** The merge stage is covered by unit tests
  and the Playwright E2E pass on each verified version, including the `{prefix}{count}-documents.pdf`
  filename contract; large merged batches have not been load-tested. The 100-record ceiling still
  applies. [e2e/pdf-studio.e2e.test.js](e2e/pdf-studio.e2e.test.js)

## Large related lists

A list a template loops over is read whole, past the host's default row limit of 100, and every
selected record carries its own. Nothing caps the number of related rows read, so very large
lists across a large batch cost API memory. Only rows of loops inside another loop are capped
(100000 per rendered field). A looped relation whose name starts with `_` is still cut at the
host limit, with no warning.

## If in doubt

Four questions, in this order:

1. **Who authors templates?** If it is staff who already hold write access to `pdf_templates`, you
   are in the intended case. If it is anyone else, stop: a template is trusted input.
2. **Who triggers generation?** A signed-in editor through the item actions, the collection
   sidebar or `/pdf-studio/…`, with the requester's own Directus permissions. Do not grant the Public policy read access to
   records or templates: an anonymous request reads with it, and without that access answers 500
   (`PDF_STUDIO_INVALID_CONFIGURATION`). There is no Flow operation.
3. **Where do the files land?** Nowhere inside Directus: the deliverable is built in memory and
   returned as a download. No code path writes to `directus_files` or `directus_folders`; storing
   a copy is the caller's responsibility.
4. **What happens when something fails?** Nothing is deleted, nothing is partially replaced, and
   the failure names a code, a record or a setting. Check `[pdf-studio]` in the API log, then the
   code table in [docs/troubleshooting.md](docs/troubleshooting.md). While the readiness gate is
   closed, every generation fails closed by design.
