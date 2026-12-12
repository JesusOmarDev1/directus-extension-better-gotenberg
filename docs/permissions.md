# Permissions

Two audiences reach PDF Studio, and they need different grants.

| Audience | Path | Grants |
| --- | --- | --- |
| Content editor | HTTP endpoint (`/pdf-studio/…`) | read on the record collection, `pdf_templates`, `pdf_themes` |
| Administrator / automation | Flow with the `PDF Studio: generate` operation | the same reads for the triggering user, plus create on `directus_files` and `directus_folders` |
| Nobody | `pdf_settings` | never granted — generation reads it as system |

## The editor path

Every read the endpoint makes carries the identity Directus resolved for the request:
the records, the template, the theme, and any related items reached through a field.

- No accountability on the request → `PDF_STUDIO_UNIDENTIFIED_REQUEST` (401). The endpoint
  refuses rather than falling back to a system read.
- A selected id that comes back empty counts as **not readable**, not as an empty record:
  `PDF_STUDIO_RECORD_UNREADABLE` (403), and nothing is generated or uploaded.
- A field the template reads but the editor's permissions hide fails the generation with
  `PDF_STUDIO_FIELD_UNAVAILABLE`. A hidden field is never rendered as empty.
- A template without a readable theme fails with `PDF_STUDIO_THEME_UNAVAILABLE` (403).
  Select a readable theme or grant access to the existing one.
- A template the editor cannot read is treated as missing: `PDF_STUDIO_INVALID_CONFIGURATION`.

Editors need **no** permission on `directus_files` or `directus_folders`: the endpoint builds
the document in memory and returns it, and never writes to Files. The optional PDF Studio
alias presentation interface uses the same authenticated endpoint and adds no grants. It
works for a saved record the user may read even if Studio disables editing; update permission
is not required. The endpoint still checks the caller's record, template, and theme access.
See [Item actions](item-actions.md) for setup and removal.

`pdf_templates` and `pdf_themes` are separate collections with separate policies, so a role can
read the template it needs and only read the themes it may use.

## The Flow path

A Flow triggered from the collection page runs as the triggering user. That identity is used
for every read **and** for the upload:

- Read on the record collection, `pdf_templates` and `pdf_themes`, exactly as for the endpoint.
- Create on `directus_files` and `directus_folders`. The operation creates the bundle's
  `PDF Studio` folder (once) and one `run-<timestamp>` folder per run, then stores one file
  inside it. Without those two permissions the run fails with `PDF_STUDIO_UPLOAD_FAILED` after
  the conversion succeeded, and the run folder may be left behind, empty.

The operation never replaces the trigger's identity: an administrative run keeps its own
accountability, and a non-admin trigger keeps its own for every user data read.

## Why no content role gets `directus_flows`

The Manual Trigger button is a Flow feature: to see and use it, a user needs read on
`directus_flows`. On Directus 12.2.0 a permission cannot be narrowed by a filter on an
unlicensed instance — `PATCH /permissions/:id` with a custom rule answers
`403 RESOURCE_RESTRICTED — custom_permission_rules_enabled is a restricted resource`. The
consequence is blunt: a role with read on `directus_flows` sees **every** flow on the instance
and can trigger **every** flow, not just the PDF one. Without that read the user gets 403 on
`GET /flows` and the Studio renders no trigger button at all.

That is why this bundle sends editors to the endpoint and keeps Flows for administrators and
automation. Do not grant `directus_flows` to a content role to get the button.

## `pdf_settings`

`pdf_settings` is administrator-owned operational configuration: the Gotenberg URL, filename
prefix, batch cap and timeout. Generation reads it as system in both paths. This is deliberate:

- editors are not granted it, and do not need it;
- a Flow triggered by a content user works without granting that user read on it.

The values are used only to call the engine and to build a filename; no diagnostic includes
them.

## Schema initialization

Initialization is privileged and separate from rendering. While the readiness gate is closed,
both paths fail closed:

- an administrator gets the exact conflict (collection, field, interface), because they can
  correct it;
- every other requester gets a neutral unavailable message that names no part of the schema;
- the conflict is always logged, so hiding it never loses it.

## Theme references and deletion

A template must reference a readable theme to generate. Saving an incomplete template remains
allowed, but generation with an empty, missing, or unreadable theme fails with
`PDF_STUDIO_THEME_UNAVAILABLE`.

The database FK from `pdf_templates.theme` to `pdf_themes.id` uses `RESTRICT` (or the equivalent
non-deferred `NO ACTION`). Directus 12.2.0's ItemsService delete path deletes selected keys
without nullifying related fields, so deleting a referenced theme through the data API fails
and leaves the template reference intact. Unreferenced themes remain deletable subject to the
caller’s Directus permissions. The FK is the concurrency-safe guard; it does not depend on
permissions bypasses or a preflight query.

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
- While the readiness gate is closed the filter reads nothing and lets the delete through,
  because initialization has not vouched for the collections yet. The FK still refuses it.
- A gap the filter cannot close is intentional: a concurrent delete, raw SQL, or an internal
  path that does not emit `items.delete` meets `RESTRICT` and answers the raw database error.
  That is why `RESTRICT`, not the filter, is the invariant.

On startup, PDF Studio upgrades its exact owned `pdf_templates.theme` FK from the older `SET NULL` behavior in a transaction. The transition changes only the FK action, not template rows;
unknown relation/constraint state or a failed verification keeps schema readiness closed. The
transition is idempotent. To roll back the behavior, first stop generation/startup of the
extension, then restore that same FK to `SET NULL` using the database's schema tooling. Do not
clear or rewrite `pdf_templates.theme` values as part of rollback. Re-enabling the extension
will restore `RESTRICT`.
