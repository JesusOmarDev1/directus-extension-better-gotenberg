/**
 * Declarative description of the collections the PDF generator owns.
 *
 * One source of truth: the installer creates what this describes and the
 * readiness check compares the live schema against it. Declared values are the
 * contract; anything a field does not declare (`nullable`, `defaultValue`,
 * `interface`, ...) is the database's business and is never compared.
 */

export type Labels = { 'en-US': string; 'es-MX': string };

export type RelationSpec = {
	collection: string;
	field: string;
	on_delete: 'RESTRICT';
};

export type FieldSpec = {
	field: string;
	type: string;
	labels: Labels;
	primaryKey?: boolean;
	special?: string[];
	interface?: string;
	options?: Record<string, unknown> & { language?: 'css' | 'json' };
	nullable?: boolean;
	defaultValue?: string | number;
	hidden?: boolean;
	readonly?: boolean;
	relation?: RelationSpec;
};

export type CollectionSpec = {
	collection: string;
	singleton: boolean;
	/** Native Directus archive semantics: the field and the two values it moves between. */
	archive?: { field: string; value: string; unarchive: string };
	labels: Labels;
	fields: FieldSpec[];
};

export type PresetSpec = {
	/** Stable identity: the seeded record's primary key, so renames and archives never re-seed. */
	key: string;
	id: string;
	name: string;
	description: string;
	css: string;
};

const labels = (en: string, es: string): Labels => ({ 'en-US': en, 'es-MX': es });

const auditFields = (): FieldSpec[] => [
	{ field: 'user_created', type: 'uuid', special: ['user-created'], hidden: true, readonly: true, labels: labels('Created by', 'Creado por') },
	{ field: 'date_created', type: 'timestamp', special: ['date-created'], hidden: true, readonly: true, labels: labels('Created at', 'Creado el') },
	{ field: 'user_updated', type: 'uuid', special: ['user-updated'], hidden: true, readonly: true, labels: labels('Updated by', 'Actualizado por') },
	{ field: 'date_updated', type: 'timestamp', special: ['date-updated'], hidden: true, readonly: true, labels: labels('Updated at', 'Actualizado el') },
];

const idField = (): FieldSpec => ({
	field: 'id',
	type: 'uuid',
	primaryKey: true,
	nullable: false,
	labels: labels('ID', 'ID'),
});

const statusField = (): FieldSpec => ({
	field: 'status',
	type: 'string',
	nullable: false,
	defaultValue: 'active',
	interface: 'select-dropdown',
	options: {
		choices: [
			{ text: 'Active', value: 'active' },
			{ text: 'Archived', value: 'archived' },
		],
	},
	labels: labels('Status', 'Estado'),
});

const archive = () => ({ field: 'status', value: 'archived', unarchive: 'active' });

// Dependency order: templates relate to themes, so themes come first.
export const COLLECTIONS: CollectionSpec[] = [
	{
		collection: 'pdf_themes',
		singleton: false,
		archive: archive(),
		labels: labels('PDF Themes', 'Temas PDF'),
		fields: [
			idField(),
			{ field: 'name', type: 'string', nullable: false, labels: labels('Name', 'Nombre') },
			statusField(),
			{ field: 'description', type: 'text', nullable: true, labels: labels('Description', 'Descripción') },
			{
				field: 'css',
				type: 'text',
				nullable: false,
				interface: 'input-code',
				options: { language: 'css' },
				labels: labels('CSS', 'CSS'),
			},
			...auditFields(),
		],
	},
	{
		collection: 'pdf_templates',
		singleton: false,
		archive: archive(),
		labels: labels('PDF Templates', 'Plantillas PDF'),
		fields: [
			idField(),
			{ field: 'name', type: 'string', nullable: false, labels: labels('Name', 'Nombre') },
			statusField(),
			{ field: 'collection', type: 'string', nullable: false, labels: labels('Collection', 'Colección') },
			{
				field: 'html',
				type: 'text',
				nullable: false,
				interface: 'input-rich-text-html',
				labels: labels('HTML', 'HTML'),
			},
			{
				field: 'css',
				type: 'text',
				nullable: false,
				interface: 'input-code',
				options: { language: 'css' },
				labels: labels('CSS', 'CSS'),
			},
			{
				field: 'theme',
				type: 'uuid',
				nullable: false,
				special: ['m2o'],
				relation: { collection: 'pdf_themes', field: 'id', on_delete: 'RESTRICT' },
				labels: labels('Theme', 'Tema'),
			},
			{ field: 'timezone', type: 'string', nullable: true, labels: labels('Timezone', 'Zona horaria') },
			{
				field: 'gotenberg_config',
				type: 'json',
				nullable: true,
				interface: 'input-code',
				options: { language: 'json' },
				labels: labels('Gotenberg config', 'Configuración de Gotenberg'),
			},
			...auditFields(),
		],
	},
	{
		collection: 'pdf_settings',
		singleton: true,
		labels: labels('PDF Settings', 'Configuración del generador PDF'),
		fields: [
			idField(),
			{
				field: 'gotenberg_url',
				type: 'string',
				nullable: false,
				defaultValue: 'http://gotenberg:3000',
				labels: labels('Gotenberg URL', 'URL de Gotenberg'),
			},
			{ field: 'directus_url', type: 'string', nullable: true, labels: labels('Directus URL', 'URL de Directus') },
			{
				field: 'filename_prefix',
				type: 'string',
				nullable: false,
				defaultValue: '',
				labels: labels('Filename prefix', 'Prefijo del nombre de archivo'),
			},
			// Conservative starting values, not measured limits: operators tune them per host.
			{
				field: 'max_batch_records',
				type: 'integer',
				nullable: false,
				defaultValue: 1,
				labels: labels('Max records per batch', 'Máximo de registros por lote'),
			},
			{
				field: 'max_batch_bytes',
				type: 'integer',
				nullable: false,
				defaultValue: 1000000,
				labels: labels('Max batch bytes', 'Máximo de bytes por lote'),
			},
			{
				field: 'generation_timeout_seconds',
				type: 'integer',
				nullable: false,
				defaultValue: 60,
				labels: labels('Generation timeout (seconds)', 'Tiempo límite de generación (segundos)'),
			},
			{
				field: 'gotenberg_headers',
				type: 'json',
				nullable: true,
				interface: 'input-code',
				options: { language: 'json' },
				labels: labels('Gotenberg headers', 'Cabeceras de Gotenberg'),
			},
			...auditFields(),
		],
	},
];

