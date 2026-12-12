# Risks of using this extension

What this bundle does, where it is supported, and what it does **not** protect you from.
Every claim below is either reproducible from this repository or was observed on the test
hosts named in it. Anything outside this page is not supported, not merely untested.

## Supported hosts

| Component | Accepted | Verified against |
| --- | --- | --- |
| Directus | `^12.2.0`, within major 12 | 12.2.0 (floor, the compose default) and 12.6.1, as live fixtures |
| Database | PostgreSQL only | PostgreSQL 16 (`postgres:16-alpine`) |
| Gotenberg | 9.x, pinned | 9.13.0 with Chromium |

**Not supported, and why:**

- **Other Directus majors (11, 13, …)** — not evaluated. The initialization pass writes
  collections and a `RESTRICT` foreign key through Directus services, and both entries depend on
  the `context` an operation and an endpoint receive in 12.x. A different major is a separate
  acceptance exercise, not a bump of `directus:extension.host`.
- **SQLite, MySQL, MS SQL** — there is no fixture and no test. The schema pass and the theme
  guard assume PostgreSQL semantics (a non-deferred `RESTRICT` FK is the invariant), so another
  engine is rejected by design rather than left as an untested maybe.
- **Gotenberg 8** — the engine changed its route layout between 8 and 9. This bundle posts to
  `/forms/chromium/convert/html` and `/forms/pdf/pipe` with `stages=[{"op":"merge"}]`; the v8
  merge route 404s on 9, and the 9 routes were never exercised on 8. Pin 9.x and bump it together
  with the integration checks.

## Recommended use cases

- **Documents built from Directus records, with the template maintained by staff.** Invoices,
  orders, service reports, letters: a template per collection, a theme for the house style, and a
  record that already holds the data.
- **Batches of four to six records.** That is the range the live runs used. Larger batches work,
  but the whole deliverable is assembled in memory before it is uploaded or streamed (separate
  PDFs in one ZIP, or one merged PDF), so memory grows with the entire output — not with one
  record.
- **Administrator automation through a Flow**, and **editor self-service through the endpoint.**
  Both run the same pipeline: same template resolution, same accountability, same diagnostics.

## Use cases this extension is NOT for

- **Untrusted, public template editing.** A template is trusted input to the engine request. Its
  author can affect the resulting document — what is rendered, how it is laid out, and what the
  record's values look like once escaped. Scripts and remote resources are refused (see
  [SECURITY.md](SECURITY.md)), but "safe from scripts" is not "safe from a hostile author". Treat
  `pdf_templates` as code, not as content.
- **Pixel-perfect bespoke typography.** The renderer is Chromium. What Chromium's print path does
  with your CSS is the output; this is not a desktop-publishing layout engine, and it is not a
  replacement for a print-shop workflow.
- **Real-time or high-volume server rendering.** There is no queue, no worker and no rate
  control: a request or a Flow run converts its records inline, one conversion per record, each
  bounded by `pdf_settings.timeout_seconds` (30 s by default). A burst of concurrent generations is
  a burst of concurrent Chromium work on your Gotenberg host.
- **Storing generated files as records.** The Flow path uploads into Directus Files and **never
  deletes anything**: one folder per run under the bundle's `PDF Studio` folder, growing for as
  long as the Flow keeps running. Cleanup is the operator's job, by design. The endpoint persists
  nothing at all — it builds the document in memory and returns it.

## Operational risks

Each risk below already has its mitigation in the code; the point is to know it exists.

| Risk | Mitigation in place |
| --- | --- |
| The existing schema does not match what the bundle needs (a collection, a field type, an interface, a relation) | Initialization inspects before writing, writes **nothing** on a conflict, and closes the readiness gate: both paths fail closed with `PDF_STUDIO_NOT_READY` (503 on the endpoint) until an administrator fixes what the log names and restarts Directus. There is no re-run endpoint; a restart is the only trigger. |
| `MARKETPLACE_TRUST=all` is instance-wide trust | Installing from the Marketplace requires it, because this handler cannot be sandboxed (the Gotenberg URL is per-instance configuration, not a URL fixed at publish time). It admits every non-sandboxed extension installed later on that instance. Set it deliberately, or install as a mounted extension instead. |
| Permission filters are license-gated on an unlicensed instance, so read on `directus_flows` cannot be narrowed | No content role is granted `directus_flows`. Editors use the endpoint; Flows stay the administrator and automation path. This is why the endpoint exists. |
| Deleting a theme that templates still use would silently break them | The FK from `pdf_templates.theme` to `pdf_themes.id` is `RESTRICT` (the invariant), and the hook adds a `pdf_themes.items.delete` filter that refuses the whole selection with `PDF_STUDIO_THEME_IN_USE` (409) before the database sees it. Both are by design; see [docs/permissions.md](docs/permissions.md#theme-references-and-deletion). |
| Fonts are embedded on every request | The bundle never fetches a font at runtime: every file under `fonts/` is sent inside the request body. With the tree shipped in this repository that is ~4 MB of binaries in every generation, and there is no caching layer — the first conversion of any run carries it, and so does the next one. |
| A variable font embeds as Type3 | That is Chromium's path for a variable TTF, observed on the test host. The PDF stays self-contained, but a Type3 face is not the same compact form as the CIDFontType2 a static face yields; no size comparison between the two was measured here. If output size matters, ship a static file per weight. |

## Known limitations

Details live in the docs; this page only names them.

- **No image markers.** A template can embed a literal `data:` image (PNG, JPEG, GIF, WEBP, AVIF);
  there is no syntax for an image field of a record. [README.md](README.md#status-and-limitations)
- **No page counters.** "Page X of Y" is not available.
  [docs/template-syntax.md](docs/template-syntax.md)
- **The editor preview does not render the delivered fonts.** The preview composes HTML and
  inlines the stylesheets, but a browser in the Studio cannot resolve a multipart font part, and
  inlining ~4 MB into a preview response is not a trade this bundle makes. A preview can therefore
  look different from the PDF. [fonts/README.md](fonts/README.md)
- **Merged output is the least exercised path.** The merge stage is covered by tests and the
  request shape is pinned, but the merged-PDF live check is still an open item in the feature
  document (`L10`, `L11`), and nothing about it was load-tested. Prefer the default ZIP of
  separate PDFs until that check is done. [odd/tasks/pdf-studio-bundle.md](odd/tasks/pdf-studio-bundle.md)

## If in doubt

Four questions, in this order:

1. **Who authors templates?** If it is staff who already hold write access to `pdf_templates`, you
   are in the intended case. If it is anyone else, stop: a template is trusted input.
2. **Who triggers generation?** An administrator or an automation job through a Flow, or a
   signed-in editor through `/pdf-studio/…`. Never a public, unauthenticated caller — the endpoint
   reads with the requester's own permissions and needs an identity.
3. **Where do the files land?** The Flow path writes into Directus Files and stays there forever
   unless someone cleans it. The endpoint writes nothing. If "files accumulate until someone
   notices" is not acceptable, the endpoint is the path you want.
4. **What happens when something fails?** Nothing is deleted, nothing is partially replaced, and
   the failure names a code, a record or a setting. Check `[pdf-studio]` in the API log, then the
   code table in [docs/troubleshooting.md](docs/troubleshooting.md). While the readiness gate is
   closed, every generation fails closed by design.
