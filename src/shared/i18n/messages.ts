/**
 * The bundle-owned message catalog (S11).
 *
 * The Directus app shares vue-i18n with app extensions, but the API process has no
 * extension-owned translation loading and no per-request locale of its own, so the
 * bundle carries its own tiny catalog instead of depending on the host:
 *
 * - two locales, `es-MX` and `en-US`;
 * - `en-US` is the fallback for an absent, unknown or partially translated locale;
 * - messages carry named parameters written as `{name}`.
 *
 * Only user-facing diagnostics live here. Internal strings — log lines, planner
 * conflict detail, engine supplied text — stay English on purpose: they are read by an
 * administrator or an engineer, not by the person who asked for a document.
 */

/** The English catalog. It is the source of truth for the set of message keys. */
const enUS = {
	'request.invalid.preview_collection': 'The preview needs a collection in the path: /pdf-studio/preview/:collection/:id.',
	'request.invalid.preview_id': 'The preview needs a record id in the path: /pdf-studio/preview/:collection/:id.',
	'request.invalid.document_collection': 'The endpoint needs a collection in the path: /pdf-studio/document/:collection/:id.',
	'request.invalid.document_ids':
		'The endpoint needs at least one record id: add it to the path (/pdf-studio/document/:collection/:id) or as a repeated or comma separated id query parameter.',
	'request.invalid.output': 'The output query parameter must be "zip" or "merged".',
	'request.invalid.template':
		'The template query parameter must be one integer template id; omit it to use the template assigned to the collection.',
	'request.invalid.lang':
		'The lang query parameter must be one language code such as es or es-MX; omit it to use the template language.',
	'request.invalid.mcp_collection': 'No collection of that name is readable by you.',
	'request.invalid.mcp_no_record': 'There is no record of that collection you can read, so the draft cannot be rendered.',
	'request.invalid.mcp_page': 'There is no such page: the document has {pages} page(s).',
	'request.invalid.mcp_topic': 'Unknown topic. Call template_guide without a topic to list them.',
	'mcp.off':
		'The PDF Studio MCP server is off. An administrator can turn on "MCP server" in PDF Studio Settings.',
	'mcp.origin':
		'The MCP server does not accept requests from this web origin.',
	'mcp.bearer':
		'The MCP server takes the access token only in the "Authorization: Bearer" header.',
	'request.invalid.mcp_content_type':
		'The MCP server takes a JSON body with "Content-Type: application/json".',
	'request.unidentified':
		'PDF Studio needs the identity of the request to read a record: send an authenticated request. Nothing was read.',
	'not_ready.neutral':
		'PDF Studio is not available on this instance yet: the document schema has not been initialized. Ask an administrator to complete the PDF Studio setup and restart Directus, then try again. Nothing was read and no document was generated.',
	'theme.unavailable.none':
		'pdf_templates.theme is empty. Select a readable theme before generating a PDF.',
	'theme.unavailable.unreadable':
		'pdf_templates.theme points at theme {id}, which was not found or is not readable with this request\'s permissions. Make the theme readable or select another theme.',
	'records.unreadable':
		'{missing} of {total} records could not be read with this request\'s permissions ({list}). A record must be readable to be generated, and nothing was generated.',
	'field.unavailable':
		'The template could not read a field of record {record} in {part}{position}: {cause}. The field may not exist on the collection, or the request\'s permissions may hide it; a hidden field is never rendered as empty.',
	'field.unrenderable_value':
		'The template could not read a field of record {record} in {part}{position}: {cause}.',
	'password.unreadable':
		'The PDF password field "{field}" of record {record} could not be read with this request\'s permissions, or it does not exist. Grant read access to that field or correct its name in the template; nothing was generated.',
	'password.empty':
		'The record {record} has no usable value in "{field}", the PDF password field of this template. Fill it with text or a number and try again; nothing was generated.',
	'password.merged':
		'This template protects each record with its own password, and one file cannot have several passwords. Download a ZIP instead; nothing was generated.',
	'template.password_unreadable':
		'The fixed PDF password of pdf_templates {id} cannot be decrypted, for example because the Directus SECRET changed. Type it again in "PDF password" and save the template; nothing was generated.',
	'remote.resource':
		'The template references a remote resource in {where}. PDF Studio does not load remote resources: send the file with the request and reference it by name, or embed it as a permitted data: image.',
	'asset.missing':
		'The template references the asset "{name}" in {where}, which this generation does not provide. Only the assets sent with the request are available inside the document.',
	'asset.invalid':
		'The template embeds an image that cannot be used: {detail} Send PNG, JPEG, GIF, WEBP or AVIF bytes instead.',
	'engine.timeout':
		'Gotenberg did not answer within {seconds} seconds while converting {label}. Raise pdf_settings.timeout_seconds or check the Gotenberg service.',
	'batch.too.large':
		'This run selected {selected} records; the limit is {maximum} per request. Reduce the selection and try again.',
	'batch.too.large.output':
		'This multi-record run converted more than {maximum} MiB of PDFs in total. Reduce the selection or split it into smaller batches and try again; nothing was delivered.',
	'batch.too.large.merged':
		'The merged PDF is larger than 64 MiB. Reduce the selection or download a ZIP instead; nothing was delivered.',
	'no.records':
		'This run has no record ids. Select one or more records and map the trigger payload into the ids option.',
	'template.empty':
		'pdf_templates.{id}.html is empty. A template needs an HTML body with the PDF Studio syntax.',
	'template.language_invalid':
		'pdf_templates.{id}.pdf_language is not a language tag. Use one such as es-MX or en-US, or leave it empty.',
	'template.timezone_invalid':
		'pdf_templates.{id}.pdf_timezone is not a time zone. Use an IANA name such as America/Mexico_City, or leave it empty.',
	'template.unrenderable':
		'The PDF Studio template "{id}" cannot be rendered: {field}{detail}{position}',
	'template.position':
		' (line {line}, column {column})',
	'template.assignment_unavailable':
		'Collection "{collection}" has no readable PDF Studio template assigned. An administrator must assign a readable template in the collection configuration (PDF Template) or check the pdf_templates permissions before anything can be rendered or downloaded.',
	'template.override_refused':
		'PDF Studio uses the template assigned to collection "{collection}"; the template query parameter "{requested}" is refused. Remove the template parameter and try again.',
	'collection.absent':
		'No collection was given: generation needs the collection the selected records belong to.',
	'settings.gotenberg_url_empty':
		'pdf_settings.gotenberg_url is empty. Set the base URL of the Gotenberg service, for example http://gotenberg:3000.',
	'settings.gotenberg_url_invalid':
		'pdf_settings.gotenberg_url is not an absolute URL: "{value}".',
	'settings.gotenberg_url_scheme':
		'pdf_settings.gotenberg_url must use http or https, not "{scheme}".',
	'settings.row_missing':
		'pdf_settings has no row. Open PDF Settings in the content module, enter the Gotenberg URL and save; no restart is needed.',
	'font.conflict':
		'Two font files are named "{name}": {first} and {second}. The document addresses a font by its file name alone, so rename one of them and run the generation again. Nothing was converted.',
	'logo.unreadable':
		'The logo assigned in pdf_templates.logo was not found or is not readable with this request\'s permissions. Select a readable PNG or JPEG file in the template logo field or check the directus_files permissions.',
	'logo.too_large':
		'The logo assigned in pdf_templates.logo is larger than {maxKiB} KiB. Use a PNG or JPEG logo within that size and try again.',
	'logo.unsupported_type':
		'pdf_templates.logo must point to a PNG or JPEG image, but the assigned file declares another type. Select a PNG or JPEG file in the template logo field.',
	'image.unreadable':
		'The image marker of record {record} ({part}, line {line}, column {column}) names a file that was not found or you may not read it. Select a file you can read, or ask for read access to directus_files.',
	'image.unprocessable':
		'Directus could not resize the image of record {record} ({part}, line {line}, column {column}). Upload a smaller copy (at most 6000 pixels a side by default) and try again.',
	'image.too_large':
		'The image of record {record} ({part}, line {line}, column {column}) is larger than {maxMiB} MiB after resizing. Give the marker a smaller width or height, or upload a smaller file.',
	'image.unsupported':
		'The file of the image marker of record {record} ({part}, line {line}, column {column}) is not a PNG, JPEG, GIF, WEBP or AVIF image. Select an image of one of those types.',
	'image.too_many_sizes':
		'The image marker of record {record} ({part}, line {line}, column {column}) asks for one file in more than {maximum} different sizes. Use fewer width and height combinations for the same file.',
	'image.total.document':
		'The images of record {record} add up to more than {maxMiB} MiB. Print fewer or smaller images.',
	'image.total.run':
		'The images of this request add up to more than {maxMiB} MiB. Select fewer records, or print fewer or smaller images.',
	'logo.invalid':
		'The logo assigned in pdf_templates.logo is not a usable PNG or JPEG image. Select a valid PNG or JPEG file in the template logo field.',
	// The engine detail is composed where the engine answer is known (status, label,
	// trace id, engine text), so the English entry passes it through untouched: the
	// sentence this bundle already ships is the English one. Only a translated locale
	// needs a frame of its own.
	'engine.busy': 'The PDF generator is busy or the document took too long. No file was generated. Try again in a moment.',
	'engine.failed': '{detail}',
	'failure.configuration.title': 'PDF Studio is not fully configured',
	'failure.configuration.staff': 'An administrator has to finish the setup before this PDF can be generated.',
	'failure.configuration.admin': 'Correct the setting this message names.',
	'failure.timeout.title': 'The conversion took too long',
	'failure.timeout.staff': 'Try again. If it keeps happening, tell your administrator.',
	'failure.timeout.admin': 'Check the Gotenberg service or raise the timeout in the PDF settings.',
	'failure.engine.title': 'The PDF engine failed',
	'failure.engine.staff': 'Try again. If it keeps happening, tell your administrator.',
	'failure.engine.admin': 'Check the Gotenberg address in the PDF settings and the service logs.',
	'failure.busy.title': 'The PDF could not be generated right now',
	'failure.busy.staff': 'Your selection is kept.',
	'failure.busy.admin': 'If it keeps happening, check the Gotenberg load, its queue size (--chromium-max-queue-size) and its time limit (--api-timeout).',
	'failure.template.title': 'This PDF could not be generated',
	'failure.template.staff': 'The template has a problem that only an administrator can fix.',
	'failure.template.admin': 'Fix what this message names in the template, its theme or its permissions.',
	'failure.access.title': 'Some records cannot be read',
	'failure.access.staff': 'No file was downloaded. Ask your administrator for access.',
	'failure.access.admin': 'No file was generated. Review the read policy of these records.',
	'failure.other.title': 'The request could not be completed',
	'failure.other.staff': 'Try again. If it keeps happening, tell your administrator.',
	'failure.other.admin': 'Try again. If it keeps happening, check the Directus log.',
	'failure.configure_collection': 'Configure collection',
	'failure.open_template': 'Open template',
	'failure.open_settings': 'Open PDF settings',
	'failure.open_policies': 'Open policies',
	'failure.download_others': 'Download the other {count}',
	'failure.report_error': 'Report Error',
	'failure.copy': 'Copy details',
	'failure.copied': 'Copied',
	'failure.copy_manually': 'Copy the selected text',
	'failure.details': 'View details',
	'failure.report.trace': 'Trace id',
	'failure.report.collection': 'Collection',
	'failure.report.records': 'Records',
	'failure.report.date': 'Date',
	'failure.report.page': 'Page',
	// Item action interface copy.
	'interface.preview': 'Preview',
	'interface.download': 'Download PDF',
	'interface.save_first': 'Save this record before using PDF Studio actions.',
	'interface.collection_disabled':
		'PDF Studio is turned off for this collection. An administrator can turn it on in the collection configuration (Collection Configuration → PDF Studio).',
	'interface.collection_unassigned':
		'This collection has no PDF Studio template assigned. An administrator must choose one in the collection configuration (PDF Template) before anything can be generated or downloaded.',
	'interface.generating_pdf': 'Generating PDF…',
	'interface.downloaded': 'PDF downloaded: {filename}',
	'interface.passes_unreadable': 'The saved optimization passes could not be read, so the PDF was optimized with all of them. An administrator can save them again in PDF settings.',
	'interface.dialog_preview_title': 'PDF preview',
	'interface.close_preview': 'Close preview',
	'interface.preview_pages': 'Page navigation',
	'interface.zoom_in': 'Zoom in',
	'interface.zoom_out': 'Zoom out',
	'interface.fit_page': 'Fit page',
	'interface.fit_width': 'Fit width',
	'interface.fit_page_short': 'Page',
	'interface.fit_width_short': 'Width',
	'interface.rotate_page': 'Rotate 90°',
	'interface.search': 'Search (Ctrl+F)',
	'interface.search_placeholder': 'Search the document',
	'interface.search_previous': 'Previous match (Shift+Enter)',
	'interface.search_next': 'Next match (Enter)',
	'interface.search_close': 'Close search (Esc)',
	'interface.search_count': '{current} of {total}',
	'interface.search_count_none': '0 results',
	'interface.search_reading': 'Reading document…',
	'interface.search_no_results': 'No matches. Try another word.',
	'interface.search_no_text': 'This PDF has no selectable text, so it cannot be searched.',
	'interface.search_failed': 'The document text could not be read. Close the search and open it again.',
	'interface.search_truncated': 'Only the first pages were searched: the document has too much text.',
	'interface.page_prev': 'Previous page',
	'interface.page_next': 'Next page',
	'interface.page_label': 'Page {page} of {count}',
	'interface.preview_render_failed': 'The PDF preview could not be rendered. Download the PDF or try again.',
	'interface.preview_generating': 'Generating preview…',
	'interface.retry': 'Retry',
	'interface.show_thumbnails': 'Show thumbnails',
	'interface.thumbnails': 'Thumbnails',
	'interface.go_to_page': 'Go to page {page}',
	'interface.preview_document': 'Document',
	'interface.preview_zoom': 'Zoom',
	'interface.preview_fit': 'Fit',
	'interface.open_new_tab': 'Open in new tab',
	'interface.preview_failed': 'Preview failed. Check that this record and its template and theme are readable, then try again.',
	'interface.download_failed': 'PDF download failed. Check that this record and its template and theme are readable, then try again.',
	'interface.generic_failed': 'PDF Studio could not complete the request. Check the Directus log for the details.',
	'interface.refresh_advisory': 'This Studio session may still be running a cached app extension after a PDF Studio update. Hard-refresh Studio (Ctrl+Shift+R, or Cmd+Shift+R on macOS) and try again.',
	// Interface metadata shown by the host when configuring a field.
	'interface.metadata.name': 'PDF Studio actions',
	'interface.metadata.description': 'Preview and download a PDF Studio document for this record.',
	// Collection sidebar layout.
	'layout.pdf.title': 'PDF Studio actions',
	'layout.pdf.hint': 'Select records in the table.',
	'layout.pdf.status_single': '1 selected · 1 PDF',
	'layout.pdf.status_many': '{count} selected · 1 merged PDF or {count} in a ZIP',
	'layout.pdf.merge': 'Merge and download PDF',
	'layout.pdf.download': 'Download PDF',
	'layout.pdf.zip': 'Download ZIP',
	'studio.language': 'Language',
	'studio.language_template': 'Template language',
	'layout.pdf.zip_hint': 'The ZIP needs two or more records.',
	'layout.pdf.failed': 'PDF Studio could not generate the document. Check the record, its template and its theme, then try again.',
	'layout.pdf.comma_key': 'A selected record has a key that contains a comma, so it cannot be downloaded with others. Download that record on its own.',
	'layout.pdf.batch_too_large': 'The selection has {count} records; PDF Studio accepts at most {maximum} per download. Reduce the selection.',
	'layout.pdf.advanced.title': 'PDF settings',
	'layout.pdf.advanced.for_all': 'For everyone',
	'layout.pdf.advanced.applies_all': 'These settings apply to all users.',
	'layout.pdf.advanced.loading': 'Loading settings…',
	'layout.pdf.advanced.unavailable': 'Settings unavailable. Ask an administrator to check your access. You can still download.',
	'layout.pdf.advanced.unavailable_short': 'Unavailable',
	'layout.pdf.advanced.color_mode': 'Color mode',
	'layout.pdf.advanced.color': 'Color',
	'layout.pdf.advanced.gray': 'Grayscale',
	'layout.pdf.advanced.cmyk': 'CMYK',
	'layout.pdf.advanced.rgb': 'RGB',
	'layout.pdf.advanced.optimize': 'Optimize the PDF',
	'layout.pdf.advanced.optimize_hint': 'Makes the file smaller without losing quality.',
	'layout.pdf.advanced.passes': 'Optimization steps',
	'layout.pdf.advanced.passes_summary': '{active} of {total}',
	'layout.pdf.advanced.pass_object_streams': 'Group internal data',
	'layout.pdf.advanced.pass_dedup': 'Remove duplicate items',
	'layout.pdf.advanced.pass_recompress_images': 'Recompress images',
	'layout.pdf.advanced.pass_compress_streams': 'Compress the content',
	'layout.pdf.advanced.pass_subset_fonts': 'Include only the characters used',
	'layout.pdf.advanced.save': 'Save',
	'layout.pdf.advanced.state_clean': 'No changes',
	'layout.pdf.advanced.state_dirty': 'Unsaved changes',
	'layout.pdf.advanced.state_saving': 'Saving…',
	'layout.pdf.advanced.state_saved': 'Saved',
	'layout.pdf.advanced.save_failed': 'PDF Studio could not save the settings. Ask an administrator to check your access, then try again.',
	'mcp_guide.metadata.name':
		'PDF Studio MCP guide',
	'mcp_guide.metadata.description':
		'How to connect an AI agent to the PDF Studio MCP server.',
	'mcp_guide.about':
		'This MCP server gives your agent the template guide, validates templates and previews them. It only reads.',
	'mcp_guide.saving':
		"To save templates the agent needs Directus's own MCP server (Settings > AI > Model Context Protocol) or a browser tool such as Playwright.",
	'mcp_guide.off':
		'The MCP server is off. Turn on "MCP server" and save.',
	'mcp_guide.token':
		'Set the DIRECTUS_URL environment variable to {url} (no trailing slash) and DIRECTUS_TOKEN to a token. For the token, create a dedicated user with read access to your collections (plus create and update on pdf_templates if the agent will save), then generate the Token field in its user profile.',
	'mcp_guide.copy':
		'Copy',
	'mcp_guide.copied':
		'Copied',
	'mcp_guide.copy_manually':
		'Could not copy. The code is selected: copy it manually.',
	'mcp_guide.docs':
		'{agent} MCP documentation',
	'mcp_guide.claude.intro':
		'Add this to .mcp.json in your project root, with the token in the DIRECTUS_TOKEN environment variable.',
	'mcp_guide.claude.check':
		'Restart Claude Code, approve the servers, run /mcp and look for "Connected".',
	'mcp_guide.cursor.intro':
		'Add this to .cursor/mcp.json in your project, with the token in the DIRECTUS_TOKEN environment variable.',
	'mcp_guide.cursor.check':
		'Restart Cursor, open Customize and check that both servers are on. Errors appear in Output > MCP Logs.',
	'mcp_guide.vscode.intro':
		'Add this to .vscode/mcp.json in your workspace, with DIRECTUS_URL set in the environment VS Code runs in. VS Code asks for the token and stores it.',
	'mcp_guide.vscode.check':
		'Run "MCP: List Servers" and check that both are running. Use a Local session: Copilot sessions do not forward prompted values.',
	'mcp_guide.codex.intro':
		'Add this to ~/.codex/config.toml, replacing ${DIRECTUS_URL} with the address (Codex does not expand it), with the token in the DIRECTUS_TOKEN environment variable.',
	'mcp_guide.codex.check':
		'Restart Codex, then run "codex mcp list" or type /mcp to see both servers.',
	'mcp_guide.pi.intro':
		'Add this to .pi/mcp.json in your project, replacing ${DIRECTUS_URL} with the address (Pi does not expand it in the URL), with the token in the DIRECTUS_TOKEN environment variable.',
	'mcp_guide.pi.check':
		'Start Pi, trust the project, and run /mcp or "pi mcp list" to see both servers connected.',
	'mcp_guide.opencode.intro':
		'Add this to opencode.jsonc in your project, with DIRECTUS_URL and DIRECTUS_TOKEN set as environment variables.',
	'mcp_guide.opencode.check':
		'Restart OpenCode, then run "opencode mcp list" and look for both servers connected.',
} as const;

