import { migratedPasses } from '../passes.ts';
import {
	COLLECTION_TEMPLATE_FIELD,
	LEGACY_COLLECTION_TEMPLATE_FIELD,
	normalizeTemplateId,
	templateAssignmentValue,
} from '../template-assignment.ts';
import { RETIRED_TRANSLATIONS } from './definition.ts';
import type { FieldCondition, FieldTranslation, CollectionTranslation } from './types.ts';
import type { SchemaPort } from './apply.ts';
import type {
	CollectionSnapshot,
	CollectionUpdate,
	DesiredCollection,
	DesiredField,
	DesiredRelation,
	DesiredSchema,
	FieldSnapshot,
	FieldUpdate,
	SchemaSnapshot,
	SeedRow,
	TranslationSeed,
} from './types.ts';

/**
 * The only module that touches the host.
 *
 * Directus is reached through the services and the schema reader the hook context
 * already provides, so initialization stays a privileged system operation and never
 * borrows a requester's accountability (S7). The narrow shapes below are declared
 * locally and the context is narrowed into them once: the bundle does not depend on
 * `@directus/types` at build time, and every host call it makes is listed here.
 */

/** The parts of `SchemaOverview` this module reads. */
type SchemaOverviewLike = {
	collections: Record<string, { primary: string; singleton: boolean }>;
	relations: readonly {
		collection: string;
		field: string;
		related_collection: string | null;
		schema?: { constraint_name?: string | null; on_delete?: string | null } | null;
	}[];
};

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema: unknown };

const TEMPLATES = 'pdf_templates';
/** The default delete policy for `pdf_templates.theme` before and after schema application. */
const THEME_DELETE_ACTION = 'RESTRICT';
/** The exact owned constraint check, run only when Directus reports NO ACTION. */
const THEME_CONSTRAINT_QUERY = `
	SELECT
		con.conname AS constraint_name,
		con.contype AS constraint_type,
		con.condeferrable AS is_deferrable,
		con.condeferred AS is_deferred,
		con.confdeltype AS delete_action,
		(con.conrelid = to_regclass(?)) AS table_matches,
		(con.confrelid = to_regclass(?)) AS target_matches,
		local_att.attname AS local_column,
		foreign_att.attname AS foreign_column
	FROM pg_constraint con
	JOIN pg_attribute local_att
		ON local_att.attrelid = con.conrelid
		AND local_att.attnum = con.conkey[1]
	JOIN pg_attribute foreign_att
		ON foreign_att.attrelid = con.confrelid
		AND foreign_att.attnum = con.confkey[1]
	WHERE con.conname = ?
		AND con.contype = ?
		AND con.confdeltype = ?
		AND con.conrelid = to_regclass(?)
		AND con.confrelid = to_regclass(?)
		AND local_att.attname = ?
		AND foreign_att.attname = ?
		AND array_length(con.conkey, 1) = 1
		AND array_length(con.confkey, 1) = 1
`;

type FieldRecord = {
	field: string;
	type: string;
	meta?: {
		interface?: string | null;
		special?: string[] | null;
		options?: Record<string, unknown> | null;
		note?: string | null;
		width?: string | null;
		sort?: number | null;
		group?: string | null;
		translations?: unknown;
		conditions?: unknown;
		validation?: unknown;
		validation_message?: string | null;
		searchable?: boolean;
		hidden?: boolean;
		readonly?: boolean;
		required?: boolean;
	} | null;
	schema?: { is_nullable?: boolean; is_unique?: boolean; is_indexed?: boolean; default_value?: unknown } | null;
};

type CollectionRecord = {
	collection: string;
	meta?: ({ note?: string | null; translations?: unknown; sort_field?: string | null } & Record<string, unknown>) | null;
};

