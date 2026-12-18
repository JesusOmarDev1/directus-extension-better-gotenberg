# Item-level PDF actions

The bundle registers two optional Studio entries that call the authenticated endpoint: the
**PDF Studio actions** interface on a record page, and the **PDF** collection sidebar. Both send
the signed-in user's identity, never use Flows, and never write to Directus Files or Directus
Folders.

## Install the interface

Build and install the bundle as described in [Installation](installation.md). In Directus Studio, open **Settings → Data Model**, choose a target collection, then choose **Create Field → Presentation** and select **PDF Studio actions**. Use an alias field (for example, `pdf_actions`) and save the field. Repeat only for collections where the actions are wanted.

This field is presentation-only: PDF Studio does not create it, does not change stored fields or their interfaces, and never writes a value to it. To remove the actions, delete the optional alias field from the collection's Data Model. Removing it does not change records.

## Preview and Download PDF

The interface adds **Preview** and **Download PDF** to a record page. It calls the authenticated `/pdf-studio/preview/:collection/:id` and `/pdf-studio/document/:collection/:id` endpoints and writes nothing to Directus Files or Directus Folders.

The interface reads the current record's collection and primary key from Studio. Actions remain available when the user can view the saved record but cannot edit it; Studio's field-editing disabled state is not an endpoint permission check. A new unsaved record (primary key `+`) keeps every action disabled and makes no request. It lists readable `pdf_templates` for that collection in pages of up to 100 with `id`, `name` and collection, displays each template by name when `name` is non-empty and falls back to `Template {id}`, and never selects an arbitrary first match. With exactly one readable template it explicitly passes that template ID to the endpoint. With multiple matches, choose one in the interface; the chosen ID is passed as `?template=<id>`. With none, the interface reports that no readable template is configured. The endpoint remains authoritative for template, record, and theme permissions.

Selecting a template while editing stores it as the field default when the user is permitted to write field configuration; when several templates are readable the interface explains this visibly beside the selector. The write is best effort and covered under [Field options](#field-options).

Preview opens in a sandboxed frame with a restrictive Content Security Policy; scripts and active document behavior are not enabled. The preview renders the template's header and footer inside the page-sized sheet (header at the top, footer at the bottom), matching the generated PDF. The dialog toolbar offers zoom in/out with the current percentage, **Fit page** to return to the fit-to-viewport scale, **Close preview** and **Open in new tab**. On phones and tablets the modal fills the viewport and the whole page sheet is scaled to fit the available area (width and height), preserving its real print proportions and staying centered; zooming in pans the stage without scrollbars at fit. The preview dialog also offers **Open in new tab**, which opens the same CSP-protected HTML as a temporary blob URL in a new tab. Download streams the authenticated endpoint response as a PDF and uses its attachment filename. Temporary object URLs are revoked after the download and when the interface is destroyed.

The interface labels follow the Studio document language when it is `es-MX` or `en-US` (falling back to the browser locale). All action, dialog, status and error copy is catalogued in both locales; Portuguese or other locales fall back to English.

## Field options

The alias field has one optional setting:

| Option | Meaning |
| --- | --- |
| **Default template** | The template ID used as the initial selection. The interface writes it here when an operator chooses a template while editing. |

A saved default is used only while that template is still readable for the collection. With two or more readable templates and a readable default, the first action runs with the default and the picker shows it, so it can be changed per use. When the saved default is unreadable or was deleted, the picker opens unset and no document is rendered from an invisible selection; the sole-template case ignores the setting entirely because there is nothing to choose.

The default is saved through the host's own field options (`PATCH /fields/<collection>/<field>` with a `meta.options` body) and is attempted for any field that has a name, whatever Studio reports about editing the field value: the write changes field configuration, never item data, so the alias field's non-editable value state does not prevent it. The write is best effort and failures are ignored silently: a user whose role lacks the schema/field write permission it needs gets a `403` that is swallowed, keeps working, sees no error, and the interface never waits for it or reports it. Nothing else is written — no record, no Directus Files entry.

## Error messages

Both the interface and the sidebar send `Directus-Locale` derived from the resolved Studio language and surface the endpoint's own localized diagnostic message (`{ errors: [{ message, extensions: { code } }] }`), including JSON bodies received as Blobs on failed downloads. A network failure or a non-JSON body keeps the localized generic message. The sidebar no longer discards the endpoint's cause behind a generic sentence.

## Collection sidebar

The bundle also registers the **PDF** section in the right sidebar of the native tabular collection page. It is available for user collections (not `directus_*` collections) and uses the current table selection:

- It fetches the collection's readable templates, shows no-template guidance when there are none, auto-selects the only readable template, and asks you to choose when several exist. Templates are listed with `id`, `name` and collection and display the name when `name` is non-empty, falling back to `Template {id}`. The chosen template is passed as `?template=<id>`, and downloads stay disabled until a template is chosen.
- The section states how many records are selected and what each action will produce:
  - **Combinar y descargar PDF** / **Merge and download PDF** requests `/pdf-studio/document/:collection?id=…&output=merged` and downloads one merged PDF for the selection.
  - **Descargar ZIP** / **Download ZIP** requests `/pdf-studio/document/:collection?id=…&output=zip` and downloads a ZIP with one PDF per selected record; it is enabled from two selected records.
- It disables downloads with an explanation when the selection exceeds the hard ceiling of 100 records (`MAX_BATCH_RECORDS`). A lower `pdf_settings.batch_size` is enforced by the endpoint; its localized `PDF_STUDIO_BATCH_TOO_LARGE` message is shown in the section.
- An always-visible **Advanced** section edits the generation settings that apply to every download: the color mode (**Color** / **Black and white**, the engine's convert-colors stage) and the lossless optimizer (`optimize`, with its five pass switches shown while it is on). Saving writes `pdf_settings` and applies to the next generation with no restart; a user without permission on `pdf_settings` sees the API refusal (403) with its message and can keep using the download actions. Values saved here persist for the whole instance; the download buttons themselves show no per-download selectors.

Both actions are authenticated downloads that build the document in memory and write nothing to Directus Files or Directus Folders; they follow the same record, template and theme permissions as the endpoint. With no selection the buttons stay disabled and the sidebar explains what to select. The section copy follows the same `es-MX`/`en-US` localization as the item actions, and the sidebar keeps the native tabular layout and its options/actions intact.

## After an update

If the document or preview request answers HTTP 404, the error explains that Studio may still be running a cached app extension and asks for a hard refresh (`Ctrl+Shift+R`, or `Cmd+Shift+R` on macOS) before retrying. This covers the real upgrade path, where an old packaged app extension calls routes the installed endpoint no longer serves. It does not blame the instance; a retry after the refresh is the action.

## Permissions

No new grants are required. The signed-in user needs read access to the selected record, `pdf_templates`, and the referenced `pdf_themes`, under the existing endpoint rules in [Permissions](permissions.md); update access to the record is not required. Saving the Advanced section needs update access to `pdf_settings` (an administrator); a user without it can still download but the panel save is refused with its message. No access to Flows, Files, or Folders is required or granted. The endpoint continues to enforce accountability; an unreadable record, template, or theme is not bypassed by the interface or the sidebar.

Remembering the default template is the only write the interface can attempt, and it is the host's field-configuration write. A user without the permission that write needs simply keeps it unsaved: the selection still applies to the current use, no error is shown, and no record or file is touched.
