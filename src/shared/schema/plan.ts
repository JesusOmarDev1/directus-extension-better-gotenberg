import type {
	DesiredCollection,
	DesiredField,
	DesiredRelation,
	DesiredSchema,
	FieldAddition,
	FieldUpdate,
	CollectionUpdate,
	CollectionTranslation,
	FieldTranslation,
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
	const updateFields: FieldUpdate[] = [];
	const updateCollections: CollectionUpdate[] = [];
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

		const collectionUpdate = collectionUpdateFor(definition, existing);

		if (collectionUpdate) updateCollections.push(collectionUpdate);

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

			const update = fieldUpdateFor(definition.collection, field, current);

			if (update) updateFields.push(update);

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

	return { createCollections, addFields, updateFields, updateCollections, createRelations, seedItems, skip, conflicts };
}

/**
 * One sentence naming every conflict by its exact location. It is what the readiness
 * gate reports, so it becomes the message the endpoint raises.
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

function fieldUpdateFor(collection: string, desired: DesiredField, existing: FieldSnapshot): FieldUpdate | null {
	const translations = desired.translations ? mergeFieldTranslations(existing.translations, desired.translations) : undefined;
	const options = desired.options ? { ...(existing.options ?? {}), ...desired.options } : undefined;
	const metaDiffers =
		(translations !== undefined && !sameFieldTranslations(existing.translations, translations)) ||
		(options !== undefined && !sameJson(existing.options ?? {}, options)) ||
		(desired.note !== undefined && existing.note !== desired.note) ||
		(desired.searchable !== undefined && existing.searchable !== desired.searchable) ||
		(desired.hidden !== undefined && existing.hidden !== desired.hidden) ||
		(desired.readonly !== undefined && existing.readonly !== desired.readonly) ||
		(desired.required !== undefined && existing.required !== desired.required);
	const schema = schemaDiffers(desired, existing);

	if (!metaDiffers && !schema) return null;

	return {
		collection,
		definition: {
			...desired,
			...(translations !== undefined ? { translations } : {}),
			...(options !== undefined ? { options } : {}),
		},
		schema,
	};
}

function schemaDiffers(desired: DesiredField, existing: FieldSnapshot): boolean {
	if (desired.primaryKey) return false;

	if (desired.nullable !== undefined && existing.nullable !== desired.nullable) return true;
	if (desired.unique !== undefined && existing.unique !== desired.unique) return true;
	if (desired.indexed !== undefined && existing.indexed !== desired.indexed) return true;

	return false;
}

function collectionUpdateFor(definition: DesiredCollection, existing: SchemaSnapshot['collections'][string]): CollectionUpdate | null {
	const translations = definition.translations
		? mergeCollectionTranslations(existing.translations, definition.translations)
		: undefined;
	const sortField = definition.sortField && !existing.sortField ? definition.sortField : undefined;
	const translationsChanged = translations !== undefined && !sameCollectionTranslations(existing.translations, translations);
	const note = definition.note !== undefined && existing.note !== definition.note ? definition.note : undefined;

	if (!translationsChanged && sortField === undefined && note === undefined) return null;

	return {
		collection: definition.collection,
		...(note !== undefined ? { note } : {}),
		...(translationsChanged ? { translations } : {}),
		...(sortField !== undefined ? { sortField } : {}),
	};
}

function mergeFieldTranslations(
	existing: readonly FieldTranslation[] | null | undefined,
	desired: readonly FieldTranslation[],
): readonly FieldTranslation[] {
	const byLanguage = new Map<string, FieldTranslation>();

	for (const item of existing ?? []) byLanguage.set(item.language, item);
	for (const item of desired) byLanguage.set(item.language, item);

	return [...byLanguage.values()];
}

function mergeCollectionTranslations(
	existing: readonly CollectionTranslation[] | null | undefined,
	desired: readonly CollectionTranslation[],
): readonly CollectionTranslation[] {
	const byLanguage = new Map<string, CollectionTranslation>();

	for (const item of existing ?? []) byLanguage.set(item.language, item);
	for (const item of desired) byLanguage.set(item.language, item);

	return [...byLanguage.values()];
}

function sameFieldTranslations(
	existing: readonly FieldTranslation[] | null | undefined,
	desired: readonly FieldTranslation[],
): boolean {
	if (!existing || existing.length !== desired.length) return false;

	return desired.every((item) => existing.some((current) => current.language === item.language && current.translation === item.translation));
}

function sameCollectionTranslations(
	existing: readonly CollectionTranslation[] | null | undefined,
	desired: readonly CollectionTranslation[],
): boolean {
	if (!existing || existing.length !== desired.length) return false;

	return desired.every((item) => existing.some((current) =>
		current.language === item.language &&
		current.translation === item.translation &&
		current.singular === item.singular &&
		current.plural === item.plural,
	));
}

function sameJson(left: unknown, right: unknown): boolean {
	return JSON.stringify(sortKeys(left)) === JSON.stringify(sortKeys(right));
}

function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value === null || typeof value !== 'object') return value;

	return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, sortKeys(entry)]));
}

function location(collection: string, field: string): string {
	return `${collection}.${field}`;
}
