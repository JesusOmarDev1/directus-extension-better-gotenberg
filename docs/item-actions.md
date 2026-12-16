# Item-level PDF actions

The optional PDF Studio interface adds **Preview**, **Download PDF** and, for a record that already has its linked PDF, **Regenerate** to a record page. It calls the authenticated `/pdf-studio/preview/:collection/:id` and `/pdf-studio/document/:collection/:id` endpoints; it does not use Flows or write generated files to Directus Files.

## Install the interface

Build and install the bundle as described in [Installation](installation.md). In Directus Studio, open **Settings → Data Model**, choose a target collection, then choose **Create Field → Presentation** and select **PDF Studio actions**. Use an alias field (for example, `pdf_actions`) and save the field. Repeat only for collections where the actions are wanted.

This field is presentation-only: PDF Studio does not create it, does not change stored fields or their interfaces, and never writes a value to it. To remove the actions, delete the optional alias field from the collection's Data Model. Removing it does not change records.

The interface reads the current record's collection and primary key from Studio. Actions remain available when the user can view the saved record but cannot edit it; Studio's field-editing disabled state is not an endpoint permission check. A new unsaved record (primary key `+`) keeps every action disabled and makes no request. It lists readable `pdf_templates` for that collection in pages of up to 100, never selecting an arbitrary first match. With exactly one readable template it explicitly passes that template ID to the existing endpoint. With multiple matches, choose one in the interface; the chosen ID is passed as `?template=<id>`. With none, the interface reports that no readable template is configured. The endpoint remains authoritative for template, record, and theme permissions.

Preview opens in a sandboxed frame with a restrictive Content Security Policy; scripts and active document behavior are not enabled. The preview dialog also offers **Open in new tab**, which opens the same CSP-protected HTML as a temporary blob URL in a new tab. Download streams the authenticated endpoint response as a PDF and uses its attachment filename. Temporary object URLs are revoked after the download and when the interface is destroyed.

The interface labels follow the Studio document language when it is `es-MX` or `en-US` (falling back to the browser locale). All action, dialog, status and error copy is catalogued in both locales; Portuguese or other locales fall back to English.

## Field options

The alias field has two optional settings:

| Option | Meaning |
| --- | --- |
| **Linked file field** | The record field a Flow writes the generated PDF ID into. Blank means `pdf_file`. The interface only reads it. |
| **Default template** | The template ID used as the initial selection. The interface writes it here when an operator chooses a template while editing. |

A saved default is used only while that template is still readable for the collection. With two or more readable templates and a readable default, the first action runs with the default and the picker shows it, so it can be changed per use. When the saved default is unreadable or was deleted, the picker opens unset and no document is rendered from an invisible selection; the sole-template case ignores the setting entirely because there is nothing to choose.

The default is saved through the host's own field options (`PATCH /fields/<collection>/<field>` with a `meta.options` body) and is attempted for any field that has a name, whatever Studio reports about editing the field value: the write changes field configuration, never item data, so the alias field's non-editable value state does not prevent it. The write is best effort and failures are ignored silently: a user whose role lacks the schema/field write permission it needs gets a `403` that is swallowed, keeps working, sees no error, and the interface never waits for it or reports it. Nothing else is written — no record, no Directus Files entry.

## Collection sidebar

The bundle also registers the **PDF** section in the right sidebar of the native tabular collection page. It is available for user collections (not `directus_*` collections) and uses the current table selection:

- **Combinar y descargar PDF** / **Merge and download PDF** requests `/pdf-studio/document/:collection?id=…&output=merged` and downloads one merged PDF when more than one record is selected.
- **Descargar ZIP** / **Download ZIP** requests the existing collection document route and downloads a ZIP with one PDF per selected record; it is enabled from two selected records.

Both actions are authenticated downloads that build the document in memory and write nothing to Directus Files; they follow the same record, template and theme permissions as the endpoint. With no selection the buttons stay disabled and the sidebar explains what to select. The section copy follows the same `es-MX`/`en-US` localization as the item actions, and the sidebar keeps the native tabular layout and its options/actions intact.

## Regenerate

**Regenerate** appears only when the record already carries a value in the configured linked file field, and it disappears with the other actions on an unsaved form. It calls the same `/pdf-studio/document/:collection/:id` endpoint as **Download PDF**, so the render is fresh and the result is ephemeral: it is offered for preview and download and is never linked to the record, uploaded to Directus Files or stored anywhere. Linking a generated file stays the Flow's job, exactly as in the recipe in [Usage](usage.md).

## Linked PDF details

When the item payload Studio already provides carries the expanded linked file, the interface renders its title and last-modified date beside the actions. It reads nothing else: it never calls `/files`, makes no extra permission request and shows nothing when the field is absent, unexpanded or unreadable. The date is formatted for the browser locale, limited to the locales the bundle ships (`en-US`, `es-MX`), with `en-US` as the fallback.

## After an update

If the document or preview request answers HTTP 404, the error explains that Studio may still be running a cached app extension and asks for a hard refresh (`Ctrl+Shift+R`, or `Cmd+Shift+R` on macOS) before retrying. This covers the real upgrade path, where an old packaged app extension calls routes the installed endpoint no longer serves. It does not blame the instance; a retry after the refresh is the action.

## Permissions

No new grants are required. The signed-in user needs read access to the selected record, `pdf_templates`, and the referenced `pdf_themes`, under the existing endpoint rules in [Permissions](permissions.md); update access to the record is not required. No access to Flows, Files, or `pdf_settings` is required or granted. The endpoint continues to enforce accountability; an unreadable record, template, or theme is not bypassed by the interface.

Remembering the default template is the only write the interface can attempt, and it is the host's field-configuration write. A user without the permission that write needs simply keeps it unsaved: the selection still applies to the current use, no error is shown, and no record or file is touched. 