type CollectionsApi = {
	createOne(payload: unknown): Promise<unknown>;
	readByQuery(): Promise<CollectionRecord[]>;
	updateOne(collection: string, payload: unknown): Promise<unknown>;
};
type FieldsApi = {
	readAll(collection: string): Promise<FieldRecord[]>;
	createField(collection: string, field: unknown, table?: unknown, options?: unknown): Promise<unknown>;
	updateField(collection: string, field: unknown, options?: unknown): Promise<unknown>;
};
type RelationsApi = { createOne(relation: unknown): Promise<unknown> };
type ForeignKeyBuilder = {
	references(column: string): ForeignKeyBuilder;
	inTable(table: string): ForeignKeyBuilder;
	onDelete(action: string): ForeignKeyBuilder;
	onUpdate(action: string): ForeignKeyBuilder;
};
type AlterTableBuilder = {
	dropForeign(column: string, constraintName: string): void;
	foreign(column: string, constraintName: string): ForeignKeyBuilder;
};
type TransactionLike = { schema: { alterTable(table: string, callback: (builder: AlterTableBuilder) => void): unknown } };
type DatabaseLike = {
	transaction<T>(callback: (transaction: TransactionLike) => Promise<T>): Promise<T>;
	raw?(query: string, bindings?: readonly unknown[]): Promise<unknown>;
};
type ItemsApi = {
	createMany(rows: unknown[], options?: unknown): Promise<unknown>;
	readByQuery(query: unknown, options?: unknown): Promise<unknown[]>;
	updateOne(key: unknown, data: unknown): Promise<unknown>;
};

type ServicesLike = {
	CollectionsService: new (options: ServiceOptions) => CollectionsApi;
	FieldsService: new (options: ServiceOptions) => FieldsApi;
	RelationsService: new (options: ServiceOptions) => RelationsApi;
	ItemsService: new (collection: string, options: ServiceOptions) => ItemsApi;
};

/** What schema initialization needs from the hook context. */
export type InitializationContext = {
	database: unknown;
	getSchema: (options?: { bypassCache?: boolean }) => Promise<SchemaOverviewLike>;
	/**
	 * The host service registry. It is narrowed to `ServicesLike` below instead of
	 * being restated here, because its constructor signatures belong to the host.
	 */
	services: unknown;
	logger: { info(message: string): void; error(message: string): void };
};

