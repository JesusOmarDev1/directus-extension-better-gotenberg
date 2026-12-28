# Installation

## Requirements

| Component | Version |
| --- | --- |
| Directus | `^12.2.0` (tested on every release from 12.2.0 to 12.8.0) |
| Database | PostgreSQL only |
| Gotenberg | 9.16.0, pinned |

SQLite, MySQL and MS SQL are not supported.

## Build the bundle

```sh
npm install
npm run build
```

The build writes `dist/` with `app.js`, the lazily loaded PDF engine chunk under
`dist/chunks/`, and `api.js`. Directus rolls every app extension into one bundle and serves
each emitted chunk from `/extensions/sources/`, so Studio downloads the PDF engine only when a
preview opens. `package.json` carries the bundle
metadata: `directus:extension.type` is `bundle`, the host is `^12.2.0`, and the five entries
(endpoint `preview`, hook `initialize`, interfaces `pdf-studio-actions` and `pdf-studio-mcp-guide`, layout `pdf-sidebar`)
are declared under `directus:extension.entries`.

## Install as a mounted extension

This is the supported path for this cycle. `docker-compose.yml` in this repository is the
complete host: Directus 12.8.0 (the supported range is `^12.2.0`), PostgreSQL 16 and
Gotenberg 9.16.0.

```sh
npm install && npm run build
docker compose up -d
```

Required environment (compose refuses to start without the first three):

