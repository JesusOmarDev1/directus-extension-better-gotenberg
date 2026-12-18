import { assertPresetSeeds } from './preset-css.ts';
import type { DesiredField, DesiredRelation, DesiredSchema, ThemeSeed, TranslationSeed } from './types.ts';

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

const ES_MX = 'es-MX';
const EN_US = 'en-US';

const FIELD_TRANSLATIONS_EN: Record<string, string> = {
	ID: 'ID',
	'Fecha de creación': 'Created at',
	'Fecha de actualización': 'Updated at',
	'Creado por': 'Created by',
	'Actualizado por': 'Updated by',
	Orden: 'Sort',
	Colección: 'Collection',
	HTML: 'HTML',
	CSS: 'CSS',
	'HTML del encabezado': 'Header HTML',
	'HTML del pie': 'Footer HTML',
	Tema: 'Theme',
	Nombre: 'Name',
	'Nombre de la plantilla': 'Template name',
	Descripción: 'Description',
	'URL de Gotenberg': 'Gotenberg URL',
	'Prefijo de archivo': 'Filename prefix',
	'Tamaño de lote': 'Batch size',
	'Tiempo de espera (segundos)': 'Timeout (seconds)',
	'Modo de color': 'Color mode',
	'Optimizar PDF': 'Optimize PDF',
	'Pases de optimización': 'Optimization passes',
};

function fieldTranslation(translation: string): readonly { language: string; translation: string }[] {
	return [
		{ language: ES_MX, translation },
		{ language: EN_US, translation: FIELD_TRANSLATIONS_EN[translation] ?? translation },
	];
}

/**
 * Translation Strings ($t:) for field notes and placeholders.
 *
 * Directus does not translate a field's `note` or `options.placeholder` through
 * `meta.translations`; those strings have to be translation strings stored in
 * `directus_translations` for the languages the bundle supports. The schema uses the
 * `$t:<key>` form and initialization seeds both rows without replacing edits.
 */