/** One message key; the English catalog decides the set, so a locale cannot invent one. */
export type MessageKey = keyof typeof enUS;

/**
 * The Spanish (Mexico) catalog.
 *
 * Every message says what to change, exactly like its English counterpart, and keeps
 * the same named parameters. A detail that this bundle does not own (an engine text, a
 * renderer cause) is quoted as it arrived, so it may stay in English inside a Spanish
 * sentence.
 */
const esMX: Record<MessageKey, string> = {
	'request.invalid.preview_collection': 'La vista previa necesita una colección en la ruta: /pdf-studio/preview/:collection/:id.',
	'request.invalid.preview_id': 'La vista previa necesita un ID de registro en la ruta: /pdf-studio/preview/:collection/:id.',
	'request.invalid.document_collection': 'El endpoint necesita una colección en la ruta: /pdf-studio/document/:collection/:id.',
	'request.invalid.document_ids':
		'El endpoint necesita al menos un ID de registro: agrégalo en la ruta (/pdf-studio/document/:collection/:id) o en el parámetro de consulta id, repetido o separado por comas.',
	'request.invalid.output': 'El parámetro de consulta output debe ser "zip" o "merged".',
	'request.invalid.template':
		'El parámetro de consulta template debe ser un solo ID entero de plantilla; omítelo para usar la plantilla asignada a la colección.',
	'request.invalid.lang':
		'El parámetro de consulta lang debe ser un solo código de idioma, como es o es-MX; omítelo para usar el idioma de la plantilla.',
	'request.invalid.mcp_collection': 'Ninguna colección con ese nombre es legible para usted.',
	'request.invalid.mcp_no_record': 'No hay ningún registro de esa colección que pueda leer, así que el borrador no puede generarse.',
	'request.invalid.mcp_page': 'No existe esa página: el documento tiene {pages} página(s).',
	'request.invalid.mcp_topic': 'Tema desconocido. Llame a template_guide sin tema para listarlos.',
	'mcp.off':
		'El servidor MCP de PDF Studio está apagado. Un administrador puede activar "Servidor MCP" en Configuración PDF Studio.',
	'mcp.origin':
		'El servidor MCP no acepta solicitudes desde este origen web.',
	'mcp.bearer':
		'El servidor MCP solo admite el token de acceso en el encabezado "Authorization: Bearer".',
	'request.invalid.mcp_content_type':
		'El servidor MCP requiere un cuerpo JSON con "Content-Type: application/json".',
	'request.unidentified':
		'PDF Studio necesita la identidad de la solicitud para leer un registro: envía una solicitud autenticada. No se leyó nada.',
	'not_ready.neutral':
		'PDF Studio todavía no está disponible en esta instancia: el esquema de documentos no se ha inicializado. Pide a un administrador que complete la configuración de PDF Studio y reinicie Directus, y vuelve a intentarlo. No se leyó nada y no se generó ningún documento.',
	'theme.unavailable.none':
		'pdf_templates.theme está vacío. Selecciona un tema legible antes de generar un PDF.',
	'theme.unavailable.unreadable':
		'pdf_templates.theme apunta al tema {id}, que no se encontró o no es legible con los permisos de esta solicitud. Haz que el tema sea legible o selecciona otro tema.',
	'records.unreadable':
		'No se pudieron leer {missing} de {total} registros con los permisos de esta solicitud ({list}). Un registro debe ser legible para poder generarse, y no se generó nada.',
	'field.unavailable':
		'La plantilla no pudo leer un campo del registro {record} en {part}{position}: {cause}. Puede que el campo no exista en la colección o que los permisos de esta solicitud lo oculten; un campo oculto nunca se renderiza vacío.',
	'field.unrenderable_value':
		'La plantilla no pudo leer un campo del registro {record} en {part}{position}: {cause}.',
	'password.unreadable':
		'El campo de contraseña "{field}" del registro {record} no se pudo leer con los permisos de esta solicitud, o no existe. Da acceso de lectura a ese campo o corrige su nombre en la plantilla; no se generó nada.',
	'password.empty':
		'El registro {record} no tiene un valor utilizable en "{field}", el campo de contraseña de esta plantilla. Llénalo con texto o un número y vuelve a intentarlo; no se generó nada.',
	'password.merged':
		'Esta plantilla protege cada registro con su propia contraseña y un solo archivo no puede tener varias contraseñas. Descarga un ZIP; no se generó nada.',
	'template.password_unreadable':
		'La contraseña fija del PDF de pdf_templates {id} no se puede descifrar, por ejemplo porque cambió el SECRET de Directus. Escríbela de nuevo en «Contraseña del PDF» y guarda la plantilla; no se generó nada.',
	'remote.resource':
		'La plantilla hace referencia a un recurso remoto en {where}. PDF Studio no carga recursos remotos: envía el archivo con la solicitud y referéncialo por nombre, o incrústalo como una imagen data: permitida.',
	'asset.missing':
		'La plantilla hace referencia al recurso "{name}" en {where}, que esta generación no proporciona. Dentro del documento solo están disponibles los recursos enviados con la solicitud.',
	'asset.invalid':
		'La plantilla incrusta una imagen que no se puede usar: {detail} Envía bytes PNG, JPEG, GIF, WEBP o AVIF.',
	'engine.timeout':
		'Gotenberg no respondió en {seconds} segundos al convertir {label}. Aumenta pdf_settings.timeout_seconds o revisa el servicio de Gotenberg.',
	'batch.too.large':
		'Esta ejecución seleccionó {selected} registros; el límite es {maximum} por solicitud. Reduce la selección y vuelve a intentarlo.',
	'batch.too.large.output':
		'Esta ejecución con varios registros convirtió más de {maximum} MiB de PDF en total. Reduce la selección o divídela en lotes más pequeños y vuelve a intentarlo; no se entregó nada.',
	'batch.too.large.merged':
		'El PDF combinado supera los 64 MiB. Reduce la selección o descarga un ZIP; no se entregó nada.',
	'no.records':
		'Esta ejecución no tiene ids de registros. Selecciona uno o más registros y mapea el payload del disparador en la opción ids.',
	'template.empty':
		'pdf_templates.{id}.html está vacío. Una plantilla necesita un cuerpo HTML con la sintaxis de PDF Studio.',
	'template.language_invalid':
		'pdf_templates.{id}.pdf_language no es una etiqueta de idioma. Usa una como es-MX o en-US, o deja el campo vacío.',
	'template.timezone_invalid':
		'pdf_templates.{id}.pdf_timezone no es una zona horaria. Usa un nombre IANA como America/Mexico_City, o deja el campo vacío.',
	'template.unrenderable':
		'La plantilla de PDF Studio "{id}" no se puede renderizar: {field}{detail}{position}',
	'template.position':
		' (línea {line}, columna {column})',
	'template.assignment_unavailable':
		'La colección "{collection}" no tiene ninguna plantilla de PDF Studio legible asignada. Un administrador debe asignar una plantilla legible en la configuración de la colección (Plantilla PDF) o revisar los permisos de pdf_templates antes de poder renderizar o descargar algo.',
	'template.override_refused':
		'PDF Studio usa la plantilla asignada a la colección "{collection}"; se rechaza el parámetro template "{requested}". Quita el parámetro template y vuelve a intentarlo.',
	'collection.absent':
		'No se indicó ninguna colección: la generación necesita la colección a la que pertenecen los registros seleccionados.',
	'settings.gotenberg_url_empty':
		'pdf_settings.gotenberg_url está vacío. Define la URL base del servicio de Gotenberg, por ejemplo http://gotenberg:3000.',
	'settings.gotenberg_url_invalid':
		'pdf_settings.gotenberg_url no es una URL absoluta: "{value}".',
	'settings.gotenberg_url_scheme':
		'pdf_settings.gotenberg_url debe usar http o https, no "{scheme}".',
	'settings.row_missing':
		'pdf_settings no tiene ninguna fila. Abre Ajustes de PDF en el módulo de contenido, escribe la URL de Gotenberg y guarda; no hace falta reiniciar.',
	'font.conflict':
		'Dos archivos de fuente se llaman "{name}": {first} y {second}. El documento referencia una fuente por su nombre de archivo únicamente, así que renombra uno de ellos y vuelve a ejecutar la generación. No se convirtió nada.',
	'logo.unreadable':
		'El logo asignado en pdf_templates.logo no se encontró o no es legible con los permisos de esta solicitud. Selecciona un archivo PNG o JPEG legible en el campo de logo de la plantilla o revisa los permisos de directus_files.',
	'logo.too_large':
		'El logo asignado en pdf_templates.logo supera los {maxKiB} KiB. Usa un logo PNG o JPEG dentro de ese tamaño y vuelve a intentarlo.',
	'logo.unsupported_type':
		'pdf_templates.logo debe apuntar a una imagen PNG o JPEG, pero el archivo asignado declara otro tipo. Selecciona un archivo PNG o JPEG en el campo de logo de la plantilla.',
	'image.unreadable':
		'El marcador de imagen del registro {record} ({part}, línea {line}, columna {column}) nombra un archivo que no se encontró o que no puedes leer. Selecciona un archivo que puedas leer o pide acceso de lectura a directus_files.',
	'image.unprocessable':
		'Directus no pudo redimensionar la imagen del registro {record} ({part}, línea {line}, columna {column}). Sube una copia más pequeña (máximo 6000 píxeles por lado de forma predeterminada) y vuelve a intentarlo.',
	'image.too_large':
		'La imagen del registro {record} ({part}, línea {line}, columna {column}) supera los {maxMiB} MiB ya redimensionada. Da al marcador un width o height menor, o sube un archivo más pequeño.',
	'image.unsupported':
		'El archivo del marcador de imagen del registro {record} ({part}, línea {line}, columna {column}) no es una imagen PNG, JPEG, GIF, WEBP ni AVIF. Selecciona una imagen de uno de esos tipos.',
	'image.too_many_sizes':
		'El marcador de imagen del registro {record} ({part}, línea {line}, columna {column}) pide un mismo archivo en más de {maximum} tamaños distintos. Usa menos combinaciones de width y height para el mismo archivo.',
	'image.total.document':
		'Las imágenes del registro {record} suman más de {maxMiB} MiB. Imprime menos imágenes o más pequeñas.',
	'image.total.run':
		'Las imágenes de esta solicitud suman más de {maxMiB} MiB. Selecciona menos registros o imprime menos imágenes o más pequeñas.',
	'logo.invalid':
		'El logo asignado en pdf_templates.logo no es una imagen PNG o JPEG válida. Selecciona un archivo PNG o JPEG válido en el campo de logo de la plantilla.',
	'engine.busy': 'El generador de PDF está ocupado o el documento tardó demasiado. No se generó ningún archivo. Vuelve a intentarlo en unos momentos.',
	'engine.failed':
		'PDF Studio no pudo completar la conversión: {detail}',
	'failure.configuration.title': 'PDF Studio no está configurado por completo',
	'failure.configuration.staff': 'Un administrador tiene que terminar la configuración antes de generar este PDF.',
	'failure.configuration.admin': 'Corrige el ajuste que indica este mensaje.',
	'failure.timeout.title': 'La conversión tardó demasiado',
	'failure.timeout.staff': 'Vuelve a intentarlo. Si se repite, avisa a tu administrador.',
	'failure.timeout.admin': 'Revisa el servicio de Gotenberg o aumenta el tiempo de espera en los ajustes del PDF.',
	'failure.engine.title': 'Falló el motor de PDF',
	'failure.engine.staff': 'Vuelve a intentarlo. Si se repite, avisa a tu administrador.',
	'failure.engine.admin': 'Revisa la dirección de Gotenberg en los ajustes del PDF y los registros del servicio.',
	'failure.busy.title': 'No se pudo generar el PDF en este momento',
	'failure.busy.staff': 'Tu selección se conserva.',
	'failure.busy.admin': 'Si se repite, revisa la carga de Gotenberg, el tamaño de su cola (--chromium-max-queue-size) y su límite de tiempo (--api-timeout).',
	'failure.template.title': 'No se pudo generar este PDF',
	'failure.template.staff': 'La plantilla tiene un problema que solo un administrador puede corregir.',
	'failure.template.admin': 'Corrige lo que indica este mensaje en la plantilla, su tema o sus permisos.',
	'failure.access.title': 'Hay registros sin acceso',
	'failure.access.staff': 'No se descargó ningún archivo. Pide acceso a tu administrador.',
	'failure.access.admin': 'No se generó ningún archivo. Revisa la política de lectura de estos registros.',
	'failure.other.title': 'No se pudo completar la solicitud',
	'failure.other.staff': 'Vuelve a intentarlo. Si se repite, avisa a tu administrador.',
	'failure.other.admin': 'Vuelve a intentarlo. Si se repite, revisa el registro de Directus.',
	'failure.configure_collection': 'Configurar colección',
	'failure.open_template': 'Abrir plantilla',
	'failure.open_settings': 'Abrir ajustes',
	'failure.open_policies': 'Abrir políticas',
	'failure.download_others': 'Descargar los otros {count}',
	'failure.report_error': 'Reportar Error',
	'failure.copy': 'Copiar detalles',
	'failure.copied': 'Copiado',
	'failure.copy_manually': 'Copia el texto seleccionado',
	'failure.details': 'Ver detalles',
	'failure.report.trace': 'Id de seguimiento',
	'failure.report.collection': 'Colección',
	'failure.report.records': 'Registros',
	'failure.report.date': 'Fecha',
	'failure.report.page': 'Página',
	'interface.preview': 'Vista previa',
	'interface.download': 'Descargar PDF',
	'interface.save_first': 'Guarda este registro antes de usar las acciones de PDF Studio.',
	'interface.collection_disabled':
		'PDF Studio está desactivado para esta colección. Un administrador puede activarlo en la configuración de la colección (Configuración de Colección → PDF Studio).',
	'interface.collection_unassigned':
		'Esta colección no tiene ninguna plantilla de PDF Studio asignada. Un administrador debe elegir una en la configuración de la colección (Plantilla PDF) antes de poder generar o descargar algo.',
	'interface.generating_pdf': 'Generando PDF…',
	'interface.downloaded': 'PDF descargado: {filename}',
	'interface.passes_unreadable': 'No se pudieron leer los pasos de optimización guardados, así que el PDF se optimizó con todos. Un administrador puede volver a guardarlos en los ajustes del PDF.',
	'interface.dialog_preview_title': 'Vista previa del PDF',
	'interface.close_preview': 'Cerrar vista previa',
	'interface.preview_pages': 'Navegación de páginas',
	'interface.zoom_in': 'Acercar',
	'interface.zoom_out': 'Alejar',
	'interface.fit_page': 'Ajustar a la página',
	'interface.fit_width': 'Ajustar al ancho',
	'interface.fit_page_short': 'Página',
	'interface.fit_width_short': 'Ancho',
	'interface.rotate_page': 'Rotar 90°',
	'interface.search': 'Buscar (Ctrl+F)',
	'interface.search_placeholder': 'Buscar en el documento',
	'interface.search_previous': 'Coincidencia anterior (Mayús+Enter)',
	'interface.search_next': 'Coincidencia siguiente (Enter)',
	'interface.search_close': 'Cerrar búsqueda (Esc)',
	'interface.search_count': '{current} de {total}',
	'interface.search_count_none': '0 resultados',
	'interface.search_reading': 'Leyendo el documento…',
	'interface.search_no_results': 'No hay coincidencias. Prueba con otra palabra.',
	'interface.search_no_text': 'Este PDF no tiene texto seleccionable, así que no se puede buscar.',
	'interface.search_failed': 'No se pudo leer el texto del documento. Cierra la búsqueda y ábrela de nuevo.',
	'interface.search_truncated': 'Solo se buscó en las primeras páginas: el documento tiene demasiado texto.',
	'interface.page_prev': 'Página anterior',
	'interface.page_next': 'Página siguiente',
	'interface.page_label': 'Página {page} de {count}',
	'interface.preview_render_failed': 'No se pudo renderizar la vista previa del PDF. Descarga el PDF o vuelve a intentarlo.',
	'interface.preview_generating': 'Generando vista previa…',
	'interface.retry': 'Reintentar',
	'interface.show_thumbnails': 'Mostrar miniaturas',
	'interface.thumbnails': 'Miniaturas',
	'interface.go_to_page': 'Ir a la página {page}',
	'interface.preview_document': 'Documento',
	'interface.preview_zoom': 'Zoom',
	'interface.preview_fit': 'Ajuste',
	'interface.open_new_tab': 'Abrir en otra pestaña',
	'interface.preview_failed': 'No se pudo generar la vista previa. Revisa que este registro, su plantilla y su tema sean legibles, y vuelve a intentarlo.',
	'interface.download_failed': 'No se pudo descargar el PDF. Revisa que este registro, su plantilla y su tema sean legibles, y vuelve a intentarlo.',
	'interface.generic_failed': 'PDF Studio no pudo completar la solicitud. Revisa el registro de Directus para ver los detalles.',
	'interface.refresh_advisory': 'Es posible que esta sesión de Studio siga ejecutando una extensión en caché después de actualizar PDF Studio. Fuerza la recarga de Studio (Ctrl+Shift+R o Cmd+Shift+R en macOS) y vuelve a intentarlo.',
	// Interface metadata shown by the host when configuring a field.
	'interface.metadata.name': 'Acciones de PDF Studio',
	'interface.metadata.description': 'Obtén una vista previa y descarga un documento de PDF Studio para este registro.',
	'layout.pdf.title': 'Acciones PDF Studio',
	'layout.pdf.hint': 'Selecciona registros en la tabla.',
	'layout.pdf.status_single': '1 seleccionado · 1 PDF',
	'layout.pdf.status_many': '{count} seleccionados · 1 PDF combinado o {count} en ZIP',
	'layout.pdf.merge': 'Combinar y descargar PDF',
	'layout.pdf.download': 'Descargar PDF',
	'layout.pdf.zip': 'Descargar ZIP',
	'studio.language': 'Idioma',
	'studio.language_template': 'Idioma de la plantilla',
	'layout.pdf.zip_hint': 'El ZIP necesita dos o más registros.',
	'layout.pdf.failed': 'PDF Studio no pudo generar el documento. Revisa el registro, su plantilla y su tema, y vuelve a intentarlo.',
	'layout.pdf.comma_key': 'Un registro seleccionado tiene una clave que contiene una coma, así que no se puede descargar junto con otros. Descarga ese registro por separado.',
	'layout.pdf.batch_too_large': 'La selección tiene {count} registros; PDF Studio acepta como máximo {maximum} por descarga. Reduce la selección.',
	'layout.pdf.advanced.title': 'Ajustes del PDF',
	'layout.pdf.advanced.for_all': 'Para todos',
	'layout.pdf.advanced.applies_all': 'Estos ajustes se aplican a todos los usuarios.',
	'layout.pdf.advanced.loading': 'Cargando los ajustes…',
	'layout.pdf.advanced.unavailable': 'Ajustes no disponibles. Pide a un administrador que revise tu acceso. Puedes seguir descargando.',
	'layout.pdf.advanced.unavailable_short': 'No disponibles',
	'layout.pdf.advanced.color_mode': 'Modo de color',
	'layout.pdf.advanced.color': 'Color',
	'layout.pdf.advanced.gray': 'Grises',
	'layout.pdf.advanced.cmyk': 'CMYK',
	'layout.pdf.advanced.rgb': 'RGB',
	'layout.pdf.advanced.optimize': 'Optimizar el PDF',
	'layout.pdf.advanced.optimize_hint': 'Reduce el tamaño sin perder calidad.',
	'layout.pdf.advanced.passes': 'Pasos de optimización',
	'layout.pdf.advanced.passes_summary': '{active} de {total}',
	'layout.pdf.advanced.pass_object_streams': 'Agrupar datos internos',
	'layout.pdf.advanced.pass_dedup': 'Quitar elementos duplicados',
	'layout.pdf.advanced.pass_recompress_images': 'Recomprimir imágenes',
	'layout.pdf.advanced.pass_compress_streams': 'Comprimir el contenido',
	'layout.pdf.advanced.pass_subset_fonts': 'Incluir solo los caracteres usados',
	'layout.pdf.advanced.save': 'Guardar',
	'layout.pdf.advanced.state_clean': 'Sin cambios',
	'layout.pdf.advanced.state_dirty': 'Cambios sin guardar',
	'layout.pdf.advanced.state_saving': 'Guardando…',
	'layout.pdf.advanced.state_saved': 'Guardado',
	'layout.pdf.advanced.save_failed': 'PDF Studio no pudo guardar los ajustes. Pide a un administrador que revise tu acceso y vuelve a intentarlo.',
	'mcp_guide.metadata.name':
		'Guía MCP de PDF Studio',
	'mcp_guide.metadata.description':
		'Cómo conectar un agente de IA al servidor MCP de PDF Studio.',
	'mcp_guide.about':
		'Este servidor MCP le da a tu agente la guía de plantillas, las valida y muestra su vista previa. Solo lee.',
	'mcp_guide.saving':
		'Para guardar plantillas, el agente necesita el servidor MCP propio de Directus (Settings > AI > Model Context Protocol) o una herramienta de navegador como Playwright.',
	'mcp_guide.off':
		'El servidor MCP está apagado. Activa "Servidor MCP" y guarda.',
	'mcp_guide.token':
		'Define la variable de entorno DIRECTUS_URL con {url} (sin barra final) y DIRECTUS_TOKEN con un token. Para el token, crea un usuario dedicado con lectura en tus colecciones (más crear y actualizar en pdf_templates si va a guardar) y genera el campo Token en su perfil de usuario.',
	'mcp_guide.copy':
		'Copiar',
	'mcp_guide.copied':
		'Copiado',
	'mcp_guide.copy_manually':
		'No se pudo copiar. El código está seleccionado: cópialo a mano.',
	'mcp_guide.docs':
		'Documentación MCP de {agent}',
	'mcp_guide.claude.intro':
		'Agrega esto a .mcp.json en la raíz de tu proyecto, con el token en la variable de entorno DIRECTUS_TOKEN.',
	'mcp_guide.claude.check':
		'Reinicia Claude Code, aprueba los servidores, ejecuta /mcp y busca "Connected".',
	'mcp_guide.cursor.intro':
		'Agrega esto a .cursor/mcp.json en tu proyecto, con el token en la variable de entorno DIRECTUS_TOKEN.',
	'mcp_guide.cursor.check':
		'Reinicia Cursor, abre Customize y revisa que ambos servidores estén activos. Los errores aparecen en Output > MCP Logs.',
	'mcp_guide.vscode.intro':
		'Agrega esto a .vscode/mcp.json en tu espacio de trabajo, con DIRECTUS_URL definida en el entorno donde corre VS Code. VS Code te pide el token y lo guarda.',
	'mcp_guide.vscode.check':
		'Ejecuta "MCP: List Servers" y revisa que ambos estén en ejecución. Usa una sesión Local: las sesiones de Copilot no reenvían los valores solicitados.',
	'mcp_guide.codex.intro':
		'Agrega esto a ~/.codex/config.toml, reemplazando ${DIRECTUS_URL} por la dirección (Codex no la expande), con el token en la variable de entorno DIRECTUS_TOKEN.',
	'mcp_guide.codex.check':
		'Reinicia Codex y ejecuta "codex mcp list" o escribe /mcp para ver ambos servidores.',
	'mcp_guide.pi.intro':
		'Agrega esto a .pi/mcp.json en tu proyecto, reemplazando ${DIRECTUS_URL} por la dirección (Pi no la expande en la URL), con el token en la variable de entorno DIRECTUS_TOKEN.',
	'mcp_guide.pi.check':
		'Inicia Pi, confía en el proyecto y ejecuta /mcp o "pi mcp list" para ver ambos servidores conectados.',
	'mcp_guide.opencode.intro':
		'Agrega esto a opencode.jsonc en tu proyecto, con DIRECTUS_URL y DIRECTUS_TOKEN definidas como variables de entorno.',
	'mcp_guide.opencode.check':
		'Reinicia OpenCode, ejecuta "opencode mcp list" y busca ambos servidores conectados.',
};

export { enUS, esMX };
