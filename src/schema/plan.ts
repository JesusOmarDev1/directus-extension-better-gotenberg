/**
 * Pure planning step: compares the declarative description against an inspected
 * schema snapshot and decides what to create, what already matches, and what
 * conflicts.
 *
 * Nothing here writes. A conflict is reported, never repaired: existing data,
 * settings and edited presets keep their current shape. When there is any
 * conflict the plan is not ready and the caller must not write anything.
 */

import { COLLECTIONS, PRESETS } from './collections.ts';
import type { CollectionSpec, FieldSpec, RelationSpec } from './collections.ts';

export type Label = { language: string; translation: string };

export type ExistingCollection = {
	collection: string;
	singleton?: boolean | null;
	archive_field?: string | null;
	archive_value?: string | null;
	unarchive_value?: string | null;
	translations?: Label[] | null;
};

export type ExistingField = {
	collection: string;
	field: string;
	type: string;
	nullable?: boolean | null;
	defaultValue?: unknown;
	interface?: string | null;
	options?: Record<string, unknown> | null;
	translations?: Label[] | null;
	relation?: RelationSpec | null;
};

export type ExistingPreset = { id: string; name?: string | null; css?: string | null; status?: string | null };

export type ExistingSchema = {
	collections: ExistingCollection[];
	fields: ExistingField[];
	presets: ExistingPreset[];
};

export type PlanEntry =
	| { kind: 'collection'; collection: string; spec: CollectionSpec }
	| { kind: 'field'; collection: string; field: string; spec: FieldSpec }
	| { kind: 'relation'; collection: string; field: string; spec: RelationSpec }
	| { kind: 'label'; collection: string; field: string | null; labels: Label[] }
	| { kind: 'preset'; collection: string; preset: (typeof PRESETS)[number] };

export type ConflictCheck =
	| 'singleton'
	| 'archive'
	| 'type'
	| 'interface'
	| 'language'
	| 'nullable'
	| 'default'
	| 'relation';

export type Conflict = {
	collection: string;
	field: string | null;
	check: ConflictCheck;
	expected: unknown;
	found: unknown;
};

export type Plan = {
	ready: boolean;
	created: PlanEntry[];
	reused: PlanEntry[];
	conflicts: Conflict[];
};

const keyOf = (collection: string, field: string) => `${collection}.${field}`;

const sameValue = (expected: unknown, found: unknown): boolean => {
	if (expected === found) return true;
	if (expected === null || expected === undefined || found === null || found === undefined) return false;
	return String(expected) === String(found);
};

const sameOnDelete = (expected: string, found: string | null | undefined) =>
	String(found ?? '').toUpperCase() === expected.toUpperCase();

/** Labels keep whatever the operator edited; a language is only added when absent. */
function mergedLabels(expected: Record<string, string>, found: Label[] | null | undefined): Label[] {
	const existing = (found ?? []).map(({ language, translation }) => ({ language, translation }));
	const present = new Set(existing.map((label) => label.language));
	for (const [language, translation] of Object.entries(expected)) {
		if (!present.has(language)) existing.push({ language, translation });
	}
	return existing;
}

const missingLabels = (expected: Record<string, string>, found: Label[] | null | undefined) => {
	const present = new Set((found ?? []).map((label) => label.language));
	return Object.entries(expected).some(([language]) => !present.has(language));
};

export function formatConflict(conflict: Conflict): string {
	const where = conflict.field ? `${conflict.collection}.${conflict.field}` : conflict.collection;
	return `${where} (${conflict.check}): expected ${JSON.stringify(conflict.expected)}, found ${JSON.stringify(conflict.found)}`;
}