const TRANSLATION_TEXT: Record<string, readonly [es: string, en: string]> = {
	'pdf_studio.collection.templates.note': [
		'Plantillas HTML que convierten registros de una colección en PDF.',
		'HTML templates that turn records from a collection into PDFs.',
	],
	'pdf_studio.collection.themes.note': [
		'Temas reutilizables por las plantillas. Nueve presets sembrados en la primera instalación.',
		'Reusable themes for templates. Nine presets are seeded on first install.',
	],
	'pdf_studio.collection.settings.note': [
		'Configuración global de PDF Studio.',
		'Global PDF Studio settings.',
	],
	'pdf_studio.field.templates.name.required_note': [
		'Nombre visible de la plantilla en los selectores y en la interfaz del elemento. Es obligatorio y no cambia el contenido del PDF.',
		'Visible template name in selectors and the item interface. Required; it does not change the PDF content.',
	],
	'pdf_studio.field.templates.name.placeholder': ['Ej. Facturas', 'e.g. Invoices'],	'pdf_studio.field.templates.collection.note': [
		'Colección cuyos registros usa esta plantilla.',
		'Collection whose records this template uses.',
	],
	'pdf_studio.field.templates.collection.placeholder': ['Ej. invoices', 'e.g. invoices'],
	'pdf_studio.field.templates.html.note': [
		'HTML de la plantilla, con la sintaxis de PDF Studio.',
		'Template HTML using the PDF Studio syntax.',
	],
	'pdf_studio.field.templates.html.placeholder': ['HTML de la plantilla', 'Template HTML'],
	'pdf_studio.field.templates.css.note': ['CSS propio de la plantilla.', 'Template-specific CSS.'],
	'pdf_studio.field.templates.css.placeholder': ['CSS de la plantilla', 'Template CSS'],
	'pdf_studio.field.templates.header_html.note': [
		'Encabezado opcional, con la misma sintaxis que el cuerpo. Vacío significa sin encabezado.',
		'Optional header using the same syntax as the body. Empty means no header.',
	],
	'pdf_studio.field.templates.header_html.placeholder': ['HTML opcional del encabezado', 'Optional header HTML'],
	'pdf_studio.field.templates.footer_html.note': [
		'Pie opcional, con la misma sintaxis que el cuerpo. Vacío significa sin pie.',
		'Optional footer using the same syntax as the body. Empty means no footer.',
	],
	'pdf_studio.field.templates.footer_html.placeholder': ['HTML opcional del pie', 'Optional footer HTML'],
	'pdf_studio.field.templates.theme.note': ['Tema aplicado a la plantilla.', 'Theme applied to the template.'],
	'pdf_studio.field.templates.theme.placeholder': ['Selecciona un tema', 'Select a theme'],
	'pdf_studio.field.themes.name.placeholder': ['Ej. Tema corporativo', 'e.g. Corporate theme'],
	'pdf_studio.field.themes.description.placeholder': [
		'Describe cuándo usar este tema',
		'Describe when to use this theme',
	],
	'pdf_studio.field.themes.css.note': ['CSS del tema.', 'Theme CSS.'],
	'pdf_studio.field.themes.css.placeholder': ['CSS del tema', 'Theme CSS'],
	'pdf_studio.field.settings.gotenberg_url.note': [
		'URL base del servicio Gotenberg, por ejemplo http://gotenberg:3000.',
		'Base URL of the Gotenberg service, for example http://gotenberg:3000.',
	],
	'pdf_studio.field.settings.gotenberg_url.placeholder': ['http://gotenberg:3000', 'http://gotenberg:3000'],
	'pdf_studio.field.settings.filename_prefix.note': [
		'Prefijo de los archivos generados.',
		'Prefix for generated filenames.',
	],
	'pdf_studio.field.settings.filename_prefix.placeholder': ['Ej. acme-', 'e.g. acme-'],
	'pdf_studio.field.settings.batch_size.note': [
		'Máximo de registros por ejecución.',
		'Maximum records per run.',
	],
	'pdf_studio.field.settings.batch_size.placeholder': ['Ej. 50', 'e.g. 50'],
	'pdf_studio.field.settings.timeout_seconds.note': [
		'Segundos que puede tardar una conversión individual en Gotenberg.',
		'Seconds a single Gotenberg conversion may take.',
	],
	'pdf_studio.field.settings.timeout_seconds.placeholder': ['30', '30'],
	'pdf_studio.field.settings.color_mode.note': [
		'Modo de color de los PDF generados. "gray" convierte todos los colores a escala de grises; "color" conserva los colores originales.',
		'Color mode of generated PDFs. "gray" converts every color to grayscale; "color" keeps the original colors.',
	],
	'pdf_studio.field.settings.optimize.note': [
		'Ejecuta la optimización sin pérdida de Gotenberg sobre cada PDF generado.',
		'Runs Gotenberg lossless optimization on every generated PDF.',
	],
	'pdf_studio.field.settings.optimize_passes.note': [
		'Pases de optimización: object_streams, dedup, recompress_images, compress_streams y subset_fonts. Un pase ausente se ejecuta; usa false para desactivarlo.',
		'Optimization passes: object_streams, dedup, recompress_images, compress_streams and subset_fonts. An absent pass runs; use false to disable it.',
	],
	// Studio renders Translation Strings through vue-i18n, whose message compiler treats
	// `{` as the start of an interpolation: a raw JSON placeholder raised a SyntaxError
	// that left the whole settings form blank (L38). vue-i18n's literal interpolation
	// ({'{'} / {'}'}) renders the braces as text.
	'pdf_studio.field.settings.optimize_passes.placeholder': ["{'{'}\"dedup\": true{'}'}", "{'{'}\"dedup\": true{'}'}"],
};

export const TRANSLATION_STRINGS: readonly TranslationSeed[] = Object.entries(TRANSLATION_TEXT).flatMap(([key, [es, en]]) => [
	{ key, language: ES_MX, value: es },
	{ key, language: EN_US, value: en },
]);

function tr(key: string): string {
	if (!(key in TRANSLATION_TEXT)) throw new Error(`missing translation seed for ${key}`);

	return `$t:${key}`;
}

