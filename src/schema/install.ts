/**
 * Idempotent initialization: inspect first, write second.
 *
 * Writes go through services with `accountability: null` (the privileged path)
 * and only at startup. Any conflict, or any failed write, leaves the schema
 * untouched and the generator unavailable; the operator fixes the conflict and
 * restarts Directus. A retry re-plans from the inspected schema, so it never
 * duplicates collections, fields or seeded presets.
 */

import type { CollectionSpec, FieldSpec } from './collections.ts';
import { planInstall } from './plan.ts';
import type { ExistingSchema, Plan, PlanEntry } from './plan.ts';
import { readExisting } from './read.ts';

export type InstallReport = Plan & { applied: boolean; error?: string };

export type InstallHost = {
	read: () => Promise<ExistingSchema>;
	apply: (entry: PlanEntry) => Promise<void>;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function installSchemas(host: InstallHost): Promise<InstallReport> {
	const plan = planInstall(await host.read());
	if (!plan.ready) return { ...plan, applied: false };

	const created: PlanEntry[] = [];
	try {
		for (const entry of plan.created) {
			await host.apply(entry);
			created.push(entry);
		}
	} catch (error) {
		return { ...plan, created, applied: false, ready: false, error: messageOf(error) };
	}

	return { ...plan, applied: true };
}

type DirectusContext = {
	database: any;
	services: any;
	getSchema: (options?: { database?: any; bypassCache?: boolean }) => Promise<any>;
};

const labelsTo = (labels: Record<string, string>) =>
	Object.entries(labels).map(([language, translation]) => ({ language, translation }));

function fieldPayload(spec: FieldSpec) {
	return {
		field: spec.field,
		type: spec.type,
		schema: {
			is_nullable: spec.nullable ?? true,
			...(spec.primaryKey ? { is_primary_key: true, has_auto_increment: false } : {}),
			...(spec.defaultValue !== undefined ? { default_value: spec.defaultValue } : {}),
		},
		meta: {
			interface: spec.interface ?? null,
			options: spec.options ?? null,
			special: spec.special ?? null,
			hidden: spec.hidden ?? false,
			readonly: spec.readonly ?? false,
			translations: labelsTo(spec.labels),
		},
	};
}

function collectionMeta(spec: CollectionSpec) {
	return {
		singleton: spec.singleton,
		translations: labelsTo(spec.labels).map((label) => ({
			...label,
			singular: label.translation,
			plural: label.translation,
		})),
		...(spec.archive
			? {
					archive_field: spec.archive.field,
					archive_value: spec.archive.value,
					unarchive_value: spec.archive.unarchive,
					archive_app_filter: true,
				}
			: {}),
	};
}

async function applyEntry(context: DirectusContext, entry: PlanEntry): Promise<void> {
	// Fresh overview per write: the collection or field created a moment ago is
	// not in the cached one, and the relation and item services require it.
	const schema = await context.getSchema({ database: context.database, bypassCache: true });
	const options = { knex: context.database, schema, accountability: null };

	if (entry.kind === 'collection') {
		const primaryKey = entry.spec.fields.find((field) => field.primaryKey);
		await new context.services.CollectionsService(options).createOne({
			collection: entry.spec.collection,
			meta: collectionMeta(entry.spec),
			schema: {},
			fields: primaryKey ? [fieldPayload(primaryKey)] : [],
		});
		return;
	}

	if (entry.kind === 'field') {
		await new context.services.FieldsService(options).createField(entry.collection, fieldPayload(entry.spec));
		return;
	}

	if (entry.kind === 'relation') {
		await new context.services.RelationsService(options).createOne({
			collection: entry.collection,
			field: entry.field,
			related_collection: entry.spec.collection,
			schema: { on_delete: entry.spec.on_delete },
		});
		return;
	}

	if (entry.kind === 'label') {
		// Labels are a json column on the metadata rows; the plan already merged
		// them with the labels the operator wrote.
		const table = entry.field ? 'directus_fields' : 'directus_collections';
		const where = entry.field ? { collection: entry.collection, field: entry.field } : { collection: entry.collection };
		await context.database(table).where(where).update({ translations: entry.labels });
		return;
	}

	await new context.services.ItemsService('pdf_themes', options).createOne({
		id: entry.preset.id,
		name: entry.preset.name,
		description: entry.preset.description,
		css: entry.preset.css,
		status: 'active',
	});
}

export async function installDirectus(context: DirectusContext): Promise<InstallReport> {
	return installSchemas({
		read: () => readExisting(context),
		apply: (entry) => applyEntry(context, entry),
	});
}
