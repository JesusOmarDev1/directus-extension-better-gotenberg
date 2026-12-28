# Permissions

One audience reaches PDF Studio: a signed-in user calling the HTTP endpoint directly or through
the bundle's Studio entries (the item actions interface and the collection sidebar). The template
assignment is edited in the collection configuration through Directus's item dropdown
by an administrator: Directus 12.2 requires an admin identity to update a collection's
configuration. There is no Flow operation, and nothing is written to Directus Files or Directus
Folders.

| Audience | Path | Grants |
| --- | --- | --- |
| Content editor | HTTP endpoint (`/pdf-studio/…`), item actions, collection sidebar | read on the record collection, `pdf_templates`, `pdf_themes`, and `directus_files` for the assigned template logo and the images the template prints (read-only) |
| Administrator | Collection Configuration → **PDF Template** (`Plantilla PDF`) | an admin identity: Directus 12.2 only lets an administrator update collection configuration, which saves `directus_collections.pdf_studio_template_ref` |
| Operators who manage PDF settings | `pdf_settings` | read/update for the optional sidebar PDF settings only |

## The editor path

Every user data read the endpoint makes carries the identity Directus resolved for the request:
the records, the assigned template, the theme, the template logo file, and any related items
reached through a field. The collection's template assignment and `pdf_settings` are the two
reads made as system configuration, so generation needs no editor permission on
`directus_collections`. A template's `pdf_password_field`
and `pdf_watermark` are also read as system, only after the requester has read that template. A template logo is read through Directus `AssetsService` under the
caller's accountability; there is no system or null-accountability fallback and no HTTP
`/assets` fallback.

- No accountability on the request → `PDF_STUDIO_UNIDENTIFIED_REQUEST` (401). The endpoint
  refuses rather than falling back to a system read.
- A selected id that comes back empty counts as **not readable**, not as an empty record:
  `PDF_STUDIO_RECORD_UNREADABLE` (403), and nothing is generated or returned.
- A field the template reads but the editor's permissions hide fails the generation with
  `PDF_STUDIO_FIELD_UNAVAILABLE`. A hidden field is never rendered as empty.
- A template with `pdf_password_field` needs the editor to read that record field: otherwise
  `PDF_STUDIO_RECORD_UNREADABLE` (403), also for the Studio preview dialog.
- A role needs no field permission on `pdf_templates.pdf_password_field`, `pdf_password` or `pdf_watermark`:
  both are read as system configuration once the requester has read the template.
- A template without a readable theme fails with `PDF_STUDIO_THEME_UNAVAILABLE` (403).
  Select a readable theme or grant access to the existing one.
- An absent or unreadable template assignment, or a template the editor cannot read, fails with
  one uniform `PDF_STUDIO_INVALID_CONFIGURATION` (500) message and nothing is generated. The
  assignment state is not disclosed before the assigned template is authorized, and an unreadable
  template never becomes "use another one".
- A role whose `pdf_templates` read permission lists fields must include `pdf_tagged`,
  `pdf_bookmarks`, `pdf_language` and `pdf_timezone`; a field it cannot read is treated as off or
  empty (`en-US`, UTC).
- A template logo (`pdf_templates.logo`) the editor cannot read, or that is missing, over
  512 KiB, not PNG/JPEG, or whose signature does not match its declared type, fails with
  `PDF_STUDIO_INVALID_CONFIGURATION` (500) before any record is read. Grant read on the
  `directus_files` file or select a readable PNG/JPEG file.
- The template of a collection is saved once in the collection configuration
  (`directus_collections.pdf_studio_template_ref`) and applies to every user. Content editors cannot
  change it and cannot override it through the API: `?template=<id>` is compared only after the
  assigned template is read with the caller's permissions, is accepted only when it matches the
  assignment, and any other well-formed value is refused with `PDF_STUDIO_REQUEST_INVALID` (400)
  without fetching the requested id. Malformed or repeated values are refused before any read.

A translated field (`{{ $translations.name }}`) reads the translation rows with the requester's
accountability. The role needs **read** on the translations junction collection, including its
language field and the printed fields, and on the translations field of the parent. Read on the
languages collection is not needed to generate. Item rules apply: a row the role cannot read
counts as missing, so the template's `pdf_language` row may be printed instead, or the
generation fails.

`{{label}}` and `{{badge}}` read the field's configuration through Directus `FieldsService` with
the requester's accountability, and `$t:` texts from `directus_translations` the same way. Only
the fields those markers name are read, once per request. Nothing here blocks a document: what
the role cannot read prints the stored value, without color, and the failure is logged. Roles
with app access can read both. A role without app access needs **read** on
`directus_translations` for `$t:` texts to resolve. The record field itself still needs read
permission.

`{{image}}` reads each file with the requester's accountability through Directus `AssetsService`,
so the role needs **read** on `directus_files` for every file a template prints, whether it comes
from a record field or a fixed id. Item rules on that permission apply. A file the role cannot
read fails the generation with `PDF_STUDIO_ASSET_INVALID`, the same message as for a missing
file. Read on the record field alone is not enough. The Directus "Storage Asset Transform"
project setting restricts the public `/assets` URL only and does not change how templates resize.

