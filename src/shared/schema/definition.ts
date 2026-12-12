import { assertPresetSeeds } from './preset-css.ts';
import type { DesiredSchema, ThemeSeed } from './types.ts';

/**
 * The nine preset themes, matched to the families `fonts/` ships.
 *
 * They are inserted only when `pdf_themes` is created (or is still empty), never
 * updated: an edited preset survives every restart. One preset per delivered family, so
 * no preset depends on a font this bundle does not ship: Inter serves Professional,
 * Modern and Software, Lato serves Editorial and Executive, and the other six families
 * carry one preset each.
 *
 * A preset names a delivered family through the variable the composed `fonts.css`
 * publishes (S13): `--font-<directory>`, for example `--font-inter` for `fonts/inter/`.
 * Every reference carries a quoted fallback family, because a bare `var()` that resolves
 * to nothing makes the whole `font-family` declaration invalid at computed-value time:
 * the text would fall back to the engine default instead of the preset's stack. With the
 * fallback the same declaration is valid whether the operator ships `fonts/inter/` or
 * not, and the family is remappable from theme CSS by declaring `--font-inter` there.
 *
 * A preset sets `:root` custom properties plus the element rules the character needs
 * (`h1`… `h6`, `th`, `pre`/`code`, `table`). `assertPresetSeeds` refuses anything outside
 * that contract — `!important`, `@page`, an id, a class the bundle does not own — at
 * module load, so a bad seed cannot ship.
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
		name: 'Welcoming',
		description: 'Roboto, verde cálido y filas amplias para un tono cercano.',
		css: `:root {
  --pdf-font-family: var(--font-roboto, "Roboto"), "Helvetica Neue", Arial, sans-serif;
  --pdf-accent: #15803d;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #d1e7dd;
}
td, th { padding: 9pt 10pt; }`,
	},
	{
		name: 'Playful',
		description: 'Poppins geométrica, titulares en negrita y ámbar cálido.',
		css: `:root {
  --pdf-font-family: var(--font-poppins, "Poppins"), "Trebuchet MS", sans-serif;
  --pdf-accent: #b45309;
  --pdf-heading-transform: none;
  --pdf-heading-letter-spacing: -0.01em;
  --pdf-table-border: 1px solid #fcd9a8;
}
h1, h2, h3, h4, h5, h6 { font-weight: 700; }
table { border-collapse: separate; border-spacing: 0; border-radius: 10px; overflow: hidden; }`,
	},
	{
		name: 'Editorial',
		description: 'Lato humanista, bronce y líneas finas con titulares en cursiva.',
		css: `:root {
  --pdf-font-family: var(--font-lato, "Lato"), Georgia, "Times New Roman", serif;
  --pdf-accent: #7a5c3e;
  --pdf-heading-transform: none;
  --pdf-heading-font-style: italic;
  --pdf-table-border: 1px solid #e4dbd0;
}
h1, h2, h3 { font-style: italic; }`,
	},
	{
		name: 'Executive',
		description: 'Lato Black, azul marino profundo y titulares espaciados en mayúsculas.',
		css: `:root {
  --pdf-font-family: var(--font-lato, "Lato"), "Helvetica Neue", Arial, sans-serif;
  --pdf-accent: #14213d;
  --pdf-heading-transform: uppercase;
  --pdf-heading-letter-spacing: 0.1em;
  --pdf-table-border: 1px solid #ccd2e0;
}
h1, h2, h3, h4, h5, h6 { font-weight: 900; }`,
	},
	{
		name: 'Technical',
		description: 'Geist y Geist Mono, pizarra fría y bordes de un solo trazo para listas densas.',
		css: `:root {
  --pdf-font-family: var(--font-geist, "Geist"), system-ui, sans-serif;
  --pdf-accent: #334155;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #e2e8f0;
}
table { border-collapse: collapse; font-size: 9.5pt; }
th {
  font-family: var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  text-align: left;
}
td, th { padding: 2.5pt 5pt; }
code { font-family: var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace; }`,
	},
	{
		name: 'Software',
		description: 'Inter con bloques de código en JetBrains Mono y acento verde azulado.',
		css: `:root {
  --pdf-font-family: var(--font-inter, "Inter"), system-ui, sans-serif;
  --pdf-accent: #0f766e;
  --pdf-heading-transform: none;
  --pdf-table-border: 1px solid #ccfbf1;
}
pre, code {
  font-family: var(--font-jetbrains-mono, "JetBrains Mono"), monospace;
  background: #0f172a;
  color: #e2e8f0;
  padding: 0.4em;
  border-radius: 4px;
}
pre { overflow-x: auto; }
/* A numeric cell that should align with its neighbours: <td class="num">. \`.num\` is the
   template's own class, so this preset leaves it alone -- add td.num { text-align: right; }
   to template.css. */`,
	},
];

assertPresetSeeds(THEME_SEEDS);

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
		note: 'Temas reutilizables por las plantillas. Nueve presets sembrados en la primera instalación.',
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
