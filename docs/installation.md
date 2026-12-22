# Installation

## Requirements

| Component | Version |
| --- | --- |
| Directus | `^12.2.0` (tested on 12.2.0 and 12.6.1) |
| Database | PostgreSQL only |
| Gotenberg | 9.x, pinned |

SQLite, MySQL and MS SQL are not supported.

## Build the bundle

```sh
npm install
npm run build
```

The build writes `dist/` with `app.js` and `api.js`. `package.json` carries the bundle
metadata: `directus:extension.type` is `bundle`, the host is `^12.2.0`, and the five entries
(endpoint `preview`, hook `initialize`, interface `pdf-studio-actions`, layout `pdf-sidebar`,
interface `collection-template`) are declared under `directus:extension.entries`.

## Install as a mounted extension

This is the supported path for this cycle. `docker-compose.yml` in this repository is the
complete host: Directus 12.2.0 (the floor of the supported `^12.2.0` range; 12.6.1 is also
verified), PostgreSQL 16 and Gotenberg 9.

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
| `GOTENBERG_VERSION` | Gotenberg tag, default `9` |
| `DB_DATABASE`, `DB_USER`, `DB_PASSWORD` | PostgreSQL credentials, default `directus` |
| `TZ` | Container time zone |

The Directus container mounts the build, not an image:

```yaml
volumes:
  - ./package.json:/directus/extensions/directus-extension-better-gotenberg/package.json:ro
  - ./dist:/directus/extensions/directus-extension-better-gotenberg/dist:ro
```

The folder name under `/directus/extensions/` must be the package name. Gotenberg is reached
service-to-service at `http://gotenberg:3000`; it is not published to the host.

The compose file starts Gotenberg with `--api-timeout=60s` so the engine ceiling stays above
the Directus request timeout and a slow conversion reports a useful error instead of a reset.

## Install from the Marketplace

Installing this package from the Marketplace requires `MARKETPLACE_TRUST=all`.

The default, `sandbox`, admits only sandboxed API extensions. This handler cannot be
sandboxed: a sandboxed `request` scope needs fixed URL allowlists declared at publish time,
while the Gotenberg URL is per-instance configuration stored in `pdf_settings`.

`MARKETPLACE_TRUST` is **instance-wide**. It is not trust granted to this package; it is trust
granted to every non-sandboxed extension anyone installs on that instance later. Set it
deliberately.

## Confirm the install

- `GET /extensions` lists `directus-extension-better-gotenberg` with `source: local`,
  `enabled: true`, `host: ^12.2.0` and exactly five entries: `preview` (endpoint), `initialize`
  (hook), `pdf-studio-actions` (interface), `pdf-sidebar` (layout) and `collection-template`
  (interface). There is no Flow operation entry.
- The API log shows the initialization line a few seconds after start:

  ```
  [pdf-studio] schema ready: created 3 collection(s), added 0 field(s), updated 0 field(s), updated 0 collection(s), created 7 relation(s), seeded 9 preset theme(s), skipped 0 existing collection(s)
  ```

  A second start reports `created 0 … skipped 3 existing collection(s)`: initialization is
  idempotent and never duplicates the preset themes or seeds example templates.
- `pdf_settings` has exactly one row. Set `gotenberg_url` to your service (for example
  `http://gotenberg:3000`); it is required before any generation can run.
- In each collection that needs Studio actions, an administrator must [enable PDF Studio and
  assign a template](configuration.md#enable-pdf-studio-for-a-collection). The hook does not enable
  collections or guess an assignment. Existing assignments are retained on upgrade.

## Optional Studio entries

The bundle registers the **PDF Studio actions** interface, the **PDF** collection sidebar layout
and the `collection-template` interface (`pdf-studio-collection-template`), the selector behind a
collection's **PDF Template** field. To place the item actions on a record page, add an alias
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
