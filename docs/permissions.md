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
- A template whose theme the editor cannot read fails with `PDF_STUDIO_THEME_UNAVAILABLE`
  (403). Make the theme readable or clear the template's `theme`.
- A template the editor cannot read is treated as missing: `PDF_STUDIO_INVALID_CONFIGURATION`.

Editors need **no** permission on `directus_files` or `directus_folders`: the endpoint builds
the document in memory and returns it, and never writes to Files.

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

## Not implemented yet

Blocking deletion of a theme that a template still references is an open work item (T6 of the
feature document). It is not enforced today in the data or the API path, so treat
`pdf_templates.theme` as a manual check before deleting a theme.
