import type {
	DesiredCollection,
	DesiredField,
	DesiredRelation,
	DesiredSchema,
	FieldAddition,
	FieldUpdate,
	CollectionUpdate,
	CollectionTranslation,
	FieldCondition,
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
	const warnings: string[] = [];

	for (const definition of desired) {
		const system = definition.system === true;

		// A collection that does not exist yet is created whole: fields, relation and
		// its preset rows all belong to that one creation. A system collection belongs
		// to Directus and is never created or recreated (S1).
		if (!snapshot.collections[definition.collection]) {
			if (system) {
				skip.collections.push(definition.collection);

				continue;
			}

			createCollections.push(definition);

			for (const relation of definition.relations ?? []) createRelations.push(relation);
			if (definition.seeds) seedItems.push({ collection: definition.collection, rows: definition.seeds });

			continue;
		}

		const existing = snapshot.collections[definition.collection];

		// A collection-level mismatch makes every field comparison noise: report the
		// collection itself and leave the rest of the definition alone.
		if (!system && existing.singleton !== definition.singleton) {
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

		const collectionUpdate = system ? null : collectionUpdateFor(definition, existing);

		if (collectionUpdate) updateCollections.push(collectionUpdate);

		// Groups this host does not have yet. Only their creation moves existing fields, so a
		// later arrangement is the administrator's and is never rewritten.
		const newGroups = new Set(
			definition.fields.filter((field) => isGroup(field) && !existing.fields[field.field]).map((field) => field.field),
		);

		for (const [index, field] of definition.fields.entries()) {
			const current = existing.fields[field.field];

			if (!current) {
				if (field.onlyExisting) continue;

				// Additive: the collection keeps its data and gains the missing column.
				const sort = adoptedSort(definition, index, existing.fields, newGroups);

				addFields.push({ collection: definition.collection, definition: sort === undefined ? field : { ...field, sort } });
				continue;
			}

			const conflict = compareField(definition.collection, field, current);

			if (conflict) {
				conflicts.push(conflict);
				continue;
			}

			if (!system && field.interface && keepsInterface(field, current)) {
				warnings.push(`${location(definition.collection, field.field)} uses interface "${current.interface ?? '(none)'}" instead of "${field.interface}"; the stored interface is kept.`);
			}

			const move = field.group !== undefined && newGroups.has(field.group) && !current.group ? { group: field.group, sort: index } : undefined;
			const update = fieldUpdateFor(definition.collection, field, current, system, move);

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

		// Seeds are only inserted into a collection that holds no rows at all.
		// A collection with rows is left untouched, so an edited or deleted row is
		// the operator's decision and never the bundle's.
		if (definition.seeds && !existing.hasItems) {
			seedItems.push({ collection: definition.collection, rows: definition.seeds });
		}

		skip.collections.push(definition.collection);
	}

	return { createCollections, addFields, updateFields, updateCollections, createRelations, seedItems, skip, conflicts, warnings };
}

function isGroup(field: DesiredField): boolean {
	return field.special?.includes('group') === true;
}

/**
 * The order of a field added while a collection adopts its groups; `undefined` leaves it to
 * the host, as for any other added field.
 */
function adoptedSort(
	definition: DesiredCollection,
	index: number,
	existing: Record<string, FieldSnapshot>,
	newGroups: ReadonlySet<string>,
): number | undefined {
	const field = definition.fields[index];

	if (newGroups.has(field.field)) {
		// A group the host already has keeps its stored order, so new ones declared before it
		// are numbered below it.
		let before = 0;

		for (const later of definition.fields.slice(index).filter(isGroup)) {
			const sort = existing[later.field]?.sort;

			if (newGroups.has(later.field)) before += 1;
			else if (typeof sort === 'number') return sort - before;
		}

		return index;
	}

	if (field.group === undefined) return undefined;
	if (newGroups.has(field.group)) return index;

	// A description added to a group the host already has goes above the fields in it.
	if (field.interface !== 'presentation-notice' || definition.fields[index - 1]?.field !== field.group) return undefined;

	const sorts = Object.values(existing).flatMap((member) => (member.group === field.group && typeof member.sort === 'number' ? [member.sort] : []));

	return sorts.length > 0 ? Math.min(...sorts) - 1 : index;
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
 * A field counts as matching when its type is the same and it carries every special the
 * definition needs. Interface, notes, width and other cosmetic meta are the operator's
 * to change (S14).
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

function fieldUpdateFor(
	collection: string,
	desired: DesiredField,
	existing: FieldSnapshot,
	system = false,
	move?: { group: string; sort: number },
): FieldUpdate | null {
	if (system) return systemFieldUpdateFor(collection, desired, existing);

	// Patched from the snapshot: whatever the definition leaves unspecified keeps the
	// operator's value instead of being reset to a create default. The operator owns the
	// cosmetic note and width on an existing field, including an intentional empty or null
	// value; the seeded note/width apply only when the field is created. Extra option keys,
	// existing flags and unspecified unique/indexed constraints survive; what the
	// definition names (translations, options, conditions, flags/constraints) is applied.
	const stored = existing.translations?.filter((item) => !desired.retiredTranslations?.some((retired) =>
		retired.language === item.language && retired.translation === item.translation));
	const translations = desired.translations
		? mergeFieldTranslations(stored, desired.translations)
		: existing.translations ?? undefined;
	const options = desired.options
		? mergeFieldOptions(existing.options, desired.options, desired.retiredChoices)
		: existing.options ?? undefined;
	// A new default replaces only the one an earlier release shipped, never the operator's.
	const adoptsDefault = desired.retiredDefault !== undefined && (existing.defaultValue ?? null) === desired.retiredDefault;
	const conditions = mergeFieldConditions(existing.conditions, desired.conditions);
	const definition: DesiredField = {
		...desired,
		interface: (desired.interface && !keepsInterface(desired, existing) ? desired.interface : existing.interface) ?? undefined,
		special: [...(existing.special ?? [])],
		options,
		note: existing.note,
		translations,
		...(conditions !== undefined ? { conditions } : {}),
		...(desired.validation ? {
			validation: keepsValidation(desired, existing) ? existing.validation as Record<string, unknown> : desired.validation,
			validationMessage: existing.validationMessage ?? (existing.validation ? null : desired.validationMessage),
		} : {}),
		searchable: desired.searchable ?? existing.searchable,
		hidden: desired.hidden ?? existing.hidden,
		readonly: desired.readonly ?? existing.readonly,
		required: desired.required ?? existing.required,
		nullable: desired.nullable ?? existing.nullable,
		unique: desired.unique ?? existing.unique,
		indexed: desired.indexed ?? existing.indexed,
		// Undefined leaves the stored column default alone.
		defaultValue: adoptsDefault ? desired.defaultValue : undefined,
		// A moved field takes the declared width only over the default, never a chosen one.
		width: move && (!existing.width || existing.width === 'full') ? desired.width ?? 'full' : existing.width,
		sort: move?.sort ?? desired.sort ?? existing.sort ?? undefined,
		group: move?.group,
	};
	const schema = adoptsDefault || schemaDiffers(definition, existing);

	if (!schema && sameFieldMeta(definition, existing)) return null;

	return { collection, definition, schema };
}

/**
 * The one update a system collection field ever gets (S1).
 *
 * Everything the definition does not name is copied from the snapshot, so the payload
 * the port writes carries the operator's own metadata back unchanged next to the new
 * interface. The column is only altered when a nullable/unique/indexed flag really
 * differs, which keeps the stored assignment in place on an interface adoption.
 */
function systemFieldUpdateFor(collection: string, desired: DesiredField, existing: FieldSnapshot): FieldUpdate | null {
	const translations = desired.translations
		? mergeFieldTranslations(existing.translations, desired.translations)
		: existing.translations ?? undefined;
	const conditions = mergeFieldConditions(existing.conditions, desired.conditions);
	// L17: the selector filter reaches an upgraded host only where the options are as shipped.
	const { filter, ...shipped } = desired.options ?? {};
	const adoptsFilter = filter !== undefined && sameJson(existing.options, shipped);
	const definition: DesiredField = {
		field: desired.field,
		type: existing.type,
		interface: desired.interface ?? existing.interface ?? undefined,
		special: [...existing.special],
		options: adoptsFilter ? desired.options : existing.options ?? undefined,
		note: desired.note ?? existing.note ?? undefined,
		translations,
		...(conditions !== undefined ? { conditions } : {}),
		searchable: desired.searchable ?? existing.searchable,
		hidden: desired.hidden ?? existing.hidden,
		readonly: desired.readonly ?? existing.readonly,
		required: desired.required ?? existing.required,
		nullable: desired.nullable ?? existing.nullable,
		unique: existing.unique,
		indexed: existing.indexed,
		width: existing.width ?? undefined,
		sort: desired.sort ?? existing.sort ?? undefined,
	};
	const schema = schemaDiffers(definition, existing);

	if (!schema && sameFieldMeta(definition, existing)) return null;

	return { collection, definition, schema };
}

/** Whether an owned field carries an interface the operator chose over the bundle's (S14). */
function keepsInterface(desired: DesiredField, existing: FieldSnapshot): boolean {
	return existing.interface !== desired.interface && !(desired.retiredInterface && existing.interface === desired.retiredInterface);
}

/** Whether the field carries a rule of the operator's own, which is never replaced. */
function keepsValidation(desired: DesiredField, existing: FieldSnapshot): boolean {
	return Boolean(existing.validation) && !(desired.retiredValidation && sameJson(existing.validation, desired.retiredValidation));
}

/** Operator options win over choices by value; other named options stay bundle-owned (S13). */
function mergeFieldOptions(
	existing: Record<string, unknown> | null | undefined,
	desired: Record<string, unknown>,
	retiredChoices?: readonly unknown[],
): Record<string, unknown> {
	const merged: Record<string, unknown> = { ...(existing ?? {}), ...desired };
	const current = existing?.choices;

	// A placeholder or selector filter already stored is the operator's (L17).
	for (const key of ['placeholder', 'filter']) {
		if (existing?.[key]) merged[key] = existing[key];
	}

	// A list the operator changed keeps the free and empty entry it was saved with (L23).
	if (retiredChoices && Array.isArray(current) && !sameJson(current, retiredChoices) && !sameJson(current, desired.choices)) {
		for (const key of ['allowOther', 'allowNone']) if (existing && key in existing) merged[key] = existing[key];
	}

	if (Array.isArray(current) && Array.isArray(desired.choices)) {
		// A choice list the host still holds exactly as an earlier release shipped it is the
		// bundle's to replace (L17); a customized one keeps the operator's entries first.
		if (retiredChoices && sameJson(current, retiredChoices)) {
			merged.choices = desired.choices;

			return merged;
		}

		const values = new Set(current.map((choice) => (choice as { value?: unknown }).value));

		merged.choices = [...current, ...desired.choices.filter((choice) => !values.has((choice as { value?: unknown }).value))];
	}

	return merged;
}

/** The metadata an update would write, compared with what the snapshot reported. */
function sameFieldMeta(definition: DesiredField, existing: FieldSnapshot): boolean {
	if ((definition.interface ?? null) !== existing.interface) return false;

	const translations = definition.translations ?? null;

	if (translations === null ? (existing.translations ?? null) !== null : !sameFieldTranslations(existing.translations, translations)) {
		return false;
	}

	if (!sameJson(existing.options ?? null, definition.options ?? null)) return false;
	if (!sameJson(existingConditions(existing), definition.conditions ?? null)) return false;
	if (definition.validation !== undefined) {
		if (!sameJson(existing.validation ?? null, definition.validation)) return false;
		if ((definition.validationMessage ?? null) !== (existing.validationMessage ?? null)) return false;
	}

	if ((definition.note ?? null) !== (existing.note ?? null)) return false;
	if ((definition.width ?? null) !== (existing.width ?? null)) return false;
	if ((definition.sort ?? null) !== (existing.sort ?? null)) return false;
	if (definition.group !== undefined && definition.group !== existing.group) return false;

	for (const key of ['searchable', 'hidden', 'readonly', 'required'] as const) {
		if (definition[key] !== existing[key]) return false;
	}

	return true;
}

/** A stored empty condition list means "no conditions", the same as an absent one. */
function existingConditions(existing: FieldSnapshot): readonly FieldCondition[] | null {
	return existing.conditions && existing.conditions.length > 0 ? existing.conditions : null;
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

	// L17: the native archive settings are written while the collection has no archive field
	// of its own. An administrator who chose another field (or already archived) is left alone.
	const archive = definition.archive && !existing.archiveField
		? {
				archiveField: definition.archive.field,
				archiveValue: definition.archive.value,
				unarchiveValue: definition.archive.unarchiveValue,
				archiveAppFilter: definition.archive.appFilter,
			}
		: undefined;

	// The operator owns an existing collection's note, including an intentionally empty or
	// null value. The seeded note applies only when the collection is created; managed
	// translations and the sort field still reconcile through a partial meta patch.
	if (!translationsChanged && sortField === undefined && archive === undefined) return null;

	return {
		collection: definition.collection,
		...(translationsChanged ? { translations } : {}),
		...(sortField !== undefined ? { sortField } : {}),
		...(archive !== undefined ? { archive } : {}),
	};
}

function mergeFieldConditions(
	existing: readonly FieldCondition[] | null | undefined,
	desired: readonly FieldCondition[] | undefined,
): readonly FieldCondition[] | undefined {
	if (!desired || desired.length === 0) return existing && existing.length > 0 ? [...existing] : undefined;

	const byName = new Map<string, FieldCondition>();

	for (const item of existing ?? []) byName.set(item.name, item);
	for (const item of desired) byName.set(item.name, item);

	return [...byName.values()];
}

function mergeFieldTranslations(
	existing: readonly FieldTranslation[] | null | undefined,
	desired: readonly FieldTranslation[],
): readonly FieldTranslation[] {
	const byLanguage = new Map<string, FieldTranslation>();

	for (const item of existing ?? []) byLanguage.set(item.language, item);
	for (const item of desired) if (!byLanguage.has(item.language)) byLanguage.set(item.language, item);

	return [...byLanguage.values()];
}

function mergeCollectionTranslations(
	existing: readonly CollectionTranslation[] | null | undefined,
	desired: readonly CollectionTranslation[],
): readonly CollectionTranslation[] {
	const byLanguage = new Map<string, CollectionTranslation>();

	for (const item of existing ?? []) byLanguage.set(item.language, item);
	for (const item of desired) if (!byLanguage.has(item.language)) byLanguage.set(item.language, item);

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
