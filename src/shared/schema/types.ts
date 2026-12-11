/**
 * Shapes shared by the planner, the executor and the Directus adapter.
 *
 * The planner only ever sees a `SchemaSnapshot`, which is why the decision can be
 * tested without a database. Nothing here imports Directus: the adapter is the only
 * module that narrows the real context into these shapes.
 */

/** One existing field, as far as the decision depends on it. */
export type FieldSnapshot = {
	type: string;
	interface: string | null;
	special: readonly string[];
};

/** One existing collection, as far as the decision depends on it. */
export type CollectionSnapshot = {
	singleton: boolean;
	/** Whether the collection already holds at least one row. */
	hasItems: boolean;
	fields: Record<string, FieldSnapshot>;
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
	required?: boolean;
	nullable?: boolean;
	hidden?: boolean;
	readonly?: boolean;
	primaryKey?: boolean;
	autoIncrement?: boolean;
	defaultValue?: unknown;
	width?: string;
};

export type DesiredRelation = {
	collection: string;
	field: string;
	relatedCollection: string;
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

export type SeedBatch = {
	collection: string;
	rows: readonly ThemeSeed[];
};

/** What initialization decided to do, without touching anything yet. */
export type SchemaPlan = {
	createCollections: readonly DesiredCollection[];
	addFields: readonly FieldAddition[];
	createRelations: readonly DesiredRelation[];
	seedItems: readonly SeedBatch[];
	skip: {
		collections: readonly string[];
		fields: readonly string[];
		relations: readonly string[];
	};
	conflicts: readonly SchemaConflict[];
};
