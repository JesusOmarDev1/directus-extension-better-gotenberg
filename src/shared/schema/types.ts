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

/** One Directus field condition, as stored in field metadata. */
export type FieldCondition = {
	name: string;
	rule: Record<string, unknown>;
	readonly?: boolean;
	hidden?: boolean;
	options?: Record<string, unknown>;
	required?: boolean;
	clear_hidden_value_on_save?: boolean;
};

/** One existing field, as far as the decision depends on it. */
export type FieldSnapshot = {
	type: string;
	interface: string | null;
	special: readonly string[];
	/** The column default the host reports; `null` when none is stored. */
	defaultValue?: unknown;
	options?: Record<string, unknown> | null;
	note?: string | null;
	translations?: readonly FieldTranslation[] | null;
	conditions?: readonly FieldCondition[] | null;
	validation?: Record<string, unknown> | null;
	validationMessage?: string | null;
	searchable?: boolean;
	hidden?: boolean;
	readonly?: boolean;
	required?: boolean;
	nullable?: boolean;
	unique?: boolean;
	indexed?: boolean;
	/** Studio form width; `null` when the host reported none. */
	width?: string | null;
	/** Directus field order; `null` when the host reported none. */
	sort?: number | null;
	/** The group field holding this one; `null` or absent when it sits at the top level. */
	group?: string | null;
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
	/** The native archive configuration the host reports; `null` when unset. */
	archiveField?: string | null;
	archiveValue?: string | null;
	unarchiveValue?: string | null;
	archiveAppFilter?: boolean | null;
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
	/** An interface an earlier release created this field with; it is adopted, not a conflict. */
	retiredInterface?: string;
	/** Directus field validation; an existing rule and message are the operator's. */
	validation?: Record<string, unknown>;
	validationMessage?: string | null;
	/** A rule an earlier release seeded; a field still holding exactly it takes the new one. */
	retiredValidation?: Record<string, unknown>;
	/** A choice list an earlier release shipped; a field still holding exactly it takes the new choices wholesale. */
	retiredChoices?: readonly unknown[];
	/** Labels an earlier release shipped; a label still holding exactly one takes the new one. */
	retiredTranslations?: readonly FieldTranslation[];
	options?: Record<string, unknown>;
	special?: readonly string[];
	/** Seeded note for a new field; an existing field keeps the operator's note. */
	note?: string | null;
	translations?: readonly FieldTranslation[];
	conditions?: readonly FieldCondition[];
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
	/** The default an earlier release shipped; only a column still holding it takes `defaultValue`. */
	retiredDefault?: unknown;
	width?: string | null;
	/**
	 * The group field this one is created inside. An existing field stays where the operator put
	 * it, except when that group is created for the first time and the field has no group.
	 */
	group?: string;
	/** Explicit Directus field order, used to place managed fields deterministically. */
	sort?: number;
	/** A retired column: an existing one is adopted, a missing one is never created. */
	onlyExisting?: boolean;
};

export type DesiredRelation = {
	collection: string;
	field: string;
	relatedCollection: string;
	onDelete?: string;
	onUpdate?: string;
};

/** One row a collection seed inserts; each collection defines its own fields. */
export type SeedRow = Record<string, unknown>;

/** A preset theme row, seeded when the theme collection is created. */
export type ThemeSeed = {
	name: string;
	description: string;
	css: string;
};

/** The native archive configuration a collection is managed with. */
export type DesiredArchive = {
	/** The boolean column the archive action writes. */
	field: string;
	/** Stored as Directus does: strings the app converts for a boolean field. */
	value: string;
	unarchiveValue: string;
	appFilter: boolean;
};

export type DesiredCollection = {
	collection: string;
	/**
	 * A collection Directus owns. Initialization never creates it and never rewrites its
	 * metadata; it only adds or adopts the bundle's own fields.
	 */
	system?: boolean;
	singleton: boolean;
	icon?: string;
	note?: string;
	translations?: readonly CollectionTranslation[];
	sortField?: string;
	fields: readonly DesiredField[];
	relations?: readonly DesiredRelation[];
	seeds?: readonly SeedRow[];
	/** Native archive settings the collection is configured with on creation and adoption. */
	archive?: DesiredArchive;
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
	/** The native archive settings to write; absent when the host already has its own. */
	archive?: { archiveField: string; archiveValue: string; unarchiveValue: string; archiveAppFilter: boolean };
};

export type TranslationSeed = {
	key: string;
	language: string;
	value: string;
};

export type SeedBatch = {
	collection: string;
	rows: readonly SeedRow[];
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
	/** Operator differences that are kept and only reported. */
	warnings: readonly string[];
};