export function createDirectusPort(context: InitializationContext): SchemaPort {
	const services = context.services as ServicesLike;
	// Refreshed by every read and after every write: a relation cannot be created from
	// an overview that predates the collection holding it.
	let overview: SchemaOverviewLike = { collections: {}, relations: [] };

	const options = (): ServiceOptions => ({ knex: context.database, accountability: null, schema: overview });

	const refresh = async (): Promise<SchemaOverviewLike> => {
		overview = await context.getSchema({ bypassCache: true });

		return overview;
	};

	const itemsService = (collection: string): ItemsApi => new services.ItemsService(collection, options());

	/**
	 * Legacy templates may carry a null or blank name; a NOT NULL column cannot be
	 * applied while they exist. Fill them with the same fallback the selectors show
	 * instead of blocking initialization (S45).
	 */
	const backfillTemplateNames = async (): Promise<void> => {
		const templates = itemsService(TEMPLATES);
		const rows = await templates.readByQuery({ limit: -1, fields: ['id', 'name'] });

		for (const row of rows) {
			const entry = row as { id?: unknown; name?: unknown };
			const missing = entry.name === null || entry.name === undefined || String(entry.name).trim() === '';

			if (missing && entry.id !== undefined && entry.id !== null) {
				await templates.updateOne(entry.id, { name: `Template ${String(entry.id)}` });
			}
		}
	};

	return {
		async readSnapshot(desired: DesiredSchema): Promise<SchemaSnapshot> {
			const current = await refresh();
			const collections: Record<string, CollectionSnapshot> = {};

			for (const definition of desired) {
				const existing = current.collections[definition.collection];

				if (!existing) continue;

				const fieldsService = new services.FieldsService(options());
				const fields = await fieldsService.readAll(definition.collection);
				const collectionRows = await new services.CollectionsService(options()).readByQuery();
				const meta = collectionRows.find((row) => row.collection === definition.collection)?.meta;

				collections[definition.collection] = {
					singleton: existing.singleton,
					// A system collection is never seeded, so its rows are never queried: an
					// items read against `directus_collections` would be a privileged query
					// the bundle has no reason to make (S1).
					hasItems: definition.system === true ? false : await hasItems(itemsService(definition.collection), existing.primary),
					fields: toFieldSnapshots(fields),
					note: meta?.note ?? null,
					translations: toCollectionTranslations(meta?.translations),
					sortField: meta?.sort_field ?? null,
					archiveField: (meta?.archive_field as string | null | undefined) ?? null,
					archiveValue: (meta?.archive_value as string | null | undefined) ?? null,
					unarchiveValue: (meta?.unarchive_value as string | null | undefined) ?? null,
					archiveAppFilter: (meta?.archive_app_filter as boolean | null | undefined) ?? null,
				};
			}

			return {
				collections,
				relations: current.relations.map((relation) => ({
					collection: relation.collection,
					field: relation.field,
					relatedCollection: relation.related_collection,
				})),
			};
		},

		async createCollection(definition: DesiredCollection): Promise<void> {
			await new services.CollectionsService(options()).createOne(collectionPayload(definition));
			await refresh();
		},

		async createField(collection: string, definition: DesiredField): Promise<void> {
			// No explicit sort: the host decides where a field added to an existing form goes.
			const field = fieldPayload(definition, null);
			const requiredName = collection === TEMPLATES && definition.field === 'name' && definition.nullable === false;

			if (requiredName) {
				// An existing installation without the column may hold template rows: add
				// it nullable, fill the missing names, then tighten it to NOT NULL (S45).
				const schema = field.schema as Record<string, unknown>;

				await new services.FieldsService(options()).createField(collection, { ...field, schema: { ...schema, is_nullable: true } });
				await refresh();
				await backfillTemplateNames();
				await new services.FieldsService(options()).updateField(collection, {
					field: definition.field,
					meta: fieldMeta(definition, null),
					schema: {
						is_nullable: false,
						is_unique: definition.unique ?? false,
						is_indexed: definition.indexed ?? false,
					},
				});
				await refresh();
				return;
			}

			await new services.FieldsService(options()).createField(collection, field);
			await refresh();
		},

		async updateField(update: FieldUpdate): Promise<void> {
			// A required text column cannot become NOT NULL while legacy rows hold no
			// value; fill them with the same fallback the selectors use (S45).
			if (
				update.collection === TEMPLATES &&
				update.definition.field === 'name' &&
				update.schema === true &&
				update.definition.nullable === false
			) {
				await backfillTemplateNames();
			}

			const payload: Record<string, unknown> = {
				field: update.definition.field,
				meta: updateFieldMeta(update),
			};

			if (update.schema) {
				const schema: Record<string, unknown> = {};

				if (update.definition.nullable !== undefined) schema.is_nullable = update.definition.nullable;
				if (update.definition.unique !== undefined) schema.is_unique = update.definition.unique;
				if (update.definition.indexed !== undefined) schema.is_indexed = update.definition.indexed;
				if (update.definition.defaultValue !== undefined) schema.default_value = update.definition.defaultValue;
				payload.schema = schema;
			}

			await new services.FieldsService(options()).updateField(update.collection, payload);
			await refresh();
		},

		async updateCollection(update: CollectionUpdate): Promise<void> {
			const meta: Record<string, unknown> = {};

			// Directus merges the `meta` object of a collection patch. Send only the managed
			// keys this update decided, so an unmentioned operator note (including empty or
			// null) stays untouched.
			if (update.note !== undefined) meta.note = update.note;
			if (update.translations !== undefined) meta.translations = update.translations;
			if (update.sortField !== undefined) meta.sort_field = update.sortField;
			if (update.archive !== undefined) Object.assign(meta, archiveMeta(update.archive));

			await new services.CollectionsService(options()).updateOne(update.collection, { meta });
			await refresh();
		},

		async createRelation(relation: DesiredRelation): Promise<void> {
			await new services.RelationsService(options()).createOne(relationPayload(relation));
			await refresh();
		},

		async seedItems(collection: string, rows: readonly SeedRow[]): Promise<void> {
			// A singleton has no unique column, so the seeded settings row takes a fixed key:
			// a second process seeding at the same time fails on it instead of adding a row (S9).
			const key = collection === 'pdf_settings' ? { id: 1 } : {};

			await itemsService(collection).createMany(rows.map((row) => ({ ...key, ...row })));
		},

		async ensureTranslations(rows: readonly TranslationSeed[]): Promise<number> {
			const service = itemsService('directus_translations');
			const existing = await service.readByQuery({ limit: -1, fields: ['id', 'key', 'language', 'value'] });
			let renamed = 0;

			for (const row of existing) {
				const entry = row as { id?: unknown; key?: unknown; language?: unknown; value?: unknown };
				const matches = (seed: TranslationSeed): boolean => seed.key === entry.key && seed.language === entry.language;
				const current = RETIRED_TRANSLATIONS.some((seed) => matches(seed) && seed.value === entry.value) ? rows.find(matches) : undefined;

				if (current) {
					await service.updateOne(entry.id, { value: current.value });
					renamed += 1;
				}
			}

			const seen = new Set(existing.map((row) => {
				const entry = row as { key?: unknown; language?: unknown };

				return `${String(entry.language ?? '')}:${String(entry.key ?? '')}`;
			}));
			const missing = rows.filter((row) => !seen.has(`${row.language}:${row.key}`));

			if (missing.length > 0) await service.createMany(missing.map((row) => ({ ...row })));

			return renamed;
		},

		/**
		 * Rewrites an empty or object-shaped `optimize_passes` as the list the checkboxes
		 * store. Only that column is written, and a value a rewrite would lose is left alone.
		 */
		async migrateOptimizePasses(): Promise<number> {
			if (!(await refresh()).collections.pdf_settings) return 0;

			const settings = itemsService('pdf_settings');
			const rows = await settings.readByQuery({ limit: -1, fields: ['id', 'optimize_passes'] });
			let migrated = 0;

			for (const row of rows) {
				const entry = row as { id?: unknown; optimize_passes?: unknown };
				const passes = entry.id === undefined || entry.id === null ? null : migratedPasses(entry.optimize_passes);

				if (passes) {
					await settings.updateOne(entry.id, { optimize_passes: passes });
					migrated += 1;
				}
			}

			return migrated;
		},

		/**
		 * Copies each integer assignment into an empty json field, and never replaces a stored
		 * value. The integer stays, so an earlier release still works.
		 */
		async migrateCollectionTemplates(): Promise<number> {
			const collections = new services.CollectionsService(options());
			let migrated = 0;

			for (const { collection, meta } of await collections.readByQuery()) {
				const legacy = normalizeTemplateId(meta?.[LEGACY_COLLECTION_TEMPLATE_FIELD]);

				const current = meta?.[COLLECTION_TEMPLATE_FIELD];

				if (legacy === null || (current !== null && current !== undefined)) continue;

				await collections.updateOne(collection, { meta: { [COLLECTION_TEMPLATE_FIELD]: templateAssignmentValue(legacy) } });
				migrated += 1;
			}

			return migrated;
		},

		/**
		 * One delete policy for `pdf_templates.theme` before and after schema application:
		 * exact `RESTRICT`, or a `NO ACTION` constraint proven by PostgreSQL to be the exact
		 * owned non-deferrable constraint. Fresh creation uses `RESTRICT` through
		 * `relationPayload`.
		 *
		 * Directus's schema inspector reports only the delete rule, not `condeferrable` or
		 * `condeferred`, so when (and only when) it reports `NO ACTION` a single parameterized
		 * `pg_constraint` read verifies the constraint on the expected current table, target
		 * and columns. Deferrable, missing or mismatched constraints fail closed without
		 * writes.
		 */
		async ensureThemeDeleteRestricted(): Promise<void> {
			const current = await refresh();
			const relation = current.relations.find(
				(entry) => entry.collection === 'pdf_templates' && entry.field === 'theme' && entry.related_collection === 'pdf_themes',
			);

			if (!relation) throw new Error('the owned relation pdf_templates.theme -> pdf_themes is missing or conflicting');

			const onDelete = relation.schema?.on_delete?.toUpperCase();
			const constraintName = relation.schema?.constraint_name;

			if (!constraintName) throw new Error('the owned relation pdf_templates.theme has no identifiable database constraint');
			if (onDelete === THEME_DELETE_ACTION) return;
			if (onDelete === 'NO ACTION') {
				if (await isVerifiedNonDeferrableThemeNoAction(context.database, constraintName)) return;

				throw new Error('the owned relation pdf_templates.theme has a NO ACTION delete rule that is not a verified non-deferrable constraint');
			}
			if (onDelete !== 'SET NULL') {
				throw new Error(`the owned relation pdf_templates.theme has unsupported on_delete action "${onDelete ?? '(unknown)'}"`);
			}

			await (context.database as DatabaseLike).transaction(async (transaction) => {
				await transaction.schema.alterTable('pdf_templates', (table) => {
					table.dropForeign('theme', constraintName);
					table.foreign('theme', constraintName).references('id').inTable('pdf_themes').onDelete(THEME_DELETE_ACTION).onUpdate('NO ACTION');
				});
			});

			const updated = await refresh();
			const verified = updated.relations.find(
				(entry) => entry.collection === 'pdf_templates' && entry.field === 'theme' && entry.related_collection === 'pdf_themes',
			);
			const verifiedAction = verified?.schema?.on_delete?.toUpperCase();
			const verifiedConstraint = verified?.schema?.constraint_name;
			const verifiedSafe = verified !== undefined && (
				verifiedAction === THEME_DELETE_ACTION ||
				(
					verifiedAction === 'NO ACTION' &&
					typeof verifiedConstraint === 'string' &&
					await isVerifiedNonDeferrableThemeNoAction(context.database, verifiedConstraint)
				)
			);

			if (!verifiedSafe) {
				throw new Error('the owned relation pdf_templates.theme delete restriction could not be verified after migration');
			}
		},

	};
}

