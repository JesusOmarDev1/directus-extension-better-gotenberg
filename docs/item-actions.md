# Item-level PDF actions

The bundle registers two optional Studio entries that call the authenticated endpoint: the
**PDF Studio actions** interface on a record page, and the **PDF** collection sidebar. Both send
the signed-in user's identity, never use Flows, and never write to Directus Files or Directus
Folders. A third interface, `collection-template`, assigns the collection's template from its
configuration instead of calling the endpoint; see [Assigning a template](#assigning-a-template).

## Install the interface

Build and install the bundle as described in [Installation](installation.md). In Directus Studio, open **Settings → Data Model**, choose a target collection, then choose **Create Field → Presentation** and select **PDF Studio actions**. Use an alias field (for example, `pdf_actions`) and save the field. Repeat only for collections where the actions are wanted.

This field is presentation-only: PDF Studio does not create it, does not change stored fields or their interfaces, and never writes a value to it. To remove the actions, delete the optional alias field from the collection's Data Model. Removing it does not change records.

## Preview and Download PDF

The interface adds **Preview** and **Download PDF** to a record page. Both request the generated PDF from the authenticated `/pdf-studio/document/:collection/:id` endpoint and write nothing to Directus Files or Directus Folders. Both are Directus buttons with a leading icon, and the two variants keep them visually distinct: **Preview** is the filled primary button and **Download PDF** is outlined. The public HTML preview route (`/pdf-studio/preview/:collection/:id`) stays available to API clients; the Studio dialog no longer embeds that HTML.

The interface reads the current record's collection and primary key from Studio. Actions remain available when the user can view the saved record but cannot edit it; Studio's field-editing disabled state is not an endpoint permission check. The interface also reads the collection's own configuration from Studio: both actions stay disabled with a localized explanation unless an administrator turned PDF Studio on for that collection (`directus_collections.pdf_studio_enabled`, off by default) and the collection has a valid template assignment. The toggle is a Studio-only switch — the endpoint never reads it — so no request is made while the actions are withheld and the API keeps its current behavior. A new unsaved record (primary key `+`) keeps every action disabled and makes no request. There is no template picker: both actions request the record without a template query, so the server applies the template assigned to the collection in its configuration (see [Assigning a template](#assigning-a-template)) for every user. If a saved ID points to a missing or unreadable template, the endpoint returns a localized diagnostic and generates nothing. The endpoint remains authoritative for record, template, theme and optional logo permissions.

**Preview** renders the generated PDF in the dialog with PDF.js: one canvas for the active page plus a selectable text layer, with the worker bundled locally so no CDN or Content Security Policy change is needed. The toolbar offers individual page navigation (previous, next and the current page of the total), zoom out/in with the current percentage, **Fit page** and **Fit width**, **Rotate 90°**, **Download PDF** and **Open in new tab**. **Close preview** sits beside the title in the dialog header and appears as an icon on phones. Zooming or rotating re-renders the page at the new scale instead of stretching a bitmap, and the text stays selectable through the overlay. **Download PDF** and **Open in new tab** reuse the same generated blob and the endpoint's attachment filename, so no second request is made; the temporary object URL is revoked when the dialog closes and when the interface is destroyed. Closing, quickly reopening or leaving the record closes the preview and destroys the active renderer, and a late render never paints over a newer page or a closed dialog. On phones the dialog fills the viewport and only what is needed to read the PDF stays in the toolbar (page navigation, zoom, **Fit width** and the **More actions** toggle); **Fit page**, **Rotate 90°**, **Download PDF** and **Open in new tab** live in a collapsible drawer that floats over the right side of the page behind a local Directus overlay, so opening or closing it never changes the stage size, fit percentage or scroll position and the page stays visible beside it while you rotate. The drawer stays open across its actions, so repeated rotations, fit, download or the new tab need no reopen; it starts collapsed on every open, stores nothing, and closes on the overlay outside it, on Escape, or on the **More actions** toggle, returning focus to the toggle. Wider viewports keep those actions inline in the toolbar, and the stage scrolls and pans the page when it is zoomed past the viewport. Download streams the authenticated endpoint response as a PDF and uses its attachment filename. Temporary object URLs are revoked after the download and when the interface is destroyed. If the record changes or the interface unmounts while a preview or download request is still in flight, the late result or failure is ignored and cannot reset the busy state of a newer request.

The interface labels follow the Studio document language when it is `es-MX` or `en-US` (falling back to the browser locale). All action, dialog, status and error copy is catalogued in both locales; Portuguese or other locales fall back to English.

## Assigning a template

The record interface has no field options. An administrator enables PDF Studio and assigns a
readable template in [the collection's configuration](configuration.md#enable-pdf-studio-for-a-collection).
Use the native menu next to **PDF Template** to edit, copy or paste the raw template ID, and save
with **Save** (`Guardar`). The assignment applies to all users, subject to [permissions](permissions.md).

## Error messages

Both the interface and the sidebar send `Directus-Locale` derived from the resolved Studio language and surface the endpoint's own localized diagnostic message (`{ errors: [{ message, extensions: { code } }] }`), including JSON bodies received as Blobs on failed downloads. A network failure or a non-JSON body keeps the localized generic message. The sidebar no longer discards the endpoint's cause behind a generic sentence.

## Collection sidebar

The bundle also registers the **PDF** section in the right sidebar of the native tabular collection page. It is available for user collections (not `directus_*` collections) and uses the current table selection:

- It shows no template selector and sends no template query: both actions use the template assigned to the collection in its configuration, and a saved ID that points to a missing or unreadable template produces the endpoint's localized message.
- It disables merge and ZIP with a localized explanation while the collection is turned off (`directus_collections.pdf_studio_enabled`) or has no valid template assignment. The section itself stays visible so its **Advanced** settings remain reachable, and nothing is requested while the actions are withheld.
- The section states how many records are selected and what each action will produce:
  - **Combinar y descargar PDF** / **Merge and download PDF** requests `/pdf-studio/document/:collection?id=…&output=merged` and downloads one merged PDF for the selection.
  - **Descargar ZIP** / **Download ZIP** requests `/pdf-studio/document/:collection?id=…&output=zip` and downloads a ZIP with one PDF per selected record; it is enabled from two selected records.
- It disables downloads with an explanation when the selection exceeds the hard ceiling of 100 records (`MAX_BATCH_RECORDS`). A lower `pdf_settings.batch_size` is enforced by the endpoint; its localized `PDF_STUDIO_BATCH_TOO_LARGE` message is shown in the section.
- An always-visible **Advanced** section edits the generation settings that apply to every download: the color mode (**Color** / **White/Black** (`Blanco/Negro`), the engine's convert-colors stage) and the lossless optimizer (`optimize`, with its five pass switches shown while it is on). Saving writes only the settings changed in the panel to `pdf_settings` and applies to the next generation with no restart; columns left untouched keep their stored values, and a failed first load can be retried by closing and reopening **Advanced**. A user without permission on `pdf_settings` sees the API refusal (403) with its message and can keep using the download actions. Values saved here persist for the whole instance; the download buttons themselves show no per-download selectors. The panel is not gated on the collection toggle.

Both actions are authenticated downloads that build the document in memory and write nothing to Directus Files or Directus Folders; they follow the same [permissions](permissions.md) as the item actions. A collection or selection change or unmount while a download is in flight ignores its late result or failure and never resets a newer request's busy state. With no selection the buttons stay disabled and the sidebar explains what to select. The section copy follows the same `es-MX`/`en-US` localization as the item actions, and the sidebar keeps the native tabular layout and its options/actions intact.

## After an update

If the document or preview request answers HTTP 404, the error explains that Studio may still be running a cached app extension and asks for a hard refresh (`Ctrl+Shift+R`, or `Cmd+Shift+R` on macOS) before retrying. This covers the real upgrade path, where an old packaged app extension calls routes the installed endpoint no longer serves. It does not blame the instance; a retry after the refresh is the action.

## Permissions

The signed-in user needs read access to the selected records, the assigned template and its theme. If the template has a [logo](configuration.md#template-logo), the user also needs read access to that file. Downloading does not require record updates, Flows, access to Directus Folders, or write access to Directus Files. The optional **Advanced** panel needs read access to `pdf_settings` and update access to save. See [Permissions](permissions.md).

The interface and the sidebar write nothing: they request documents and show the endpoint's answer. The template assignment lives in the collection configuration, so changing it needs an administrator (admin-only on Directus 12.2). A content editor needs read access to the assigned `pdf_templates` row and cannot override the assignment through the API: a `?template=` value that does not match it is refused with `PDF_STUDIO_REQUEST_INVALID` (400).