| Variable | Purpose |
| --- | --- |
| `SECRET` | Directus secret, for example from `openssl rand -hex 32` |
| `ADMIN_EMAIL` | First administrator |
| `ADMIN_PASSWORD` | First administrator password |
| `PUBLIC_URL` | Public base URL, default `http://localhost:8055` |
| `DIRECTUS_PORT` | Host port for Directus, default `8055` |
| `DIRECTUS_VERSION` | Directus image tag, default `12.8.0` |
| `GOTENBERG_VERSION` | Gotenberg tag, default `9.16.0` |
| `MARKETPLACE_TRUST` | Directus Marketplace trust, default `all`; see [Install from the Marketplace](#install-from-the-marketplace) |
| `DB_DATABASE`, `DB_USER`, `DB_PASSWORD` | PostgreSQL credentials, default `directus` |
| `TZ` | Container time zone |

The Directus container mounts the build, not an image:

```yaml
volumes:
  - ./package.json:/directus/extensions/directus-extension-better-gotenberg/package.json:ro
  - ./dist:/directus/extensions/directus-extension-better-gotenberg/dist:ro
  - ./fonts:/directus/fonts:ro
```

The third mount delivers the [bundled fonts](../fonts/README.md): the API reads `fonts/` below
its working directory, which is `/directus` in the official image. To keep fonts elsewhere,
mount them there and set `PDF_STUDIO_FONTS_DIR` on the Directus service (the compose file does
not pass it through). Without a font directory, documents are generated with no delivered fonts.

The folder name under `/directus/extensions/` must be the package name. Gotenberg is reached
service-to-service at `http://gotenberg:3000`; it is not published to the host.

The compose file starts Gotenberg with `--api-timeout=60s` so the engine ceiling stays above
`pdf_settings.timeout_seconds` and a slow conversion reports a timeout instead of a transport reset.

It also hardens the engine. Use the same flags when Gotenberg runs outside this file:

| Flag | Effect |
| --- | --- |
| `--chromium-deny-private-ips` | Chromium cannot reach loopback, private or link-local addresses. |
| `--chromium-disable-javascript` | No script runs; templates have none. |
| `--api-disable-download-from`, `--webhook-disable` | The engine ignores remote downloads and webhooks. |
| `--api-body-limit=200MB` | Upload ceiling, above the 128 MiB a merged batch may send. |
| `--chromium-max-queue-size=32` | A full queue is refused, reported as `PDF_STUDIO_ENGINE_BUSY`. |
| `--chromium-max-memory=1500MB` | Over it, Chromium is restarted and conversions in flight fail with 503. |

The service healthcheck calls `/health`. Do not set `--pdf-disable-stages` (`PDF_DISABLE_STAGES`):
merging, color conversion and optimization are stages.

## Upgrading

**Check `gotenberg_url` first.** A URL with a user name or password is now refused, and every
generation fails with `PDF_STUDIO_SETTINGS_INVALID` until the row is edited. See
[configuration](configuration.md#pdf_settings-singleton).

1. Back up the database first. A newer Directus image migrates it, and initialization changes
   the PDF Studio schema.
2. Update the repository, then `npm install && npm run build`.
3. Run `docker compose up -d`. It recreates Gotenberg with the new image and
   [flags](#install-as-a-mounted-extension). Outside this compose file, recreate your Gotenberg
   with 9.16.0 and the same flags.
4. Run `docker compose restart directus` so the new `dist/` is loaded, then hard-refresh Studio.

The compose default is now Directus 12.8.0; set `DIRECTUS_VERSION` to stay on another
supported release. New fields, such as `pdf_watermark` and `pdf_password_field`, are added on
startup; no manual schema change is needed. See also the
[`optimize_passes` migration](configuration.md#pdf_settings-singleton) and check the layout of
templates that rely on [engine fonts](../RISKS.md#supported-hosts).

### Going back

To return to an earlier release, restore the backup from step 1 together with the old image and
`dist/`. An earlier release started on the upgraded database keeps the data but refuses to generate:
initialization stops because the interface of `pdf_settings.optimize_passes` changed, and every
request answers 503. Starting the newer release again works, with nothing lost.

Do not stop Directus while it migrates. A Directus migration cut halfway may not resume; restore the
backup then.

## Install from the Marketplace

Installing this package from the Marketplace requires `MARKETPLACE_TRUST=all`.

The default, `sandbox`, admits only sandboxed API extensions. This handler cannot be
sandboxed: a sandboxed `request` scope needs fixed URL allowlists declared at publish time,
while the Gotenberg URL is per-instance configuration stored in `pdf_settings`.

`MARKETPLACE_TRUST` is **instance-wide**. It is not trust granted to this package; it is trust
granted to every non-sandboxed extension anyone installs on that instance later. Set it
deliberately.

The compose file sets `MARKETPLACE_TRUST` to `all` unless the environment overrides it. The
mounted install above is not a Marketplace install, so `MARKETPLACE_TRUST=sandbox docker compose
up -d` is the stricter choice if you install nothing non-sandboxed from the Marketplace.

## Confirm the install

- `GET /extensions` lists `directus-extension-better-gotenberg` with `source: local`,
  `enabled: true`, `host: ^12.2.0` and exactly five entries: `preview` (endpoint), `initialize`
  (hook), `pdf-studio-actions` and `pdf-studio-mcp-guide` (interfaces) and `pdf-sidebar` (layout). There is no Flow operation entry.
- The API log shows the initialization line a few seconds after start:

  ```
  [pdf-studio] schema ready: created 3 collection(s), added 3 field(s), updated 0 field(s), updated 0 collection(s), created 8 relation(s), seeded 9 row(s) in pdf_themes, 1 row(s) in pdf_settings, skipped 1 existing collection(s)
  ```

  A second start reports `created 0 …, seeded 0 row(s), skipped 4 existing collection(s)`: initialization is
  idempotent and never duplicates the preset themes or settings default row, and never seeds example templates.
- Existing installations keep operator-owned metadata on upgrade: an edited collection note (including an
  explicitly empty or null note) and existing field notes and widths are preserved, while managed labels, sort
  fields, flags and constraints still reconcile through partial metadata patches. Seeded notes apply only when a
  collection or field is created.
- `pdf_settings` has exactly one row. Installation seeds it only while the collection has no row,
  with `gotenberg_url` `http://gotenberg:3000`, an empty `filename_prefix`, `batch_size` `10`,
  `timeout_seconds` `30`, `color_mode` `color`, `optimize` `true` and `optimize_passes`
  `["object_streams","dedup","compress_streams"]`.
  An existing row is never replaced on a later start, so saved values survive every boot. The
  full defaults table is in [Configuration](configuration.md#pdf_settings-singleton).
- **Gotenberg outside Compose.** The default URL uses the compose service name `gotenberg`, which
  resolves only inside the compose network. When Gotenberg runs elsewhere, edit `gotenberg_url` in
  the **PDF Settings** singleton to an absolute `http`/`https` URL reachable from the Directus API
  (another service name, the host address, or a public hostname such as
  `https://gotenberg.example.com`). The next generation reads the saved row; no restart or
  environment change is needed.
- In each collection that needs Studio actions, an administrator must [enable PDF Studio and
  assign a template](configuration.md#enable-pdf-studio-for-a-collection). The hook does not enable
  collections or guess an assignment. Existing assignments are retained on upgrade.

## Optional Studio entries

The bundle registers the **PDF Studio actions** interface and the **PDF** collection sidebar layout.
A collection's **PDF Template** field uses Directus's own item dropdown. To place the item actions on a record page, add an alias
field under **Settings → Data Model → [collection] → Add Field → Presentation** and select the
interface. The sidebar section appears in the native tabular collection sidebar without adding
fields. The template selector appears in the collection's own configuration. See
[Item actions](item-actions.md) for setup, permissions, and removal. The bundle does not add
fields to user collections.

## Reloading after a rebuild

The compose file sets `EXTENSIONS_AUTO_RELOAD: 'true'`. On a Windows host the watcher does not
see a rebuilt `dist/` unless `CHOKIDAR_USEPOLLING=true` is also set; without it the rebuilt
bundle is only picked up when the Directus container restarts. This was observed on the test
host, not assumed: the rebuild was not loaded until the container was restarted.

## Recovering from a schema conflict

Initialization inspects the existing schema before writing anything. When the existing schema
does not match what the bundle needs, it writes **nothing** and closes the readiness gate.

What you see:

- The endpoint refuses to work: it answers `503` with `PDF_STUDIO_NOT_READY` and
  "the document schema has not been initialized". The item interface and collection sidebar
  show that same message.
- The API log carries the exact conflict:

  ```
  [pdf-studio] schema initialization stopped because the existing schema does not match: pdf_templates.html: the existing field is type "string" and the bundle expects type "text". Nothing was written.
  ```

- An administrator calling the endpoint receives that same detail in the error message, because
  an administrator can correct it. Other requesters receive a neutral message that names no
  collection, field or interface. The detail is always logged either way.

Reported conflicts name the exact location: a collection that is a singleton in one place and
not in the other, a field whose type or interface differs, a field missing a required special,
or a relation pointing at a different collection.

Recovery:

1. Fix the conflict the log names — correct or rename the existing field or collection, or move
   the data out and drop it, if the bundle's schema is what you want.
2. Restart Directus so the hook runs again.

There is no retry button in the Studio and no endpoint that re-runs initialization. A restart is
the only trigger.

## Removing the bundle

Delete the mount from the compose file and restart Directus. The three collections and their
rows stay; the bundle never deletes them. Nothing was ever written to Directus Files or
Directus Folders, so there is nothing to clean up there.
