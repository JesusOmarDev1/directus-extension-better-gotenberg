import type { CollectionUpdate, DesiredCollection, DesiredField, DesiredRelation, DesiredSchema, FieldUpdate, SchemaPlan, SchemaSnapshot, SeedRow, TranslationSeed } from './types.ts';

/**
 * Everything the executor needs from the host. The Directus adapter implements it;
 * tests replace it with an in-memory backend, so the executor never has to know how
 * a collection is actually created.
 */
export type SchemaPort = {
	readSnapshot(desired: DesiredSchema): Promise<SchemaSnapshot>;
	createCollection(definition: DesiredCollection): Promise<void>;
	createField(collection: string, definition: DesiredField): Promise<void>;
	updateField(update: FieldUpdate): Promise<void>;
	updateCollection(update: CollectionUpdate): Promise<void>;
	createRelation(relation: DesiredRelation): Promise<void>;
	seedItems(collection: string, rows: readonly SeedRow[]): Promise<void>;
	/** Creates missing rows and returns how many retired labels it renamed. */
	ensureTranslations(rows: readonly TranslationSeed[]): Promise<number>;
	ensureThemeDeleteRestricted(): Promise<void>;
	/** Returns how many settings rows had their optimization passes rewritten as a list. */
	migrateOptimizePasses(): Promise<number>;
	/** Returns how many integer template assignments were copied into the json field. */
	migrateCollectionTemplates(): Promise<number>;
};

/**
 * Applies a plan. A plan with any conflict applies nothing at all: idempotence and
 * "never replace existing configuration" both depend on that single guard.
 *
 * Order matters: collections first, then the fields added to existing collections,
 * then the relations those fields need, then seed rows.
 */
export async function applyPlan(plan: SchemaPlan, port: SchemaPort): Promise<void> {
	if (plan.conflicts.length > 0) return;

	for (const definition of plan.createCollections) await port.createCollection(definition);
	for (const addition of plan.addFields) await port.createField(addition.collection, addition.definition);
	for (const update of plan.updateFields) await port.updateField(update);
	for (const update of plan.updateCollections) await port.updateCollection(update);
	for (const relation of plan.createRelations) await port.createRelation(relation);
	for (const batch of plan.seedItems) await port.seedItems(batch.collection, batch.rows);
}