async function hasItems(items: ItemsApi, primary: string): Promise<boolean> {
	const rows = await items.readByQuery({ limit: 1, fields: [primary] });

	return rows.length > 0;
}

/**
 * A single parameterized `pg_constraint` read for an existing NO ACTION relation.
 *
 * Accepts only one exact row: the named constraint is a foreign key with NO ACTION on
 * delete, sits on the expected current table and target (resolved with `to_regclass`),
 * references the expected single columns and is neither deferrable nor deferred. A
 * missing raw handle, result shape or row returns false so callers fail closed.
 */
async function isVerifiedNonDeferrableThemeNoAction(database: unknown, constraintName: string): Promise<boolean> {
	if (!database || typeof database !== 'object') return false;

	const client = database as DatabaseLike;
	const raw = client.raw;

	if (typeof raw !== 'function') return false;

	const result = await raw.call(client, THEME_CONSTRAINT_QUERY, [
		'pdf_templates',
		'pdf_themes',
		constraintName,
		'f',
		'a',
		'pdf_templates',
		'pdf_themes',
		'theme',
		'id',
	]);
	const rows = rawRows(result);

	if (rows.length !== 1) return false;

	const row = rows[0];

	if (!row || typeof row !== 'object' || Array.isArray(row)) return false;

	const fields = row as Record<string, unknown>;

	return fields.constraint_name === constraintName &&
		fields.constraint_type === 'f' &&
		fields.delete_action === 'a' &&
		fields.table_matches === true &&
		fields.target_matches === true &&
		fields.local_column === 'theme' &&
		fields.foreign_column === 'id' &&
		fields.is_deferrable === false &&
		fields.is_deferred === false;
}