export function planInstall(existing: ExistingSchema, specs: CollectionSpec[] = COLLECTIONS): Plan {
	const created: PlanEntry[] = [];
	const reused: PlanEntry[] = [];
	const conflicts: Conflict[] = [];

	const collections = new Map(existing.collections.map((collection) => [collection.collection, collection]));
	const fields = new Map(existing.fields.map((field) => [keyOf(field.collection, field.field), field]));
	const presetIds = new Set(existing.presets.map((preset) => preset.id));

	for (const spec of specs) {
		const collection = collections.get(spec.collection);

		if (!collection) {
			created.push({ kind: 'collection', collection: spec.collection, spec });
			for (const fieldSpec of spec.fields) {
				// The collection entry creates the primary key with the table.
				if (fieldSpec.primaryKey) continue;
				created.push({ kind: 'field', collection: spec.collection, field: fieldSpec.field, spec: fieldSpec });
				if (fieldSpec.relation) {
					created.push({ kind: 'relation', collection: spec.collection, field: fieldSpec.field, spec: fieldSpec.relation });
				}
			}
			continue;
		}

		reused.push({ kind: 'collection', collection: spec.collection, spec });

		if (Boolean(collection.singleton) !== spec.singleton) {
			conflicts.push({
				collection: spec.collection,
				field: null,
				check: 'singleton',
				expected: spec.singleton,
				found: Boolean(collection.singleton),
			});
		}

		if (spec.archive) {
			const expected = { field: spec.archive.field, value: spec.archive.value, unarchive: spec.archive.unarchive };
			const found = {
				field: collection.archive_field ?? null,
				value: collection.archive_value ?? null,
				unarchive: collection.unarchive_value ?? null,
			};
			if (Object.entries(expected).some(([name, value]) => !sameValue(value, found[name as keyof typeof found]))) {
				conflicts.push({ collection: spec.collection, field: null, check: 'archive', expected, found });
			}
		}

		if (missingLabels(spec.labels, collection.translations)) {
			created.push({
				kind: 'label',
				collection: spec.collection,
				field: null,
				labels: mergedLabels(spec.labels, collection.translations),
			});
		}

		for (const fieldSpec of spec.fields) {
			const field = fields.get(keyOf(spec.collection, fieldSpec.field));

			if (!field) {
				created.push({ kind: 'field', collection: spec.collection, field: fieldSpec.field, spec: fieldSpec });
				if (fieldSpec.relation) {
					created.push({ kind: 'relation', collection: spec.collection, field: fieldSpec.field, spec: fieldSpec.relation });
				}
				continue;
			}

			const before = conflicts.length;

			if (field.type !== fieldSpec.type) {
				conflicts.push({ collection: spec.collection, field: fieldSpec.field, check: 'type', expected: fieldSpec.type, found: field.type });
			}
			if (fieldSpec.interface !== undefined && (field.interface ?? null) !== fieldSpec.interface) {
				conflicts.push({
					collection: spec.collection,
					field: fieldSpec.field,
					check: 'interface',
					expected: fieldSpec.interface,
					found: field.interface ?? null,
				});
			}
			if (fieldSpec.options?.language !== undefined && (field.options?.language ?? null) !== fieldSpec.options.language) {
				conflicts.push({
					collection: spec.collection,
					field: fieldSpec.field,
					check: 'language',
					expected: fieldSpec.options.language,
					found: field.options?.language ?? null,
				});
			}
			if (fieldSpec.nullable !== undefined && Boolean(field.nullable) !== fieldSpec.nullable) {
				conflicts.push({
					collection: spec.collection,
					field: fieldSpec.field,
					check: 'nullable',
					expected: fieldSpec.nullable,
					found: Boolean(field.nullable),
				});
			}
			if (fieldSpec.defaultValue !== undefined && !sameValue(fieldSpec.defaultValue, field.defaultValue)) {
				conflicts.push({
					collection: spec.collection,
					field: fieldSpec.field,
					check: 'default',
					expected: fieldSpec.defaultValue,
					found: field.defaultValue ?? null,
				});
			}
			if (fieldSpec.relation) {
				const found = field.relation ?? null;
				const matches =
					found !== null &&
					found.collection === fieldSpec.relation.collection &&
					found.field === fieldSpec.relation.field &&
					sameOnDelete(fieldSpec.relation.on_delete, found.on_delete);
				if (!matches) {
					conflicts.push({
						collection: spec.collection,
						field: fieldSpec.field,
						check: 'relation',
						expected: fieldSpec.relation,
						found,
					});
				}
			}

			// A conflicting field is reported, never re-planned: no write touches it.
			if (conflicts.length !== before) continue;

			reused.push({ kind: 'field', collection: spec.collection, field: fieldSpec.field, spec: fieldSpec });
			if (fieldSpec.relation) {
				reused.push({ kind: 'relation', collection: spec.collection, field: fieldSpec.field, spec: fieldSpec.relation });
			}
			if (missingLabels(fieldSpec.labels, field.translations)) {
				created.push({
					kind: 'label',
					collection: spec.collection,
					field: fieldSpec.field,
					labels: mergedLabels(fieldSpec.labels, field.translations),
				});
			}
		}
	}

	// Preset identity is the seeded id, never the display name: a renamed or
	// archived preset is reused and its edited CSS is left untouched.
	for (const preset of PRESETS) {
		if (presetIds.has(preset.id)) {
			reused.push({ kind: 'preset', collection: 'pdf_themes', preset });
		} else {
			created.push({ kind: 'preset', collection: 'pdf_themes', preset });
		}
	}

	return { ready: conflicts.length === 0, created, reused, conflicts };
}