Editors need **no** write permission on `directus_files`, and no permission on `directus_folders`
or `directus_flows`: the endpoint builds the document in memory and returns it, never writes to
Files, and the bundle has no Flow operation. A template with a logo needs **read** on that
`directus_files` file, because the logo is read under the requester's accountability; templates
without a logo or images need no `directus_files` grant. The optional **PDF Studio actions** interface and
the **PDF** collection sidebar use the same authenticated endpoint and add no grants. The item
interface works for a saved record the user may read even if Studio disables editing; update
permission is not required. The endpoint still checks the caller's record, template, theme and
logo access. The template assignment is made by an administrator before any editor can generate
a document from that collection.
See [Item actions](item-actions.md) for setup and removal.

`pdf_templates` and `pdf_themes` are separate collections with separate policies, so a role can
read the template it needs and only read the themes it may use.

## Why no content role gets `directus_flows`

The Manual Trigger button is a Flow feature: to see and use it, a user needs read on
`directus_flows`. On Directus 12.2.0 a permission cannot be narrowed by a filter on an
unlicensed instance — `PATCH /permissions/:id` with a custom rule answers
`403 RESOURCE_RESTRICTED — custom_permission_rules_enabled is a restricted resource`. The
consequence is blunt: a role with read on `directus_flows` sees **every** flow on the instance
and can trigger **every** flow, not just the PDF one. Without that read the user gets 403 on
`GET /flows` and the Studio renders no trigger button at all.

That is why this bundle has no Flow operation and sends editors to the endpoint, the item
interface and the collection sidebar. Do not grant `directus_flows` to a content role.

## `pdf_settings`

`pdf_settings` is administrator-owned operational configuration: the Gotenberg URL, filename
prefix, batch limit, timeout, color mode and lossless optimization settings. Generation reads it
as system; callers do not need access to download. The sidebar's optional **PDF settings** section
uses the signed-in user's permissions instead: reading it requires read access and saving it
requires update access. Grant those permissions only to operators who manage these settings.

These settings configure the engine, filenames and download limits. `batch_size` must be between 1 and 100 and can only lower the hard ceiling of 100 records
per request (`MAX_BATCH_RECORDS`).

## Schema initialization

Initialization is privileged and separate from rendering. While the readiness gate is closed,
every path fails closed: the endpoint answers `503` with `PDF_STUDIO_NOT_READY`, and the item
interface and collection sidebar surface that same message.

- an administrator gets the exact conflict (collection, field, interface), because they can
  correct it;
- every other requester gets a neutral unavailable message that names no part of the schema;
- the conflict is always logged, so hiding it never loses it.

Existing operator metadata is preserved on upgrade. A collection keeps its existing note,
including an explicitly empty or null note: the seeded note applies only when the collection is
created. Managed collection labels and sort field still reconcile through a partial metadata
patch that omits the note, so Directus leaves the unmentioned value untouched. Existing field
notes and widths are preserved by the same ownership rule: seeded values apply only when the
field is created.

## Theme references and deletion

A template must reference a readable theme to generate. Saving an incomplete template remains
allowed, but generation with an empty, missing, or unreadable theme fails with
`PDF_STUDIO_THEME_UNAVAILABLE`.

The database FK from `pdf_templates.theme` to `pdf_themes.id` uses `RESTRICT` before and after
schema application: fresh creation declares it, and initialization migrates the legacy
`SET NULL` action to `RESTRICT` and verifies the result. Because Directus's PostgreSQL schema
inspector reports the delete rule but not constraint deferrability, a reported `NO ACTION` is
accepted only after one narrowly scoped, parameterized `pg_constraint` read confirms the exact
owned constraint on `pdf_templates` targeting `pdf_themes` through `theme`/`id` is
non-deferrable. A proven non-deferrable `NO ACTION` needs no DDL; a deferrable, missing or
mismatched constraint keeps schema readiness closed. Directus 12.2.0's ItemsService delete
path deletes selected keys without nullifying related fields, so deleting a referenced theme
through the data API fails and leaves the template reference intact. Unreferenced themes remain
deletable subject to the caller’s Directus permissions. The FK is the concurrency-safe guard;
it does not depend on permissions bypasses or a preflight query.

The hook adds the message layer on top of that invariant, never a replacement for it. It
registers a `pdf_themes.items.delete` filter that, before the delete reaches the database,
reads `pdf_templates` as system for any template referencing a selected theme. When one does,
the whole request is refused with `PDF_STUDIO_THEME_IN_USE` (409):

> This theme is used by one or more PDF templates, so it cannot be deleted. Select another theme
> for those templates first.

- A mixed selection is refused as a whole when any key is referenced, exactly as the FK would
  refuse it; keys nobody references delete normally on their own.
- The read is system-accountability on purpose: refusing the delete must not depend on whether
  the caller can read `pdf_templates`, and the message carries no template body or user data.
- While the readiness gate is closed, the filter refuses a non-empty delete without reading.
  Initialization has not verified the restrictive foreign key yet; an older installation may
  still have a foreign key that clears template references on delete.
- A gap the filter cannot close is intentional: a concurrent delete, raw SQL, or an internal
  path that does not emit `items.delete` meets `RESTRICT` and answers the raw database error.
  That is why `RESTRICT`, not the filter, is the invariant.

On startup, PDF Studio upgrades its exact owned `pdf_templates.theme` FK from the older `SET NULL` behavior in a transaction. The transition changes only the FK action, not template rows;
any other action, a deferrable or unverified `NO ACTION` constraint, unknown relation/constraint
state or a failed verification keeps schema readiness closed. The transition is idempotent. To
roll back the behavior, first stop generation/startup of the extension, then restore that same
FK to `SET NULL` using the database's schema tooling. Do not clear or rewrite
`pdf_templates.theme` values as part of rollback. Re-enabling the extension will restore
`RESTRICT`.
