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
	ThemeSeed,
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
		translations?: unknown;
		conditions?: unknown;
		searchable?: boolean;
		hidden?: boolean;
		readonly?: boolean;
		required?: boolean;
	} | null;
	schema?: { is_nullable?: boolean; is_unique?: boolean; is_indexed?: boolean } | null;
};

type CollectionRecord = {
	collection: string;
	meta?: { note?: string | null; translations?: unknown; sort_field?: string | null } | null;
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
type DatabaseLike = { transaction<T>(callback: (transaction: TransactionLike) => Promise<T>): Promise<T> };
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
				meta: fieldMeta(update.definition, null),
			};

			if (update.schema) {
				payload.schema = {
					is_nullable: update.definition.nullable ?? true,
					is_unique: update.definition.unique ?? false,
					is_indexed: update.definition.indexed ?? false,
				};
			}

			await new services.FieldsService(options()).updateField(update.collection, payload);
			await refresh();
		},

		async updateCollection(update: CollectionUpdate): Promise<void> {
			const meta: Record<string, unknown> = {};

			if (update.note !== undefined) meta.note = update.note;
			if (update.translations !== undefined) meta.translations = update.translations;
			if (update.sortField !== undefined) meta.sort_field = update.sortField;

			await new services.CollectionsService(options()).updateOne(update.collection, { meta });
			await refresh();
		},

		async createRelation(relation: DesiredRelation): Promise<void> {
			await new services.RelationsService(options()).createOne(relationPayload(relation));
			await refresh();
		},

		async seedItems(collection: string, rows: readonly ThemeSeed[]): Promise<void> {
			await itemsService(collection).createMany(rows.map((row) => ({ ...row })));
		},

		async ensureTranslations(rows: readonly TranslationSeed[]): Promise<void> {
			const service = itemsService('directus_translations');
			const existing = await service.readByQuery({ limit: -1, fields: ['key', 'language'] });
			const seen = new Set(existing.map((row) => {
				const entry = row as { key?: unknown; language?: unknown };

				return `${String(entry.language ?? '')}:${String(entry.key ?? '')}`;
			}));
			const missing = rows.filter((row) => !seen.has(`${row.language}:${row.key}`));

			if (missing.length > 0) await service.createMany(missing.map((row) => ({ ...row })));
		},

		async ensureThemeDeleteRestricted(): Promise<void> {
			const current = await refresh();
			const relation = current.relations.find(
				(entry) => entry.collection === 'pdf_templates' && entry.field === 'theme' && entry.related_collection === 'pdf_themes',
			);

			if (!relation) throw new Error('the owned relation pdf_templates.theme -> pdf_themes is missing or conflicting');

			const onDelete = relation.schema?.on_delete?.toUpperCase();
			const constraintName = relation.schema?.constraint_name;

			if (!constraintName) throw new Error('the owned relation pdf_templates.theme has no identifiable database constraint');
			if (onDelete === 'RESTRICT') return;
			if (onDelete !== 'SET NULL') {
				throw new Error(`the owned relation pdf_templates.theme has unsupported on_delete action "${onDelete ?? '(unknown)'}"`);
			}

			await (context.database as DatabaseLike).transaction(async (transaction) => {
				await transaction.schema.alterTable('pdf_templates', (table) => {
					table.dropForeign('theme', constraintName);
					table.foreign('theme', constraintName).references('id').inTable('pdf_themes').onDelete('RESTRICT').onUpdate('NO ACTION');
				});
			});

			const updated = await refresh();
			const verified = updated.relations.find(
				(entry) => entry.collection === 'pdf_templates' && entry.field === 'theme' && entry.related_collection === 'pdf_themes',
			);

			if (!verified || !['RESTRICT', 'NO ACTION'].includes(verified.schema?.on_delete?.toUpperCase() ?? '')) {
				throw new Error('the owned relation pdf_templates.theme delete restriction could not be verified after migration');
			}
		},

	};
}

async function hasItems(items: ItemsApi, primary: string): Promise<boolean> {
	const rows = await items.readByQuery({ limit: 1, fields: [primary] });

	return rows.length > 0;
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
			note: field.meta?.note ?? null,
			width: field.meta?.width ?? null,
			sort: field.meta?.sort ?? null,
			translations: toFieldTranslations(field.meta?.translations),
			conditions: toFieldConditions(field.meta?.conditions),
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
		},
		schema: {},
		fields: definition.fields.map((field, index) => fieldPayload(field, index)),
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
		hidden: definition.hidden ?? false,
		readonly: definition.readonly ?? false,
		required: definition.required ?? false,
		searchable: definition.searchable ?? true,
		width: definition.width ?? 'full',
		...(metaSort === undefined ? {} : { sort: metaSort }),
	};
}

/** A referenced theme cannot be deleted; this FK also protects concurrent data-API deletes. */
function relationPayload(relation: DesiredRelation): Record<string, unknown> {
	return {
		collection: relation.collection,
		field: relation.field,
		related_collection: relation.relatedCollection,
		schema: {
			on_delete: relation.onDelete ?? 'RESTRICT',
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