function rawRows(result: unknown): readonly unknown[] {
	if (Array.isArray(result)) return result;

	if (result && typeof result === 'object') {
		const rows = (result as { rows?: unknown }).rows;

		if (Array.isArray(rows)) return rows;
	}

	return [];
}

function toFieldSnapshots(fields: readonly FieldRecord[]): Record<string, FieldSnapshot> {
	const snapshots: Record<string, FieldSnapshot> = {};

	for (const field of fields) {
		if (!field.field) continue;

		snapshots[field.field] = {
			type: String(field.type),
			interface: field.meta?.interface ?? null,
			special: field.meta?.special ?? [],
			options: field.meta?.options ?? null,
			defaultValue: field.schema?.default_value ?? null,
			note: field.meta?.note ?? null,
			width: field.meta?.width ?? null,
			sort: field.meta?.sort ?? null,
			group: field.meta?.group ?? null,
			translations: toFieldTranslations(field.meta?.translations),
			conditions: toFieldConditions(field.meta?.conditions),
			validation: toFieldValidation(field.meta?.validation),
			validationMessage: field.meta?.validation_message ?? null,
			searchable: field.meta?.searchable ?? true,
			hidden: field.meta?.hidden ?? false,
			readonly: field.meta?.readonly ?? false,
			required: field.meta?.required ?? false,
			nullable: field.schema?.is_nullable ?? true,
			unique: field.schema?.is_unique ?? false,
			indexed: field.schema?.is_indexed ?? false,
		};
	}

	return snapshots;
}