/**
 * Seeded themes. `id` is the stable identity recorded in the row: a renamed or
 * archived preset is recognised and left alone, and edited CSS is never
 * rewritten. CSS is a seed value users are expected to edit.
 */
export const PRESETS: PresetSpec[] = [
	{
		key: 'professional',
		id: 'a1b2c3d4-0001-4e5f-8a01-000000000001',
		name: 'Professional',
		description: 'Neutral serif headings with a restrained grey palette.',
		css: `:root {
  --color-primary: #1f3a5f;
  --color-heading: #14243c;
  --color-border: #c9d4e0;
  --font-heading: 'Poppins', sans-serif;
  --font-body: 'Inter', sans-serif;
}
h1 { font-family: var(--font-heading); letter-spacing: 0.01em; }
table thead th { border-bottom: 2px solid var(--color-primary); }`,
	},
	{
		key: 'corporate',
		id: 'a1b2c3d4-0002-4e5f-8a02-000000000002',
		name: 'Corporate',
		description: 'Blue accent bands and a dense, formal table style.',
		css: `:root {
  --color-primary: #0b57a4;
  --color-accent: #e8f0fa;
  --color-heading: #0a2c52;
  --font-heading: 'Inter', sans-serif;
  --font-body: 'Inter', sans-serif;
}
table thead th { background: var(--color-accent); color: var(--color-heading); }
h1, h2 { border-bottom: 3px solid var(--color-primary); }`,
	},
	{
		key: 'elegant',
		id: 'a1b2c3d4-0003-4e5f-8a03-000000000003',
		name: 'Elegant',
		description: 'Warm neutrals, generous spacing and slim rules.',
		css: `:root {
  --color-primary: #7a5c46;
  --color-text: #3f372f;
  --color-border: #e2d9cf;
  --font-heading: 'Poppins', sans-serif;
  --font-body: 'Geist', sans-serif;
}
h1 { font-weight: 300; letter-spacing: 0.08em; text-transform: uppercase; }
table td { padding: 10px 12px; border-bottom: 1px solid var(--color-border); }`,
	},
	{
		key: 'executive',
		id: 'a1b2c3d4-0004-4e5f-8a04-000000000004',
		name: 'Executive',
		description: 'High contrast headings with heavy section rules.',
		css: `:root {
  --color-primary: #111827;
  --color-muted: #4b5563;
  --color-border: #d1d5db;
  --font-heading: 'Poppins', sans-serif;
  --font-body: 'Inter', sans-serif;
}
h1 { font-size: 1.6em; border-bottom: 4px solid var(--color-primary); }
table thead th { text-transform: uppercase; font-size: 0.85em; }`,
	},
	{
		key: 'minimal',
		id: 'a1b2c3d4-0005-4e5f-8a05-000000000005',
		name: 'Minimal',
		description: 'Almost colourless: whitespace carries the layout.',
		css: `:root {
  --color-primary: #6b7280;
  --color-text: #1f2937;
  --color-border: #e5e7eb;
  --font-heading: 'Geist', sans-serif;
  --font-body: 'Geist', sans-serif;
}
h1 { font-weight: 500; }
table { border-collapse: collapse; }
table td, table th { border: none; border-bottom: 1px solid var(--color-border); }`,
	},
	{
		key: 'modern',
		id: 'a1b2c3d4-0006-4e5f-8a06-000000000006',
		name: 'Modern',
		description: 'Rounded accents and a single vivid primary colour.',
		css: `:root {
  --color-primary: #5b3df5;
  --color-accent: #ede9fe;
  --color-heading: #221a4d;
  --font-heading: 'Poppins', sans-serif;
  --font-body: 'Inter', sans-serif;
}
h1 { color: var(--color-primary); }
table thead th { background: var(--color-accent); border-radius: 6px; }`,
	},
];
