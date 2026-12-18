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
	'not_ready.neutral':
		'PDF Studio is not available on this instance yet: the document schema has not been initialized. Ask an administrator to complete the PDF Studio setup and restart Directus, then try again. Nothing was read and no document was generated.',
	'theme.unavailable.none':
		'pdf_templates.theme is empty. Select a readable theme before generating a PDF.',
	'theme.unavailable.unreadable':
		'pdf_templates.theme points at theme {id}, which was not found or is not readable with this request\'s permissions. Make the theme readable or select another theme.',
	'records.unreadable':
		'{missing} of {total} records could not be read with this request\'s permissions ({list}). A record must be readable to be generated, and nothing was generated.',
	'field.unavailable':
		'The template could not read a field of record {record}: {cause}. The field may not exist on the collection, or the request\'s permissions may hide it; a hidden field is never rendered as empty.',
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
	'no.records':
		'This run has no record ids. Select one or more records and map the trigger payload into the ids option.',
	'template.empty':
		'pdf_templates.{id}.html is empty. A template needs an HTML body with the PDF Studio syntax.',
	'template.unrenderable':
		'The PDF Studio template "{id}" cannot be rendered: {field}{detail}',
	'template.missing_for_collection':
		'No PDF Studio template is configured for collection "{collection}". Create one in pdf_templates with collection = "{collection}", or select a template when generating the document.',
	'template.ambiguous_for_collection':
		'More than one PDF Studio template is configured for collection "{collection}": {candidates} candidates were read and generation needs exactly one. Select a template with the template parameter to choose one.',
	'template.not_found_or_unreadable':
		'PDF Studio template "{id}" was not found or is not readable with this request\'s permissions. Check the template parameter or the pdf_templates permissions.',
	'template.mismatched_collection':
		'The selected PDF Studio template is bound to collection "{templateCollection}" but the records come from "{collection}".',
	'collection.absent':
		'No collection was given: generation needs the collection the selected records belong to.',
	'settings.gotenberg_url_empty':
		'pdf_settings.gotenberg_url is empty. Set the base URL of the Gotenberg service, for example http://gotenberg:3000.',
	'settings.gotenberg_url_invalid':
		'pdf_settings.gotenberg_url is not an absolute URL: "{value}".',
	'settings.gotenberg_url_scheme':
		'pdf_settings.gotenberg_url must use http or https, not "{scheme}".',
	'settings.row_missing':
		'pdf_settings has no row. Create the singleton with the Gotenberg URL, the filename prefix and the batch settings.',
	'font.conflict':
		'Two font files are named "{name}": {first} and {second}. The document addresses a font by its file name alone, so rename one of them and run the generation again. Nothing was converted.',
	// The engine detail is composed where the engine answer is known (status, label,
	// trace id, engine text), so the English entry passes it through untouched: the
	// sentence this bundle already ships is the English one. Only a translated locale
	// needs a frame of its own.
	'engine.failed': '{detail}',
	// Item action interface copy.
	'interface.preview': 'Preview',
	'interface.download': 'Download PDF',
	'interface.save_first': 'Save this record before using PDF Studio actions.',
	'interface.loading_templates': 'Loading readable templates…',
	'interface.loading_preview': 'Loading preview…',
	'interface.generating_pdf': 'Generating PDF…',
	'interface.downloaded': 'PDF downloaded: {filename}',
	'interface.dialog_preview_title': 'PDF preview',
	'interface.close_preview': 'Close preview',
	'interface.preview_toolbar': 'Preview toolbar',
	'interface.zoom_in': 'Zoom in',
	'interface.zoom_out': 'Zoom out',
	'interface.fit_page': 'Fit page',
	'interface.open_new_tab': 'Open in new tab',
	'interface.template_label': 'Template',
	'interface.choose_template': 'Choose a template',
	'interface.template_option': 'Template {id}',
	'interface.default_template_hint': 'Choosing a template saves it as this field\'s default when you have permission to change the field configuration.',
	'interface.no_templates': 'No readable PDF Studio template is configured for this collection.',
	'interface.list_incomplete': 'The readable PDF Studio templates could not be listed completely. Refine template access or contact an administrator.',
	'interface.list_failed': 'PDF Studio could not list readable templates. Check read access to pdf_templates, then try again.',
	'interface.preview_failed': 'Preview failed. Check that this record and its template and theme are readable, then try again.',
	'interface.download_failed': 'PDF download failed. Check that this record and its template and theme are readable, then try again.',
	'interface.generic_failed': 'PDF Studio could not complete the request. Check the Directus log for the details.',
	'interface.refresh_advisory': 'This Studio session may still be running a cached app extension after a PDF Studio update. Hard-refresh Studio (Ctrl+Shift+R, or Cmd+Shift+R on macOS) and try again.',
	// Interface metadata shown by the host when configuring a field.
	'interface.metadata.name': 'PDF Studio actions',
	'interface.metadata.description': 'Preview and download a PDF Studio document for this record.',
	'interface.metadata.option_default_template_name': 'Default template',
	'interface.metadata.option_default_template_placeholder': 'Template ID',
	'interface.metadata.option_default_template_note': 'Template ID used as the initial selection. Saved here when an operator picks a template while editing.',
	// Collection sidebar layout.
	'layout.pdf.title': 'PDF configuration',
	'layout.pdf.hint': 'Select one or more records in the table.',
	'layout.pdf.selected': 'Selected: {count}',
	'layout.pdf.merge': 'Merge and download PDF',
	'layout.pdf.download': 'Download PDF',
	'layout.pdf.zip': 'Download ZIP',
	'layout.pdf.zip_hint': 'Select at least two records to download a ZIP.',
	'layout.pdf.failed': 'PDF Studio could not generate the document. Check the record, its template and its theme, then try again.',
	'layout.pdf.loading_templates': 'Loading readable templates…',
	'layout.pdf.no_templates': 'No readable PDF Studio template is configured for this collection.',
	'layout.pdf.template_list_failed': 'PDF Studio could not list readable templates. Check read access to pdf_templates, then try again.',
	'layout.pdf.template_label': 'Template',
	'layout.pdf.choose_template': 'Choose a template',
	'layout.pdf.output_single': 'Output: 1 PDF.',
	'layout.pdf.output_merged': 'Merge: 1 merged PDF.',
	'layout.pdf.output_zip': 'ZIP with {count} documents.',
	'layout.pdf.batch_too_large': 'The selection has {count} records; PDF Studio accepts at most {maximum} per download. Reduce the selection.',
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
	'not_ready.neutral':
		'PDF Studio todavía no está disponible en esta instancia: el esquema de documentos no se ha inicializado. Pide a un administrador que complete la configuración de PDF Studio y reinicie Directus, y vuelve a intentarlo. No se leyó nada y no se generó ningún documento.',
	'theme.unavailable.none':
		'pdf_templates.theme está vacío. Selecciona un tema legible antes de generar un PDF.',
	'theme.unavailable.unreadable':
		'pdf_templates.theme apunta al tema {id}, que no se encontró o no es legible con los permisos de esta solicitud. Haz que el tema sea legible o selecciona otro tema.',
	'records.unreadable':
		'No se pudieron leer {missing} de {total} registros con los permisos de esta solicitud ({list}). Un registro debe ser legible para poder generarse, y no se generó nada.',
	'field.unavailable':
		'La plantilla no pudo leer un campo del registro {record}: {cause}. Puede que el campo no exista en la colección o que los permisos de esta solicitud lo oculten; un campo oculto nunca se renderiza vacío.',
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
	'no.records':
		'Esta ejecución no tiene ids de registros. Selecciona uno o más registros y mapea el payload del disparador en la opción ids.',
	'template.empty':
		'pdf_templates.{id}.html está vacío. Una plantilla necesita un cuerpo HTML con la sintaxis de PDF Studio.',
	'template.unrenderable':
		'La plantilla de PDF Studio "{id}" no se puede renderizar: {field}{detail}',
	'template.missing_for_collection':
		'No hay ninguna plantilla de PDF Studio configurada para la colección "{collection}". Crea una en pdf_templates con collection = "{collection}", o selecciona una plantilla al generar el documento.',
	'template.ambiguous_for_collection':
		'Hay más de una plantilla de PDF Studio configurada para la colección "{collection}": se leyeron {candidates} candidatas y la generación necesita exactamente una. Selecciona una plantilla con el parámetro template para elegir una.',
	'template.not_found_or_unreadable':
		'La plantilla de PDF Studio "{id}" no se encontró o no es legible con los permisos de esta solicitud. Revisa el parámetro template o los permisos de pdf_templates.',
	'template.mismatched_collection':
		'La plantilla de PDF Studio seleccionada está vinculada a la colección "{templateCollection}" pero los registros provienen de "{collection}".',
	'collection.absent':
		'No se indicó ninguna colección: la generación necesita la colección a la que pertenecen los registros seleccionados.',
	'settings.gotenberg_url_empty':
		'pdf_settings.gotenberg_url está vacío. Define la URL base del servicio de Gotenberg, por ejemplo http://gotenberg:3000.',
	'settings.gotenberg_url_invalid':
		'pdf_settings.gotenberg_url no es una URL absoluta: "{value}".',
	'settings.gotenberg_url_scheme':
		'pdf_settings.gotenberg_url debe usar http o https, no "{scheme}".',
	'settings.row_missing':
		'pdf_settings no tiene ninguna fila. Crea el singleton con la URL de Gotenberg, el prefijo de los nombres de archivo y la configuración del lote.',
	'font.conflict':
		'Dos archivos de fuente se llaman "{name}": {first} y {second}. El documento referencia una fuente por su nombre de archivo únicamente, así que renombra uno de ellos y vuelve a ejecutar la generación. No se convirtió nada.',
	'engine.failed':
		'PDF Studio no pudo completar la conversión: {detail}',
	'interface.preview': 'Vista previa',
	'interface.download': 'Descargar PDF',
	'interface.save_first': 'Guarda este registro antes de usar las acciones de PDF Studio.',
	'interface.loading_templates': 'Cargando plantillas disponibles…',
	'interface.loading_preview': 'Cargando vista previa…',
	'interface.generating_pdf': 'Generando PDF…',
	'interface.downloaded': 'PDF descargado: {filename}',
	'interface.dialog_preview_title': 'Vista previa del PDF',
	'interface.close_preview': 'Cerrar vista previa',
	'interface.preview_toolbar': 'Barra de herramientas de vista previa',
	'interface.zoom_in': 'Acercar',
	'interface.zoom_out': 'Alejar',
	'interface.fit_page': 'Ajustar a la página',
	'interface.open_new_tab': 'Abrir en otra pestaña',
	'interface.template_label': 'Plantilla',
	'interface.choose_template': 'Elige una plantilla',
	'interface.template_option': 'Plantilla {id}',
	'interface.default_template_hint': 'Elegir una plantilla la guarda como valor predeterminado de este campo cuando tienes permiso para cambiar la configuración del campo.',
	'interface.no_templates': 'No hay ninguna plantilla de PDF Studio legible configurada para esta colección.',
	'interface.list_incomplete': 'No se pudieron listar por completo las plantillas de PDF Studio legibles. Ajusta el acceso a las plantillas o contacta a un administrador.',
	'interface.list_failed': 'PDF Studio no pudo listar las plantillas legibles. Revisa el permiso de lectura en pdf_templates y vuelve a intentarlo.',
	'interface.preview_failed': 'No se pudo generar la vista previa. Revisa que este registro, su plantilla y su tema sean legibles, y vuelve a intentarlo.',
	'interface.download_failed': 'No se pudo descargar el PDF. Revisa que este registro, su plantilla y su tema sean legibles, y vuelve a intentarlo.',
	'interface.generic_failed': 'PDF Studio no pudo completar la solicitud. Revisa el registro de Directus para ver los detalles.',
	'interface.refresh_advisory': 'Es posible que esta sesión de Studio siga ejecutando una extensión en caché después de actualizar PDF Studio. Fuerza la recarga de Studio (Ctrl+Shift+R o Cmd+Shift+R en macOS) y vuelve a intentarlo.',
	// Interface metadata shown by the host when configuring a field.
	'interface.metadata.name': 'Acciones de PDF Studio',
	'interface.metadata.description': 'Obtén una vista previa y descarga un documento de PDF Studio para este registro.',
	'interface.metadata.option_default_template_name': 'Plantilla predeterminada',
	'interface.metadata.option_default_template_placeholder': 'ID de la plantilla',
	'interface.metadata.option_default_template_note': 'ID de la plantilla usado como selección inicial. Se guarda aquí cuando un operador elige una plantilla mientras edita.',
	'layout.pdf.title': 'Configuración PDF',
	'layout.pdf.hint': 'Selecciona uno o más registros en la tabla.',
	'layout.pdf.selected': 'Seleccionados: {count}',
	'layout.pdf.merge': 'Combinar y descargar PDF',
	'layout.pdf.download': 'Descargar PDF',
	'layout.pdf.zip': 'Descargar ZIP',
	'layout.pdf.zip_hint': 'Selecciona al menos dos registros para descargar un ZIP.',
	'layout.pdf.failed': 'PDF Studio no pudo generar el documento. Revisa el registro, su plantilla y su tema, y vuelve a intentarlo.',
	'layout.pdf.loading_templates': 'Cargando plantillas disponibles…',
	'layout.pdf.no_templates': 'No hay ninguna plantilla de PDF Studio legible configurada para esta colección.',
	'layout.pdf.template_list_failed': 'PDF Studio no pudo listar las plantillas legibles. Revisa el permiso de lectura en pdf_templates y vuelve a intentarlo.',
	'layout.pdf.template_label': 'Plantilla',
	'layout.pdf.choose_template': 'Elige una plantilla',
	'layout.pdf.output_single': 'Resultado: 1 PDF.',
	'layout.pdf.output_merged': 'Combinar: 1 PDF combinado.',
	'layout.pdf.output_zip': 'ZIP con {count} documentos.',
	'layout.pdf.batch_too_large': 'La selección tiene {count} registros; PDF Studio acepta como máximo {maximum} por descarga. Reduce la selección.',
};

export { enUS, esMX };