/**
 * The metadata patch for an existing field: only what the update decided is sent, so a
 * key the plan left alone keeps its stored value instead of a create default. Host
 * metadata the adapter does not model is omitted: a partial Directus meta patch leaves
 * an unmentioned key alone, and writing a snapshot value back would clobber a concurrent
 * edit.
 */
function updateFieldMeta(update: FieldUpdate): Record<string, unknown> {
	const { definition } = update;
	const meta: Record<string, unknown> = {};

	if (definition.interface !== undefined) meta.interface = definition.interface;
	if (definition.options !== undefined) meta.options = definition.options;
	if (definition.special !== undefined) meta.special = [...definition.special];
	if (definition.note !== undefined) meta.note = definition.note;
	if (definition.translations !== undefined) meta.translations = definition.translations;
	if (definition.conditions !== undefined) meta.conditions = definition.conditions;
	if (definition.validation !== undefined) meta.validation = definition.validation;
	if (definition.validationMessage !== undefined) meta.validation_message = definition.validationMessage;
	if (definition.hidden !== undefined) meta.hidden = definition.hidden;
	if (definition.readonly !== undefined) meta.readonly = definition.readonly;
	if (definition.required !== undefined) meta.required = definition.required;
	if (definition.searchable !== undefined) meta.searchable = definition.searchable;
	if (definition.width !== undefined) meta.width = definition.width;
	if (definition.sort !== undefined) meta.sort = definition.sort;
	if (definition.group !== undefined) meta.group = definition.group;

	return meta;
}

function toFieldValidation(value: unknown): Record<string, unknown> | null {
	let parsed = value;

	if (typeof parsed === 'string') {
		try {
			parsed = JSON.parse(parsed);
		} catch {
			return null;
		}
	}

	return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
}

function toFieldTranslations(value: unknown): FieldTranslation[] | null {
	const list = parseJsonArray(value);

	if (list === null) return null;

	return list.flatMap((entry) => {
		if (!entry || typeof entry !== 'object') return [];
		const row = entry as { language?: unknown; translation?: unknown };
		if (typeof row.language !== 'string' || typeof row.translation !== 'string') return [];

		return [{ language: row.language, translation: row.translation }];
	});
}

function toFieldConditions(value: unknown): FieldCondition[] | null {
	const list = parseJsonArray(value);

	if (list === null) return null;

	return list.flatMap((entry) => {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
		const row = entry as Record<string, unknown>;
		const rule = row.rule;
		if (typeof row.name !== 'string' || !rule || typeof rule !== 'object' || Array.isArray(rule)) return [];

		return [row as unknown as FieldCondition];
	});
}

