import type { DesiredSchema, ThemeSeed } from './types.ts';

/**
 * The six preset themes.
 *
 * They are inserted only when `pdf_themes` is created (or is still empty), never
 * updated: an edited preset survives every restart. Each one only sets custom
 * properties, so a template that references them keeps working after an edit.
 *
 * A preset that names a delivered family does it through the variable the composed
 * `fonts.css` publishes (S13): `--font-<directory>`, for example `--font-inter` for
 * `fonts/inter/`. Every reference carries a quoted fallback family, because a bare
 * `var()` that resolves to nothing makes the whole `font-family` declaration invalid at
 * computed-value time: the text would fall back to the engine default instead of the
 * preset's stack. With the fallback the same declaration is valid whether the operator
 * ships `fonts/inter/` or not, and the family is remappable from theme CSS by declaring
 * `--font-inter` there. Serif presets keep Georgia, which the engine's Chromium carries:
 * `fonts/` ships no serif family, so a variable there would point at nothing.
 */
export const THEME_SEEDS: readonly ThemeSeed[] = [
	{
		name: 'Professional',
		description: 'Sans serif sobria, azul marino y titulares en mayúsculas.',
		css: `:root {
  --pdf-font-family: var(--font-inter, "Inter"), "Helvetica Neue", Arial, sans-serif;
  --pdf-accent: #1f3a5f;
  --pdf-heading-transform: uppercase;
  --pdf-heading-letter-spacing: 0.04em;
  --pdf-table-border: 1px solid #d5dbe3;
}`,
	},
	{
		name: 'Corporate',
		description: 'Azul corporativo, filas alternas y encabezado de tabla destacado.',
		css: `:root {
  --pdf-font-family: var(--font-open-sans, "Open Sans"), "Segoe UI", Arial, sans-serif;
  --pdf-accent: #0f62fe;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #c6d3f0;
  --pdf-table-header-background: #eaf0fb;
}`,
	},
	{
		name: 'Elegant',
		description: 'Serif editorially, acento bronce y líneas finas.',
		css: `:root {
  --pdf-font-family: Georgia, "Times New Roman", serif;
  --pdf-accent: #7a5c3e;
  --pdf-heading-transform: none;
  --pdf-heading-font-style: italic;
  --pdf-table-border: 1px solid #e4dbd0;
}`,
	},
	{
		name: 'Executive',
		description: 'Serif de alto contraste con titulares espaciados.',
		css: `:root {
  --pdf-font-family: Georgia, "Times New Roman", serif;
  --pdf-accent: #14213d;
  --pdf-heading-transform: uppercase;
  --pdf-heading-letter-spacing: 0.1em;
  --pdf-table-border: 1px solid #ccd2e0;
}`,
	},
	{
		name: 'Minimal',
		description: 'Tipografía del sistema, tinta negra y sin adornos.',
		css: `:root {
  --pdf-font-family: system-ui, -apple-system, sans-serif;
  --pdf-accent: #111111;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #e5e5e5;
}`,
	},
	{
		name: 'Modern',
		description: 'Sans geométrica, acento violeta y titulares en minúsculas.',
		css: `:root {
  --pdf-font-family: var(--font-inter, "Inter"), system-ui, sans-serif;
  --pdf-accent: #5b21b6;
  --pdf-heading-transform: lowercase;
  --pdf-heading-letter-spacing: 0.01em;
  --pdf-table-border: 1px solid #ddd6fe;
}`,
	},
];

/**
 * The schema S3 requires, and nothing more.
 *
 * Three collections, named fields only, one relation (`pdf_templates.theme` →
 * `pdf_themes`), no approval workflow, no per-user settings, no history collection.
 * A field the bundle needs later is a deliberate change to this constant, not a
 * silent extension of it.
 */
export const PDF_STUDIO_SCHEMA: DesiredSchema = [
	{
		collection: 'pdf_templates',
		singleton: false,
		icon: 'description',
		note: 'Plantillas HTML que convierten registros de una colección en PDF.',
		fields: [
			{ field: 'id', type: 'integer', interface: 'input', primaryKey: true, autoIncrement: true, hidden: true, readonly: true, nullable: false },
			{
				field: 'collection',
				type: 'string',
				interface: 'input',
				required: true,
				nullable: false,
				note: 'Colección cuyos registros usa esta plantilla.',
			},
			{
				field: 'html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html' },
				note: 'HTML de la plantilla, con la sintaxis de PDF Studio.',
			},
			{
				field: 'css',
				type: 'text',
				interface: 'input-code',
				options: { language: 'css' },
				note: 'CSS propio de la plantilla.',
			},
			{
				field: 'header_html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html' },
				nullable: true,
				note: 'Encabezado opcional, con la misma sintaxis que el cuerpo. Vacío significa sin encabezado.',
			},
			{
				field: 'footer_html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html' },
				nullable: true,
				note: 'Pie opcional, con la misma sintaxis que el cuerpo. Vacío significa sin pie.',
			},
			{
				field: 'theme',
				type: 'integer',
				interface: 'select-dropdown-m2o',
				options: { template: '{{ name }}' },
				special: ['m2o'],
				note: 'Tema aplicado a la plantilla.',
			},
		],
		relations: [{ collection: 'pdf_templates', field: 'theme', relatedCollection: 'pdf_themes' }],
	},
	{
		collection: 'pdf_themes',
		singleton: false,
		icon: 'palette',
		note: 'Temas reutilizables por las plantillas. Seis presets sembrados en la primera instalación.',
		fields: [
			{ field: 'id', type: 'integer', interface: 'input', primaryKey: true, autoIncrement: true, hidden: true, readonly: true, nullable: false },
			{ field: 'name', type: 'string', interface: 'input', required: true, nullable: false },
			{ field: 'description', type: 'text', interface: 'input-multiline' },
			{
				field: 'css',
				type: 'text',
				interface: 'input-code',
				options: { language: 'css' },
				note: 'CSS del tema.',
			},
			{ field: 'date_created', type: 'timestamp', interface: 'datetime', special: ['date-created'], readonly: true },
			{ field: 'date_updated', type: 'timestamp', interface: 'datetime', special: ['date-updated'], readonly: true },
		],
		seeds: THEME_SEEDS,
	},
	{
		collection: 'pdf_settings',
		singleton: true,
		icon: 'settings',
		note: 'Configuración global de PDF Studio.',
		fields: [
			{ field: 'id', type: 'integer', interface: 'input', primaryKey: true, autoIncrement: true, hidden: true, readonly: true, nullable: false },
			{
				field: 'gotenberg_url',
				type: 'string',
				interface: 'input',
				required: true,
				nullable: false,
				note: 'URL base del servicio Gotenberg, por ejemplo http://gotenberg:3000.',
			},
			{
				field: 'filename_prefix',
				type: 'string',
				interface: 'input',
				note: 'Prefijo de los archivos generados.',
			},
			{
				field: 'batch_size',
				type: 'integer',
				interface: 'input',
				note: 'Máximo de registros por ejecución.',
			},
			{
				field: 'timeout_seconds',
				type: 'integer',
				interface: 'input',
				note: 'Segundos que puede tardar una conversión individual en Gotenberg.',
			},
		],
	},
];
