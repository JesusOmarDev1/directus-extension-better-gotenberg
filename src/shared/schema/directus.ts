import type { SchemaPort } from './apply.ts';
import type {
	CollectionSnapshot,
	DesiredCollection,
	DesiredField,
	DesiredRelation,
	DesiredSchema,
	FieldSnapshot,
	SchemaSnapshot,
	ThemeSeed,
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
	relations: readonly { collection: string; field: string; related_collection: string | null }[];
};

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema: unknown };

type FieldRecord = {
	field: string;
	type: string;
	meta?: { interface?: string | null; special?: string[] | null } | null;
};

type CollectionsApi = { createOne(payload: unknown): Promise<unknown> };
type FieldsApi = {
	readAll(collection: string): Promise<FieldRecord[]>;
	createField(collection: string, field: unknown, table?: unknown, options?: unknown): Promise<unknown>;
};
type RelationsApi = { createOne(relation: unknown): Promise<unknown> };
type ItemsApi = {
	createMany(rows: unknown[], options?: unknown): Promise<unknown>;
	readByQuery(query: unknown, options?: unknown): Promise<unknown[]>;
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

	return {
		async readSnapshot(desired: DesiredSchema): Promise<SchemaSnapshot> {
			const current = await refresh();
			const collections: Record<string, CollectionSnapshot> = {};

			for (const definition of desired) {
				const existing = current.collections[definition.collection];

				if (!existing) continue;

				const fieldsService = new services.FieldsService(options());
				const fields = await fieldsService.readAll(definition.collection);

				collections[definition.collection] = {
					singleton: existing.singleton,
					hasItems: await hasItems(itemsService(definition.collection), existing.primary),
					fields: toFieldSnapshots(fields),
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

			await new services.FieldsService(options()).createField(collection, field);
			await refresh();
		},

		async createRelation(relation: DesiredRelation): Promise<void> {
			await new services.RelationsService(options()).createOne(relationPayload(relation));
			await refresh();
		},

		async seedItems(collection: string, rows: readonly ThemeSeed[]): Promise<void> {
			await itemsService(collection).createMany(rows.map((row) => ({ ...row })));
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
		};
	}

	return snapshots;
}

function collectionPayload(definition: DesiredCollection): Record<string, unknown> {
	return {
		collection: definition.collection,
		meta: {
			icon: definition.icon,
			note: definition.note,
			singleton: definition.singleton,
			hidden: false,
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
			default_value: definition.defaultValue ?? null,
		},
		meta: {
			interface: definition.interface ?? null,
			options: definition.options ?? null,
			special: definition.special ? [...definition.special] : null,
			note: definition.note ?? null,
			hidden: definition.hidden ?? false,
			readonly: definition.readonly ?? false,
			required: definition.required ?? false,
			width: definition.width ?? 'full',
			sort,
		},
	};
}

/**
 * A template that lost its theme keeps existing: `SET NULL` on delete is the
 * database-level fallback. Blocking deletion of a referenced theme is the data-path
 * guard of S7, not a foreign-key cascade.
 */
function relationPayload(relation: DesiredRelation): Record<string, unknown> {
	return {
		collection: relation.collection,
		field: relation.field,
		related_collection: relation.relatedCollection,
		schema: { on_delete: 'SET NULL', on_update: 'NO ACTION' },
		meta: {
			many_collection: relation.collection,
			many_field: relation.field,
			one_collection: relation.relatedCollection,
			one_field: null,
			one_deselect_action: 'nullify',
		},
	};
}
