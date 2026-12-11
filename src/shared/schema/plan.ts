import type {
	DesiredCollection,
	DesiredField,
	DesiredRelation,
	DesiredSchema,
	FieldAddition,
	SchemaConflict,
	SchemaPlan,
	SchemaSnapshot,
	SeedBatch,
	FieldSnapshot,
} from './types.ts';

/**
 * Decides what initialization creates, what it skips and what conflicts.
 *
 * Pure: it reads a snapshot and the definition and returns a plan. Nothing is
 * written here, so every case in the requirements — clean install, existing match,
 * mismatched field, missing field, second run, edited preset — is a plain function
 * call in a test.
 */
export function planSchema(snapshot: SchemaSnapshot, desired: DesiredSchema): SchemaPlan {
	const createCollections: DesiredCollection[] = [];
	const addFields: FieldAddition[] = [];
	const createRelations: DesiredRelation[] = [];
	const seedItems: SeedBatch[] = [];
	const skip = { collections: [] as string[], fields: [] as string[], relations: [] as string[] };
	const conflicts: SchemaConflict[] = [];

	for (const definition of desired) {
		// A collection that does not exist yet is created whole: fields, relation and
		// its preset rows all belong to that one creation.
		if (!snapshot.collections[definition.collection]) {
			createCollections.push(definition);

			for (const relation of definition.relations ?? []) createRelations.push(relation);
			if (definition.seeds) seedItems.push({ collection: definition.collection, rows: definition.seeds });

			continue;
		}

		const existing = snapshot.collections[definition.collection];

		// A collection-level mismatch makes every field comparison noise: report the
		// collection itself and leave the rest of the definition alone.
		if (existing.singleton !== definition.singleton) {
			conflicts.push({
				collection: definition.collection,
				field: null,
				location: definition.collection,
				reason: `the existing collection is ${existing.singleton ? '' : 'not '}a singleton and the bundle expects it to be ${
					definition.singleton ? '' : 'not '
				}a singleton`,
			});

			continue;
		}

		for (const field of definition.fields) {
			const current = existing.fields[field.field];

			if (!current) {
				// Additive: the collection keeps its data and gains the missing column.
				addFields.push({ collection: definition.collection, definition: field });
				continue;
			}

			const conflict = compareField(definition.collection, field, current);

			if (conflict) {
				conflicts.push(conflict);
				continue;
			}

			skip.fields.push(location(definition.collection, field.field));
		}

		for (const relation of definition.relations ?? []) {
			const current = snapshot.relations.find(
				(entry) => entry.collection === relation.collection && entry.field === relation.field,
			);

			if (!current) {
				createRelations.push(relation);
				continue;
			}

			if (current.relatedCollection !== relation.relatedCollection) {
				conflicts.push({
					collection: relation.collection,
					field: relation.field,
					location: location(relation.collection, relation.field),
					reason: `the existing relation points at "${current.relatedCollection ?? '(none)'}" and the bundle expects "${relation.relatedCollection}"`,
				});

				continue;
			}

			skip.relations.push(location(relation.collection, relation.field));
		}

		// Presets are only inserted into a theme collection that holds no rows at all.
		// A collection with rows is left untouched, so an edited or deleted preset is
		// the operator's decision and never the bundle's.
		if (definition.seeds && !existing.hasItems) {
			seedItems.push({ collection: definition.collection, rows: definition.seeds });
		}

		skip.collections.push(definition.collection);
	}

	return { createCollections, addFields, createRelations, seedItems, skip, conflicts };
}

/**
 * One sentence naming every conflict by its exact location. It is what the readiness
 * gate reports, so it becomes the message the operation and the endpoint raise.
 */
export function describeConflicts(conflicts: readonly SchemaConflict[]): string {
	const list = conflicts.map((conflict) => `${conflict.location}: ${conflict.reason}`).join('; ');

	return `schema initialization stopped because the existing schema does not match: ${list}.`;
}

/**
 * A field counts as matching when its type is the same, its Studio interface is the
 * one the definition names, and it carries every special the definition needs. Notes,
 * width and other cosmetic meta stay the operator's to change.
 */
function compareField(collection: string, desired: DesiredField, existing: FieldSnapshot): SchemaConflict | null {
	const at = location(collection, desired.field);

	if (existing.type !== desired.type) {
		return {
			collection,
			field: desired.field,
			location: at,
			reason: `the existing field is type "${existing.type}" and the bundle expects type "${desired.type}"`,
		};
	}

	if (desired.interface && existing.interface !== desired.interface) {
		return {
			collection,
			field: desired.field,
			location: at,
			reason: `the existing field uses interface "${existing.interface ?? '(none)'}" and the bundle expects interface "${desired.interface}"`,
		};
	}

	const missing = (desired.special ?? []).filter((special) => !existing.special.includes(special));

	if (missing.length > 0) {
		return {
			collection,
			field: desired.field,
			location: at,
			reason: `the existing field is missing the "${missing.join('", "')}" special`,
		};
	}

	return null;
}

function location(collection: string, field: string): string {
	return `${collection}.${field}`;
}
