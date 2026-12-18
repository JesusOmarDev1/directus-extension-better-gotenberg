/**
 * Shapes shared by the planner, the executor and the Directus adapter.
 *
 * The planner only ever sees a `SchemaSnapshot`, which is why the decision can be
 * tested without a database. Nothing here imports Directus: the adapter is the only
 * module that narrows the real context into these shapes.
 */

/** One translated label for a field or collection, as Directus stores it. */
export type FieldTranslation = { language: string; translation: string };

export type CollectionTranslation = {
	language: string;
	translation: string;
	singular: string;
	plural: string;
};

/** One existing field, as far as the decision depends on it. */
export type FieldSnapshot = {
	type: string;
	interface: string | null;
	special: readonly string[];
	options?: Record<string, unknown> | null;
	note?: string | null;
	translations?: readonly FieldTranslation[] | null;
	searchable?: boolean;
	hidden?: boolean;
	readonly?: boolean;
	required?: boolean;
	nullable?: boolean;
	unique?: boolean;
	indexed?: boolean;
};

/** One existing collection, as far as the decision depends on it. */
export type CollectionSnapshot = {
	singleton: boolean;
	/** Whether the collection already holds at least one row. */
	hasItems: boolean;
	fields: Record<string, FieldSnapshot>;
	note?: string | null;
	translations?: readonly CollectionTranslation[] | null;
	sortField?: string | null;
};

export type RelationSnapshot = {
	collection: string;
	field: string;
	relatedCollection: string | null;
};

/** What initialization observed before deciding anything. */
export type SchemaSnapshot = {
	collections: Record<string, CollectionSnapshot>;
	relations: readonly RelationSnapshot[];
};

/** A field the bundle needs, described independently of Directus payload shapes. */
export type DesiredField = {
	field: string;
	/** Directus type, for example `string`, `text`, `integer`, `timestamp`. */
	type: string;
	/** Studio interface the field must expose, for example `input-code`. */
	interface?: string;
	options?: Record<string, unknown>;
	special?: readonly string[];
	note?: string;
	translations?: readonly FieldTranslation[];
	required?: boolean;
	nullable?: boolean;
	hidden?: boolean;
	readonly?: boolean;
	searchable?: boolean;
	unique?: boolean;
	indexed?: boolean;
	primaryKey?: boolean;
	autoIncrement?: boolean;
	defaultValue?: unknown;
	width?: string;
};

export type DesiredRelation = {
	collection: string;
	field: string;
	relatedCollection: string;
	onDelete?: string;
	onUpdate?: string;
};

/** A preset theme row, seeded when the theme collection is created. */
export type ThemeSeed = {
	name: string;
	description: string;
	css: string;
};

export type DesiredCollection = {
	collection: string;
	singleton: boolean;
	icon: string;
	note: string;
	translations?: readonly CollectionTranslation[];
	sortField?: string;
	fields: readonly DesiredField[];
	relations?: readonly DesiredRelation[];
	seeds?: readonly ThemeSeed[];
};

export type DesiredSchema = readonly DesiredCollection[];

/** Where a conflict sits, with the exact location the operator has to look at. */
export type SchemaConflict = {
	collection: string;
	field: string | null;
	/** `collection` or `collection.field`. */
	location: string;
	reason: string;
};

export type FieldAddition = {
	collection: string;
	definition: DesiredField;
};

export type FieldUpdate = {
	collection: string;
	definition: DesiredField;
	/** Whether the column flags changed and Directus must alter the column. */
	schema: boolean;
};

export type CollectionUpdate = {
	collection: string;
	note?: string;
	translations?: readonly CollectionTranslation[];
	sortField?: string;
};

export type TranslationSeed = {
	key: string;
	language: string;
	value: string;
};

export type SeedBatch = {
	collection: string;
	rows: readonly ThemeSeed[];
};

/** What initialization decided to do, without touching anything yet. */
export type SchemaPlan = {
	createCollections: readonly DesiredCollection[];
	addFields: readonly FieldAddition[];
	updateFields: readonly FieldUpdate[];
	updateCollections: readonly CollectionUpdate[];
	createRelations: readonly DesiredRelation[];
	seedItems: readonly SeedBatch[];
	skip: {
		collections: readonly string[];
		fields: readonly string[];
		relations: readonly string[];
	};
	conflicts: readonly SchemaConflict[];
};