function toCollectionTranslations(value: unknown): CollectionTranslation[] | null {
	const list = parseJsonArray(value);

	if (list === null) return null;

	return list.flatMap((entry) => {
		if (!entry || typeof entry !== 'object') return [];
		const row = entry as { language?: unknown; translation?: unknown; singular?: unknown; plural?: unknown };
		if (typeof row.language !== 'string' || typeof row.translation !== 'string') return [];

		return [{
			language: row.language,
			translation: row.translation,
			singular: typeof row.singular === 'string' ? row.singular : row.translation,
			plural: typeof row.plural === 'string' ? row.plural : row.translation,
		}];
	});
}

function parseJsonArray(value: unknown): unknown[] | null {
	if (Array.isArray(value)) return value;
	if (typeof value === 'string') {
		try {
			const parsed: unknown = JSON.parse(value);
			return Array.isArray(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}

	return null;
}

function collectionPayload(definition: DesiredCollection): Record<string, unknown> {
	return {
		collection: definition.collection,
		meta: {
			icon: definition.icon,
			note: definition.note,
			singleton: definition.singleton,
			hidden: false,
			translations: definition.translations ?? null,
			sort_field: definition.sortField ?? null,
			...(definition.archive && archiveMeta({
				archiveField: definition.archive.field,
				archiveValue: definition.archive.value,
				unarchiveValue: definition.archive.unarchiveValue,
				archiveAppFilter: definition.archive.appFilter,
			})),
		},
		schema: {},
		fields: definition.fields.map((field, index) => fieldPayload(field, index)),
	};
}

function archiveMeta(archive: NonNullable<CollectionUpdate['archive']>): Record<string, unknown> {
	return {
		archive_field: archive.archiveField,
		archive_value: archive.archiveValue,
		unarchive_value: archive.unarchiveValue,
		archive_app_filter: archive.archiveAppFilter,
	};
}

function fieldPayload(definition: DesiredField, sort: number | null): Record<string, unknown> {
	return {
		field: definition.field,
		type: definition.type,
		schema: {
			is_nullable: definition.nullable ?? true,
			is_primary_key: definition.primaryKey ?? false,
			has_auto_increment: definition.autoIncrement ?? false,
			is_unique: definition.unique ?? false,
			is_indexed: definition.indexed ?? false,
			default_value: definition.defaultValue ?? null,
		},
		meta: fieldMeta(definition, sort),
	};
}

function fieldMeta(definition: DesiredField, sort: number | null): Record<string, unknown> {
	const metaSort = sort ?? definition.sort;

	return {
		interface: definition.interface ?? null,
		options: definition.options ?? null,
		special: definition.special ? [...definition.special] : null,
		note: definition.note ?? null,
		translations: definition.translations ?? null,
		...(definition.conditions !== undefined ? { conditions: definition.conditions } : {}),
		...(definition.validation !== undefined ? { validation: definition.validation, validation_message: definition.validationMessage ?? null } : {}),
		hidden: definition.hidden ?? false,
		readonly: definition.readonly ?? false,
		required: definition.required ?? false,
		searchable: definition.searchable ?? true,
		width: definition.width ?? 'full',
		...(definition.group ? { group: definition.group } : {}),
		...(metaSort === undefined ? {} : { sort: metaSort }),
	};
}

/**
 * A referenced theme cannot be deleted; this FK also protects concurrent data-API deletes.
 * Fresh creation declares `RESTRICT`; initialization migrates legacy `SET NULL` and
 * verifies an existing `NO ACTION` constraint through `pg_constraint` when reported.
 */
function relationPayload(relation: DesiredRelation): Record<string, unknown> {
	return {
		collection: relation.collection,
		field: relation.field,
		related_collection: relation.relatedCollection,
		schema: {
			on_delete: relation.onDelete ?? THEME_DELETE_ACTION,
			on_update: relation.onUpdate ?? 'NO ACTION',
		},
		meta: {
			many_collection: relation.collection,
			many_field: relation.field,
			one_collection: relation.relatedCollection,
			one_field: null,
			one_deselect_action: 'nullify',
		},
	};
}