/** The audit and ordering fields every owned collection carries, hidden from the form. */
function auditFields(): readonly DesiredField[] {
	return [
		{
			field: 'date_created',
			type: 'timestamp',
			interface: 'datetime',
			special: ['date-created'],
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			translations: fieldTranslation('Fecha de creación'),
		},
		{
			field: 'date_updated',
			type: 'timestamp',
			interface: 'datetime',
			special: ['date-updated'],
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			translations: fieldTranslation('Fecha de actualización'),
		},
		{
			field: 'user_created',
			type: 'uuid',
			interface: 'select-dropdown-m2o',
			special: ['user-created'],
			options: { template: '{{ first_name }} {{ last_name }}' },
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			indexed: true,
			translations: fieldTranslation('Creado por'),
		},
		{
			field: 'user_updated',
			type: 'uuid',
			interface: 'select-dropdown-m2o',
			special: ['user-updated'],
			options: { template: '{{ first_name }} {{ last_name }}' },
			readonly: true,
			hidden: true,
			searchable: false,
			nullable: true,
			indexed: true,
			translations: fieldTranslation('Actualizado por'),
		},
		{
			field: 'sort',
			type: 'integer',
			interface: 'input',
			hidden: true,
			searchable: false,
			nullable: true,
			translations: fieldTranslation('Orden'),
		},
	];
}

