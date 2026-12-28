import test from 'node:test';
import assert from 'node:assert/strict';

import { planSchema } from '../../src/shared/schema/plan.ts';
import { applyPlan } from '../../src/shared/schema/apply.ts';
import {
	PDF_STUDIO_SCHEMA,
	SYSTEM_SCHEMA,
	TRANSLATION_STRINGS,
} from '../../src/shared/schema/definition.ts';
import { runInitialization } from '../../src/shared/schema/initialize.ts';
import { createDirectusPort } from '../../src/shared/schema/directus.ts';
import { isReady, resetReadiness } from '../../src/shared/readiness.ts';

const COLLECTION = 'directus_collections';
const DIVIDER = 'pdf_studio_divider';
const ENABLED = 'pdf_studio_enabled';
const FIELD = 'pdf_studio_template_ref';
const LEGACY = 'pdf_studio_template';
const INTERFACE = 'collection-item-dropdown';
const TEMPLATE_CONDITION = {
	name: ENABLED,
	rule: { [ENABLED]: { _neq: true } },
	readonly: true,
};

/** The field as T1 left it: a nullable integer behind the native input interface. */
function t1Field(overrides = {}) {
	return {
		type: 'integer',
		interface: 'input',
		special: [],
		options: null,
		note: null,
		translations: [
			{ language: 'es-MX', translation: 'Plantilla PDF' },
			{ language: 'en-US', translation: 'PDF Template' },
		],
		searchable: true,
		hidden: false,
		readonly: false,
		required: false,
		nullable: true,
		unique: false,
		indexed: false,
		width: 'full',
		conditions: null,
		sort: 32,
		...overrides,
	};
}

/** The assignment field as it exists after installation. */
function jsonField(overrides = {}) {
	return t1Field({ type: 'json', special: ['cast-json'], interface: INTERFACE, ...overrides });
}

function systemFields() {
	return Object.fromEntries(SYSTEM_SCHEMA[0].fields.map((field) => [field.field, fieldState(field)]));
}

function systemSnapshot(fields = {}) {
	return {
		collections: {
			[COLLECTION]: { singleton: false, hasItems: true, fields, note: null, translations: null, sortField: null },
		},
		relations: [],
	};
}

