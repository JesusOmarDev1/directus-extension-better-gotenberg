/**
 * Read-only inspection of the live Directus metadata. Shared by the readiness
 * check (user-facing gate) and the installer (privileged, startup only).
 */

import type { ExistingSchema, Label } from './plan.ts';

export type ReaderContext = {
	database: any;
	getSchema: (options?: { database?: any; bypassCache?: boolean }) => Promise<any>;
};

/** `translations` is a json column: tolerate drivers that hand it back as text. */
function normalizeLabels(value: unknown): Label[] {
	if (!value) return [];
	if (Array.isArray(value)) return value as Label[];
	if (typeof value === 'string') {
		try {
			return JSON.parse(value) as Label[];
		} catch {
			return [];
		}
	}
	return [];
}

export async function readExisting(context: ReaderContext): Promise<ExistingSchema> {
	const [collectionRows, fieldRows, schema] = await Promise.all([
		context.database('directus_collections').select(
			'collection',
			'singleton',
			'archive_field',
			'archive_value',
			'unarchive_value',
			'translations',
		),
		context.database('directus_fields').select(
			'collection',
			'field',
			'type',
			'interface',
			'options',
			'translations',
		),
		context.getSchema(),
	]);

	const relations = new Map<string, any>(
		(schema?.relations ?? []).map((relation: any) => [`${relation.collection}.${relation.field}`, relation]),
	);

	const collections = collectionRows.map((row: any) => ({
		collection: row.collection,
		singleton: row.singleton,
		archive_field: row.archive_field,
		archive_value: row.archive_value,
		unarchive_value: row.unarchive_value,
		translations: normalizeLabels(row.translations),
	}));

	const fields = fieldRows.map((row: any) => {
		const live = schema?.collections?.[row.collection]?.fields?.[row.field];
		const relation = relations.get(`${row.collection}.${row.field}`);
		return {
			collection: row.collection,
			field: row.field,
			type: row.type,
			nullable: live?.nullable ?? null,
			defaultValue: live?.defaultValue,
			interface: row.interface ?? null,
			options: row.options ?? null,
			translations: normalizeLabels(row.translations),
			relation: relation
				? {
						collection: relation.related_collection ?? null,
						field: relation.schema?.foreign_key_column ?? null,
						on_delete: relation.schema?.on_delete ?? null,
					}
				: null,
		};
	});

	// Preset identity lives in the rows themselves; there is nothing to read when
	// the collection does not exist yet.
	const presets = collections.some((row) => row.collection === 'pdf_themes')
		? (await context.database('pdf_themes').select('id')).map((row: any) => ({ id: row.id }))
		: [];

	return { collections, fields, presets };
}