function userAuditRelations(collection: string): readonly DesiredRelation[] {
	return [
		{ collection, field: 'user_created', relatedCollection: 'directus_users', onDelete: 'SET NULL', onUpdate: 'NO ACTION' },
		{ collection, field: 'user_updated', relatedCollection: 'directus_users', onDelete: 'SET NULL', onUpdate: 'NO ACTION' },
	];
}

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
		note: tr('pdf_studio.collection.templates.note'),
		translations: [
			{ language: ES_MX, translation: 'Plantillas PDF', singular: 'Plantilla PDF', plural: 'Plantillas PDF' },
			{ language: EN_US, translation: 'PDF Templates', singular: 'PDF Template', plural: 'PDF Templates' },
		],
		sortField: 'sort',
		fields: [
			{
				field: 'id',
				type: 'integer',
				interface: 'input',
				primaryKey: true,
				autoIncrement: true,
				hidden: true,
				readonly: true,
				nullable: false,
				searchable: false,
				translations: fieldTranslation('ID'),
			},
			{
				field: 'name',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'label', placeholder: tr('pdf_studio.field.templates.name.placeholder') },
				required: true,
				nullable: false,
				searchable: true,
				note: tr('pdf_studio.field.templates.name.required_note'),
				translations: fieldTranslation('Nombre de la plantilla'),
			},
			{
				field: 'collection',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'folder', placeholder: tr('pdf_studio.field.templates.collection.placeholder') },
				required: true,
				nullable: false,
				indexed: true,
				note: tr('pdf_studio.field.templates.collection.note'),
				translations: fieldTranslation('Colección'),
			},
			{
				field: 'html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.html.placeholder') },
				searchable: false,
				note: tr('pdf_studio.field.templates.html.note'),
				translations: fieldTranslation('HTML'),
			},
			{
				field: 'css',
				type: 'text',
				interface: 'input-code',
				options: { language: 'css', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.css.placeholder') },
				searchable: false,
				note: tr('pdf_studio.field.templates.css.note'),
				translations: fieldTranslation('CSS'),
			},
			{
				field: 'header_html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.header_html.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.header_html.note'),
				translations: fieldTranslation('HTML del encabezado'),
			},
			{
				field: 'footer_html',
				type: 'text',
				interface: 'input-code',
				options: { language: 'html', iconRight: 'code', placeholder: tr('pdf_studio.field.templates.footer_html.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.footer_html.note'),
				translations: fieldTranslation('HTML del pie'),
			},
			{
				field: 'theme',
				type: 'integer',
				interface: 'select-dropdown-m2o',
				options: { template: '{{ name }}', iconRight: 'palette', placeholder: tr('pdf_studio.field.templates.theme.placeholder') },
				 special: ['m2o'],
				nullable: true,
				indexed: true,
				searchable: false,
				note: tr('pdf_studio.field.templates.theme.note'),
				translations: fieldTranslation('Tema'),
			},
			...auditFields(),
		],
		relations: [
			{ collection: 'pdf_templates', field: 'theme', relatedCollection: 'pdf_themes' },
			...userAuditRelations('pdf_templates'),
		],
	},
	{
		collection: 'pdf_themes',
		singleton: false,
		icon: 'palette',
		note: tr('pdf_studio.collection.themes.note'),
		translations: [
			{ language: ES_MX, translation: 'Temas PDF', singular: 'Tema PDF', plural: 'Temas PDF' },
			{ language: EN_US, translation: 'PDF Themes', singular: 'PDF Theme', plural: 'PDF Themes' },
		],
		sortField: 'sort',
		fields: [
			{
				field: 'id',
				type: 'integer',
				interface: 'input',
				primaryKey: true,
				autoIncrement: true,
				hidden: true,
				readonly: true,
				nullable: false,
				searchable: false,
				translations: fieldTranslation('ID'),
			},
			{
				field: 'name',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'label', placeholder: tr('pdf_studio.field.themes.name.placeholder') },
				required: true,
				nullable: false,
				unique: true,
				translations: fieldTranslation('Nombre'),
			},
			{
				field: 'description',
				type: 'text',
				interface: 'input-multiline',
				options: { iconRight: 'notes', placeholder: tr('pdf_studio.field.themes.description.placeholder') },
				nullable: true,
				translations: fieldTranslation('Descripción'),
			},
			{
				field: 'css',
				type: 'text',
				interface: 'input-code',
				options: { language: 'css', iconRight: 'code', placeholder: tr('pdf_studio.field.themes.css.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.themes.css.note'),
				translations: fieldTranslation('CSS'),
			},
			...auditFields(),
		],
		relations: [...userAuditRelations('pdf_themes')],
		seeds: THEME_SEEDS,
	},
	{
		collection: 'pdf_settings',
		singleton: true,
		icon: 'settings',
		note: tr('pdf_studio.collection.settings.note'),
		translations: [
			{ language: ES_MX, translation: 'Configuración PDF Studio', singular: 'Configuración PDF Studio', plural: 'Configuración PDF Studio' },
			{ language: EN_US, translation: 'PDF Studio Settings', singular: 'PDF Studio Settings', plural: 'PDF Studio Settings' },
		],
		sortField: 'sort',
		fields: [
			{
				field: 'id',
				type: 'integer',
				interface: 'input',
				primaryKey: true,
				autoIncrement: true,
				hidden: true,
				readonly: true,
				nullable: false,
				searchable: false,
				translations: fieldTranslation('ID'),
			},
			{
				field: 'gotenberg_url',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'link', placeholder: tr('pdf_studio.field.settings.gotenberg_url.placeholder') },
				required: true,
				nullable: false,
				searchable: false,
				note: tr('pdf_studio.field.settings.gotenberg_url.note'),
				translations: fieldTranslation('URL de Gotenberg'),
			},
			{
				field: 'filename_prefix',
				type: 'string',
				interface: 'input',
				options: { iconRight: 'tag', placeholder: tr('pdf_studio.field.settings.filename_prefix.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.filename_prefix.note'),
				translations: fieldTranslation('Prefijo de archivo'),
			},
			{
				field: 'batch_size',
				type: 'integer',
				interface: 'input',
				options: { iconRight: 'numbers', placeholder: tr('pdf_studio.field.settings.batch_size.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.batch_size.note'),
				translations: fieldTranslation('Tamaño de lote'),
			},
			{
				field: 'timeout_seconds',
				type: 'integer',
				interface: 'input',
				options: { iconRight: 'timer', placeholder: tr('pdf_studio.field.settings.timeout_seconds.placeholder') },
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.timeout_seconds.note'),
				translations: fieldTranslation('Tiempo de espera (segundos)'),
			},
			{
				field: 'color_mode',
				type: 'string',
				interface: 'select-radio',
				options: {
					choices: [
						{ text: 'Color', value: 'color' },
						{ text: 'Gray', value: 'gray' },
					],
				},
				defaultValue: null,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.color_mode.note'),
				translations: fieldTranslation('Modo de color'),
			},
			{
				field: 'optimize',
				type: 'boolean',
				interface: 'boolean',
				defaultValue: true,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.optimize.note'),
				translations: fieldTranslation('Optimizar PDF'),
			},
			{
				field: 'optimize_passes',
				type: 'json',
				interface: 'input-code',
				options: { language: 'json', placeholder: tr('pdf_studio.field.settings.optimize_passes.placeholder') },
				defaultValue: null,
				nullable: true,
				searchable: false,
				note: tr('pdf_studio.field.settings.optimize_passes.note'),
				translations: fieldTranslation('Pases de optimización'),
			},
			...auditFields(),
		],
		relations: [...userAuditRelations('pdf_settings')],
	},
];