test('S1–S2: a clean install plans the divider, toggle and assignment in that order and no relation', () => {
	const plan = planSchema(systemSnapshot(), SYSTEM_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, [], 'a system collection is never created');
	assert.deepEqual(
		plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`),
		[`${COLLECTION}.${DIVIDER}`, `${COLLECTION}.${ENABLED}`, `${COLLECTION}.${FIELD}`],
	);

	const [divider, enabled, template] = plan.addFields.map((addition) => addition.definition);

	assert.equal(divider.type, 'alias');
	assert.equal(divider.interface, 'presentation-divider');
	assert.deepEqual(divider.special, ['alias', 'no-data']);
	assert.equal(divider.options?.icon, 'picture_as_pdf');
	assert.match(String(divider.options?.title), /^\$t:pdf_studio\./);
	assert.equal(divider.sort, 100);

	assert.equal(enabled.type, 'boolean');
	assert.equal(enabled.interface, 'boolean');
	assert.deepEqual(enabled.special, ['cast-boolean']);
	assert.equal(enabled.defaultValue, false);
	assert.equal(enabled.nullable, false);
	assert.equal(enabled.sort, 101);
	assert.equal(enabled.translations.find((entry) => entry.language === 'es-MX')?.translation, 'Activar PDF Studio');
	assert.equal(enabled.translations.find((entry) => entry.language === 'en-US')?.translation, 'Enable PDF Studio');

	assert.equal(template.type, 'json');
	assert.deepEqual(template.special, ['cast-json']);
	assert.deepEqual(template.options, {
		selectedCollection: 'pdf_templates',
		template: '{{name}}',
		filter: { _or: [{ archived: { _eq: false } }, { archived: { _null: true } }] },
	});
	assert.equal(template.interface, INTERFACE);
	assert.equal(template.nullable, true);
	assert.equal(template.translations.find((entry) => entry.language === 'es-MX')?.translation, 'Plantilla PDF');
	assert.equal(template.translations.find((entry) => entry.language === 'en-US')?.translation, 'PDF Template');
	assert.equal(template.sort, 102);
	assert.deepEqual(template.conditions, [TEMPLATE_CONDITION], 'the selector is natively read-only while the toggle is off');
	assert.deepEqual(plan.createRelations, [], 'the toggle and assignment are plain columns, with no foreign key');
});

test('S1: the presentation divider is above both fields and its title has es-MX and en-US seeds', () => {
	const fields = SYSTEM_SCHEMA[0].fields;

	assert.deepEqual(fields.map((field) => field.field), [DIVIDER, ENABLED, LEGACY, FIELD]);
	assert.equal(fields[0].interface, 'presentation-divider');
	assert.equal(fields[0].options?.icon, 'picture_as_pdf');

	const key = String(fields[0].options?.title).replace(/^\$t:/, '');

	for (const language of ['es-MX', 'en-US']) {
		const row = TRANSLATION_STRINGS.find((entry) => entry.key === key && entry.language === language);

		assert.ok(row, `${key} has a ${language} translation seed`);
		assert.ok(row.value.trim().length > 0, `${key} has non-empty ${language} text`);
	}
	assert.ok(
		TRANSLATION_STRINGS.some((entry) => entry.key === key && entry.language === 'es-MX' && /PDF Studio/.test(entry.value)),
		'the divider title names PDF Studio',
	);
});

test('S1–S2: the system collection carries exactly the divider, toggle and assignment fields', () => {
	assert.deepEqual(SYSTEM_SCHEMA.map((collection) => collection.collection), [COLLECTION]);
	assert.equal(SYSTEM_SCHEMA[0].system, true);
	assert.equal(SYSTEM_SCHEMA[0].fields.some((field) => field.field === 'hideLabel'), false);
});

test('S1: a system collection the host does not expose is skipped instead of recreated', () => {
	const plan = planSchema({ collections: {}, relations: [] }, SYSTEM_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, []);
	assert.deepEqual(plan.addFields, []);
	assert.deepEqual(plan.skip.collections, [COLLECTION]);
});

test('S1–S2: the integer column is hidden in place and keeps its metadata while the json field is added', () => {
	const snapshot = systemSnapshot({
		[LEGACY]: t1Field({
			options: { iconRight: 'description' },
			note: 'Operator note',
			width: 'half',
			translations: [
				{ language: 'es-MX', translation: 'Plantilla PDF' },
				{ language: 'en-US', translation: 'PDF Template' },
				{ language: 'fr-FR', translation: 'Modèle PDF' },
			],
		}),
	});

	const plan = planSchema(snapshot, SYSTEM_SCHEMA);

	assert.deepEqual(plan.conflicts, [], 'an interface adoption is an update, not a conflict');
	assert.deepEqual(
		plan.addFields.map((addition) => addition.definition.field),
		[DIVIDER, ENABLED, FIELD],
		'the integer column is not recreated',
	);
	assert.equal(plan.updateFields.length, 1);

	const update = plan.updateFields[0];

	assert.equal(update.collection, COLLECTION);
	assert.equal(update.definition.field, LEGACY);
	assert.equal(update.definition.interface, 'input');
	assert.equal(update.schema, false, 'the column is not altered, so its stored assignment survives');
	assert.equal(update.definition.note, 'Operator note');
	assert.equal(update.definition.width, 'half');
	assert.equal(update.definition.hidden, true);
	assert.deepEqual(update.definition.options, { iconRight: 'description' });
	assert.deepEqual(update.definition.special, []);
	assert.equal(update.definition.nullable, true);
	assert.equal(update.definition.sort, 32);
	assert.ok(
		update.definition.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'Modèle PDF'),
		'labels in other languages are kept',
	);
});

test('S1–S2: existing operator conditions on the assignment field survive next to the toggle condition', () => {
	const operatorCondition = {
		name: 'operator_note',
		rule: { note: { _nnull: true } },
		readonly: true,
		required: false,
		options: { icon: 'lock' },
		clear_hidden_value_on_save: true,
	};
	const snapshot = systemSnapshot({
		[FIELD]: jsonField({ conditions: [operatorCondition] }),
	});

	const plan = planSchema(snapshot, SYSTEM_SCHEMA);
	const update = plan.updateFields.find((entry) => entry.definition.field === FIELD);

	assert.ok(update, 'the missing toggle condition updates the existing assignment field');
	assert.deepEqual(update.definition.conditions, [operatorCondition, TEMPLATE_CONDITION]);
	assert.equal(update.schema, false);
});

test('S1–S2: only the three managed fields are ordered; unrelated fields are neither updated nor moved', () => {
	const unrelated = t1Field({ type: 'string', interface: 'input', sort: 40 });
	const snapshot = systemSnapshot({
		collection: t1Field({ type: 'string', interface: 'input', sort: 2 }),
		[FIELD]: jsonField({ sort: 32 }),
		unrelated,
	});

	const plan = planSchema(snapshot, SYSTEM_SCHEMA);

	assert.deepEqual(plan.addFields.map((addition) => addition.definition.field), [DIVIDER, ENABLED]);
	assert.deepEqual(plan.addFields.map((addition) => addition.definition.sort), [100, 101]);
	assert.deepEqual(plan.updateFields.map((entry) => entry.definition.field), [FIELD]);
	assert.equal(plan.updateFields[0].definition.sort, 102);
	assert.equal(plan.updateFields.some((entry) => entry.definition.field === 'unrelated'), false);
	assert.equal(plan.updateFields.some((entry) => entry.definition.field === 'collection'), false);
});

test('S1: a divider with a null alias schema updates only its sort metadata and plans no schema change', () => {
	const snapshot = systemSnapshot({
		[DIVIDER]: systemFields()[DIVIDER],
		[ENABLED]: systemFields()[ENABLED],
		[FIELD]: systemFields()[FIELD],
	});
	snapshot.collections[COLLECTION].fields[DIVIDER].sort = 10;

	const plan = planSchema(snapshot, SYSTEM_SCHEMA);

	assert.equal(plan.updateFields.length, 1);
	assert.equal(plan.updateFields[0].definition.field, DIVIDER);
	assert.equal(plan.updateFields[0].definition.sort, 100);
	assert.equal(plan.updateFields[0].schema, false, 'a null alias column never becomes a column alteration');
});

test('S1–S2: a second run after the system fields match plans nothing', () => {
	const snapshot = systemSnapshot(systemFields());

	const plan = planSchema(snapshot, SYSTEM_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.addFields, []);
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(plan.updateCollections, [], 'the system collection metadata is never rewritten');
	assert.deepEqual(plan.skip.collections, [COLLECTION]);
	assert.deepEqual(plan.skip.fields.slice().sort(), [
		`${COLLECTION}.${DIVIDER}`,
		`${COLLECTION}.${ENABLED}`,
		`${COLLECTION}.${LEGACY}`,
		`${COLLECTION}.${FIELD}`,
	].sort());
});

test('S1: a mismatched type on the system field conflicts instead of being replaced', () => {
	const snapshot = systemSnapshot({ [FIELD]: jsonField({ type: 'text' }) });

	const plan = planSchema(snapshot, SYSTEM_SCHEMA);

	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].location, `${COLLECTION}.${FIELD}`);
	assert.match(plan.conflicts[0].reason, /type "text"/);
});

/** A port that behaves like the parts of Directus the initialization pass touches. */
function fakePort(state, writes) {
	return {
		async readSnapshot(desired) {
			const collections = {};

			for (const definition of desired) {
				const existing = state.collections[definition.collection];

				if (!existing) continue;

				collections[definition.collection] = {
					singleton: existing.singleton,
					hasItems: (state.items[definition.collection] ?? []).length > 0,
					fields: structuredClone(existing.fields),
					note: existing.note ?? null,
					translations: existing.translations ?? null,
					sortField: existing.sortField ?? null,
					archiveField: existing.archiveField ?? null,
				};
			}

			return { collections, relations: (state.relations ?? []).map((relation) => ({ ...relation })) };
		},
		async createCollection(definition) {
			writes.push(`createCollection:${definition.collection}`);
			state.collections[definition.collection] = {
				singleton: definition.singleton,
				fields: Object.fromEntries(definition.fields.map((field) => [field.field, fieldState(field)])),
			};
			state.items[definition.collection] = [];
		},
		async createField(collection, definition) {
			writes.push(`createField:${collection}.${definition.field}`);
			state.collections[collection].fields[definition.field] = fieldState(definition);
		},
		async updateField(update) {
			writes.push(`updateField:${update.collection}.${update.definition.field}`);
			state.collections[update.collection].fields[update.definition.field] = {
				...state.collections[update.collection].fields[update.definition.field],
				...fieldState(update.definition),
				defaultValue: update.definition.defaultValue ?? state.collections[update.collection].fields[update.definition.field].defaultValue,
			};
		},
		async updateCollection(update) {
			writes.push(`updateCollection:${update.collection}`);
			if (update.archive) state.collections[update.collection].archiveField = update.archive.archiveField;
		},
		async createRelation(relation) {
			writes.push(`createRelation:${relation.collection}.${relation.field}`);
			state.relations.push({
				collection: relation.collection,
				field: relation.field,
				relatedCollection: relation.relatedCollection,
			});
		},
		async seedItems(collection, rows) {
			writes.push(`seedItems:${collection}`);
			state.items[collection] = [...rows];
		},
		async ensureTranslations() {},
		async migrateOptimizePasses() {
			return 0;
		},
		async ensureThemeDeleteRestricted() {},
	};
}

function fieldState(field) {
	return {
		type: field.type,
		interface: field.interface ?? null,
		defaultValue: field.defaultValue ?? null,
		special: [...(field.special ?? [])],
		options: field.options ?? null,
		note: field.note ?? null,
		translations: field.translations ?? null,
		validation: field.validation ?? null,
		validationMessage: field.validationMessage ?? null,
		searchable: field.searchable ?? true,
		hidden: field.hidden ?? false,
		readonly: field.readonly ?? false,
		required: field.required ?? false,
		nullable: field.nullable ?? true,
		unique: field.unique ?? false,
		indexed: field.indexed ?? false,
		width: field.width ?? 'full',
		conditions: field.conditions ?? null,
		sort: field.sort ?? null,
	};
}

/** An installed instance plus Directus's own `directus_collections` collection. */
function installedState(systemFields) {
	const collections = {};
	const items = {};

	for (const definition of PDF_STUDIO_SCHEMA) {
		collections[definition.collection] = {
			singleton: definition.singleton,
			fields: Object.fromEntries(definition.fields.map((field) => [field.field, fieldState(field)])),
			note: definition.note,
			translations: definition.translations ?? null,
			sortField: definition.sortField ?? null,
			archiveField: definition.archive?.field ?? null,
		};
		items[definition.collection] = definition.seeds ? definition.seeds.map((row) => structuredClone(row)) : [];
	}

	collections[COLLECTION] = { singleton: false, fields: systemFields };
	items[COLLECTION] = [{ collection: 'invoices' }];

	const relations = PDF_STUDIO_SCHEMA.flatMap((definition) =>
		(definition.relations ?? []).map((relation) => ({
			collection: relation.collection,
			field: relation.field,
			relatedCollection: relation.relatedCollection,
		})),
	);

	return { collections, items, relations };
}

test('S1–S2: startup adds the divider, toggle and assignment to directus_collections and never creates the collection', async () => {
	resetReadiness();

	const state = installedState({ collection: { ...fieldState({ field: 'collection', type: 'string', interface: 'input' }), width: 'half' } });
	const writes = [];

	await runInitialization(fakePort(state, writes));

	assert.deepEqual(
		writes.filter((write) => write.includes(COLLECTION)),
		[
			`createField:${COLLECTION}.${DIVIDER}`,
			`createField:${COLLECTION}.${ENABLED}`,
			`createField:${COLLECTION}.${FIELD}`,
		],
	);
	assert.equal(state.collections[COLLECTION].fields[DIVIDER].interface, 'presentation-divider');
	assert.deepEqual(state.collections[COLLECTION].fields[DIVIDER].special, ['alias', 'no-data']);
	assert.equal(state.collections[COLLECTION].fields[ENABLED].type, 'boolean');
	assert.equal(state.collections[COLLECTION].fields[ENABLED].nullable, false);
	assert.deepEqual(state.collections[COLLECTION].fields[ENABLED].special, ['cast-boolean']);
	assert.equal(state.collections[COLLECTION].fields[FIELD].interface, INTERFACE);
	assert.equal(state.collections[COLLECTION].fields[FIELD].nullable, true);
	assert.deepEqual(state.collections[COLLECTION].fields[FIELD].conditions, [TEMPLATE_CONDITION]);
	assert.equal(state.collections[COLLECTION].fields.collection.width, 'half', 'other system fields are untouched');
	assert.equal(isReady(), true);
});

test('S1–S2: startup upgrades an integer assignment field: hides it, adds the json field, preserves metadata and repeats nothing', async () => {
	resetReadiness();

	const state = installedState({
		collection: { ...fieldState({ field: 'collection', type: 'string', interface: 'input' }), width: 'half' },
		[LEGACY]: t1Field({ note: 'Operator note', width: 'half', options: { iconRight: 'description' } }),
	});
	const writes = [];

	await runInitialization(fakePort(state, writes));

	assert.deepEqual(
		writes.filter((write) => write.includes(COLLECTION)),
		[
			`createField:${COLLECTION}.${DIVIDER}`,
			`createField:${COLLECTION}.${ENABLED}`,
			`createField:${COLLECTION}.${FIELD}`,
			`updateField:${COLLECTION}.${LEGACY}`,
		],
		'the integer column is kept and only its metadata changes',
	);
	assert.equal(state.collections[COLLECTION].fields[FIELD].interface, INTERFACE);
	assert.equal(state.collections[COLLECTION].fields[LEGACY].interface, 'input');
	assert.equal(state.collections[COLLECTION].fields[LEGACY].hidden, true);
	assert.equal(state.collections[COLLECTION].fields[LEGACY].type, 'integer');
	assert.equal(state.collections[COLLECTION].fields[LEGACY].note, 'Operator note');
	assert.equal(state.collections[COLLECTION].fields[LEGACY].width, 'half');
	assert.deepEqual(state.collections[COLLECTION].fields[LEGACY].options, { iconRight: 'description' });
	assert.deepEqual(state.collections[COLLECTION].fields[FIELD].conditions, [TEMPLATE_CONDITION]);
	assert.deepEqual(state.items[COLLECTION], [{ collection: 'invoices' }], 'the collection meta rows are untouched');
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(fakePort(state, secondRun));

	assert.deepEqual(secondRun, [], 'a restart writes nothing');
});

test('S1: startup never creates directus_collections when the host does not list it', async () => {
	resetReadiness();

	const state = installedState(undefined);
	delete state.collections[COLLECTION];

	const writes = [];

	await runInitialization(fakePort(state, writes));

	assert.ok(!writes.some((write) => write.includes(COLLECTION)), 'nothing is written to the system collection');
	assert.equal(isReady(), true);
});

test('S1: the port reads the system field as metadata only and never as collection items', async () => {
	const fieldPayloads = [];
	const context = {
		database: {},
		async getSchema() {
			return {
				collections: { [COLLECTION]: { primary: 'collection', singleton: false } },
				relations: [],
			};
		},
		services: {
			FieldsService: class {
				async readAll() {
					return [{
						field: FIELD,
						type: 'integer',
						meta: {
							interface: 'input',
							special: null,
							options: { iconRight: 'description' },
							note: 'Operator note',
							width: 'half',
							conditions: [{
								name: 'operator_note',
								rule: { note: { _nnull: true } },
								readonly: true,
								required: false,
								options: { icon: 'lock' },
								clear_hidden_value_on_save: true,
							}],
							sort: 32,
							translations: [{ language: 'es-MX', translation: 'Plantilla PDF' }],
						},
						schema: { is_nullable: true },
					}];
				}

				async updateField(collection, payload) {
					fieldPayloads.push({ collection, payload });
				}

				async createField(collection, payload) {
					fieldPayloads.push({ collection, payload });
				}
			},
			CollectionsService: class {
				async readByQuery() {
					return [{ collection: COLLECTION, meta: { note: null, translations: null, sort_field: null } }];
				}
			},
			ItemsService: class {
				constructor() {
					throw new Error('the system collection is never read as items');
				}
			},
		},
		logger: { info() {}, error() {} },
	};

	const port = createDirectusPort(context);
	const snapshot = await port.readSnapshot(SYSTEM_SCHEMA);
	const field = snapshot.collections[COLLECTION].fields[FIELD];

	assert.equal(field.interface, 'input');
	assert.equal(field.width, 'half');
	assert.deepEqual(field.conditions, [{
		name: 'operator_note',
		rule: { note: { _nnull: true } },
		readonly: true,
		required: false,
		options: { icon: 'lock' },
		clear_hidden_value_on_save: true,
	}]);
	assert.equal(field.sort, 32);
	assert.equal(snapshot.collections[COLLECTION].hasItems, false);

	await port.updateField({
		collection: COLLECTION,
		definition: {
			field: FIELD,
			type: 'integer',
			interface: INTERFACE,
			nullable: true,
			options: { iconRight: 'description' },
			note: 'Operator note',
			width: 'half',
			special: [],
			conditions: [TEMPLATE_CONDITION],
			translations: [{ language: 'es-MX', translation: 'Plantilla PDF' }],
		},
		schema: false,
	});

	assert.equal(fieldPayloads.length, 1);
	assert.equal(fieldPayloads[0].collection, COLLECTION);
	assert.equal(fieldPayloads[0].payload.meta.interface, INTERFACE);
	assert.equal(fieldPayloads[0].payload.meta.note, 'Operator note');
	assert.equal(fieldPayloads[0].payload.meta.width, 'half');
	assert.deepEqual(fieldPayloads[0].payload.meta.options, { iconRight: 'description' });
	assert.deepEqual(fieldPayloads[0].payload.meta.conditions, [TEMPLATE_CONDITION]);
	assert.equal('schema' in fieldPayloads[0].payload, false, 'the column is never altered for an interface adoption');
});

test('S1–S2: the port creates the divider and boolean toggle with native alias, icon and cast-boolean metadata', async () => {
	const payloads = [];
	const context = {
		database: {},
		async getSchema() {
			return {
				collections: { [COLLECTION]: { primary: 'collection', singleton: false } },
				relations: [],
			};
		},
		services: {
			FieldsService: class {
				async createField(collection, payload) {
					payloads.push({ collection, payload });
				}
			},
			CollectionsService: class {},
			ItemsService: class {
				constructor() {
					throw new Error('the system collection is never read as items');
				}
			},
		},
		logger: { info() {}, error() {} },
	};
	const port = createDirectusPort(context);
	const [divider, enabled] = SYSTEM_SCHEMA[0].fields;

	await port.createField(COLLECTION, divider);
	await port.createField(COLLECTION, enabled);

	assert.equal(payloads[0].payload.type, 'alias');
	assert.equal(payloads[0].payload.meta.interface, 'presentation-divider');
	assert.deepEqual(payloads[0].payload.meta.special, ['alias', 'no-data']);
	assert.equal(payloads[0].payload.meta.options.icon, 'picture_as_pdf');
	assert.match(String(payloads[0].payload.meta.options.title), /^\$t:pdf_studio\./);

	assert.equal(payloads[1].payload.type, 'boolean');
	assert.equal(payloads[1].payload.meta.interface, 'boolean');
	assert.deepEqual(payloads[1].payload.meta.special, ['cast-boolean']);
	assert.equal(payloads[1].payload.schema.default_value, false);
	assert.equal(payloads[1].payload.schema.is_nullable, false);
	assert.equal(payloads[0].payload.meta.sort, 100);
	assert.equal(payloads[1].payload.meta.sort, 101);
});

test('S1–S2: omitting field conditions keeps operator conditions and sort out of unrelated payloads', async () => {
	const payloads = [];
	const context = {
		database: {},
		async getSchema() {
			return {
				collections: { [COLLECTION]: { primary: 'collection', singleton: false } },
				relations: [],
			};
		},
		services: {
			FieldsService: class {
				async updateField(collection, payload) {
					payloads.push({ collection, payload });
				}
				async createField(collection, payload) {
					payloads.push({ collection, payload });
				}
			},
			CollectionsService: class {},
			ItemsService: class {
				constructor() {
					throw new Error('the system collection is never read as items');
				}
			},
		},
		logger: { info() {}, error() {} },
	};
	const port = createDirectusPort(context);

	await port.updateField({
		collection: COLLECTION,
		definition: { field: 'collection', type: 'string', interface: 'input' },
		schema: false,
	});
	await port.createField(COLLECTION, { field: DIVIDER, type: 'alias', interface: 'presentation-divider' });

	assert.equal('conditions' in payloads[0].payload.meta, false, 'an undefined condition never resets existing operator conditions');
	assert.equal('sort' in payloads[0].payload.meta, false, 'an unrelated field is never given a sort');
	assert.equal('conditions' in payloads[1].payload.meta, false, 'an undefined condition is omitted on create too');
});

test('S1–S2: an upgrade sends explicit meta.sort for the three managed fields only and is idempotent', async () => {
	const operatorCondition = { name: 'operator_note', rule: { note: { _nnull: true } }, readonly: true };
	const state = {
		fields: [
			{ field: 'collection', type: 'string', meta: { interface: 'input', sort: 2, special: null }, schema: { is_nullable: true } },
			{
				field: FIELD,
				type: 'json',
				meta: {
					interface: 'input',
					special: ['cast-json'],
					options: { iconRight: 'description' },
					note: 'Operator note',
					width: 'half',
					translations: [{ language: 'es-MX', translation: 'Plantilla PDF' }],
					conditions: [operatorCondition],
					sort: 32,
				},
				schema: { is_nullable: true },
			},
			{ field: 'unrelated', type: 'string', meta: { interface: 'input', sort: 40, special: null }, schema: { is_nullable: true } },
		],
	};
	const writes = [];
	const context = {
		database: {},
		async getSchema() {
			return {
				collections: { [COLLECTION]: { primary: 'collection', singleton: false } },
				relations: [],
			};
		},
		services: {
			FieldsService: class {
				async readAll() {
					return structuredClone(state.fields);
				}
				async createField(collection, payload) {
					writes.push({ kind: 'createField', collection, payload });
					state.fields.push({ field: payload.field, type: payload.type, meta: structuredClone(payload.meta), schema: structuredClone(payload.schema) });
				}
				async updateField(collection, payload) {
					writes.push({ kind: 'updateField', collection, payload });
					const existing = state.fields.find((field) => field.field === payload.field);
					existing.meta = structuredClone(payload.meta);
					if (payload.schema) existing.schema = structuredClone(payload.schema);
				}
			},
			CollectionsService: class {
				async readByQuery() {
					return [{ collection: COLLECTION, meta: { note: null, translations: null, sort_field: null } }];
				}
			},
			ItemsService: class {
				constructor() {
					throw new Error('the system collection is never read as items');
				}
			},
		},
		logger: { info() {}, error() {} },
	};
	const port = createDirectusPort(context);

	await applyPlan(planSchema(await port.readSnapshot(SYSTEM_SCHEMA), SYSTEM_SCHEMA), port);

	assert.deepEqual(writes.map((write) => `${write.kind}:${write.payload.field}`), [
		`createField:${DIVIDER}`,
		`createField:${ENABLED}`,
		`updateField:${FIELD}`,
	], 'the existing template is updated while unrelated fields are untouched');
	assert.deepEqual(writes.map((write) => write.payload.meta.sort), [100, 101, 102]);

	const templateUpdate = writes[2].payload;
	assert.deepEqual(templateUpdate.meta.options, { iconRight: 'description' });
	assert.equal(templateUpdate.meta.note, 'Operator note');
	assert.equal(templateUpdate.meta.width, 'half');
	assert.deepEqual(templateUpdate.meta.conditions, [operatorCondition, TEMPLATE_CONDITION]);
	assert.equal('schema' in templateUpdate, false, 'the assignment column and stored value are preserved');
	assert.equal(state.fields.find((field) => field.field === 'unrelated').meta.sort, 40, 'unrelated field sort is untouched');
	assert.equal(state.fields.find((field) => field.field === 'collection').meta.sort, 2, 'built-in field sort is untouched');

	const second = [];
	const secondContext = { ...context, services: { ...context.services, FieldsService: class extends context.services.FieldsService {
		async createField(collection, payload) { second.push(`createField:${payload.field}`); return super.createField(collection, payload); }
		async updateField(collection, payload) { second.push(`updateField:${payload.field}`); return super.updateField(collection, payload); }
	} } };
	const secondPort = createDirectusPort(secondContext);

	await applyPlan(planSchema(await secondPort.readSnapshot(SYSTEM_SCHEMA), SYSTEM_SCHEMA), secondPort);

	assert.deepEqual(second, [], 'a second run writes nothing once the explicit sorts and conditions match');
});
