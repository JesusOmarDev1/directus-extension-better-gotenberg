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
		'{missing} of {total} records could not be read with this request\'s permissions ({list}). A record must be readable to be generated, and nothing was uploaded.',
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
		'This run selected {selected} records and pdf_settings.batch_size allows {maximum}. Reduce the selection or raise the batch size.',
	'no.records':
		'This run has no record ids. Select one or more records and map the trigger payload into the ids option.',
	'upload.failed':
		'The generated documents could not be stored in Directus Files: {cause}. Check the create permission on directus_files and directus_folders for the triggering user.',
	'template.empty':
		'pdf_templates.{id}.html is empty. A template needs an HTML body with the PDF Studio syntax.',
	'template.unrenderable':
		'The PDF Studio template "{id}" cannot be rendered: {field}{detail}',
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
		'No se pudieron leer {missing} de {total} registros con los permisos de esta solicitud ({list}). Un registro debe ser legible para poder generarse, y no se subió nada.',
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
		'Esta ejecución seleccionó {selected} registros y pdf_settings.batch_size permite {maximum}. Reduce la selección o aumenta el tamaño del lote.',
	'no.records':
		'Esta ejecución no tiene ids de registros. Selecciona uno o más registros y mapea el payload del disparador en la opción ids.',
	'upload.failed':
		'Los documentos generados no se pudieron guardar en Directus Files: {cause}. Revisa el permiso de creación en directus_files y directus_folders para el usuario que disparó la ejecución.',
	'template.empty':
		'pdf_templates.{id}.html está vacío. Una plantilla necesita un cuerpo HTML con la sintaxis de PDF Studio.',
	'template.unrenderable':
		'La plantilla de PDF Studio "{id}" no se puede renderizar: {field}{detail}',
};

export { enUS, esMX };
