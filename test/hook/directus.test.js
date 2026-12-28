import test from 'node:test';
import assert from 'node:assert/strict';

import { createDirectusPort } from '../../src/shared/schema/directus.ts';
import { planSchema } from '../../src/shared/schema/plan.ts';
import { PDF_STUDIO_SCHEMA, SYSTEM_SCHEMA, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';

function harness(onDelete = 'SET NULL', reportedAfterMigration = null, rawResult = null) {
	let action = onDelete;
	let migrated = false;
	const migrations = [];
	const rawCalls = [];
	const context = {
		database: {
			async raw(sql, bindings) {
				rawCalls.push({ sql, bindings });

				if (typeof rawResult === 'function') return rawResult(sql, bindings);

				return rawResult ?? { rows: [] };
			},
			async transaction(callback) {
				await callback({
					schema: {
						alterTable(tableName, alter) {
							const operations = [];
							const foreign = {
								references(column) { operations.push(['references', column]); return foreign; },
								inTable(table) { operations.push(['inTable', table]); return foreign; },
								onDelete(value) { operations.push(['onDelete', value]); action = value; return foreign; },
								onUpdate(value) { operations.push(['onUpdate', value]); return foreign; },
							};
							alter({ dropForeign: (...args) => operations.push(['dropForeign', ...args]), foreign: (...args) => { operations.push(['foreign', ...args]); return foreign; } });
							migrated = true;
							migrations.push({ tableName, operations });
						},
					},
				});
			},
		},
		async getSchema() {
			return {
				collections: {},
				relations: [{
					collection: 'pdf_templates', field: 'theme', related_collection: 'pdf_themes',
					schema: {
						constraint_name: 'pdf_templates_theme_foreign',
						on_delete: migrated && reportedAfterMigration !== null ? reportedAfterMigration : action,
					},
				}],
			};
		},
		services: {
			RelationsService: class {
				async createOne(payload) { context.createdRelation = payload; }
			},
		},
		logger: { info() {}, error() {} },
	};

	return { port: createDirectusPort(context), migrations, context, rawCalls };
}

/** One row shaped like PostgreSQL's pg_constraint verification query. */
function nonDeferrableNoActionRow(overrides = {}) {
	return {
		constraint_name: 'pdf_templates_theme_foreign',
		constraint_type: 'f',
		is_deferrable: false,
		is_deferred: false,
		delete_action: 'a',
		table_matches: true,
		target_matches: true,
		local_column: 'theme',
		foreign_column: 'id',
		...overrides,
	};
}

test('S2: templates may still be saved without selecting a theme', () => {
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const theme = templates.fields.find((field) => field.field === 'theme');

	assert.notEqual(theme.required, true);
	assert.notEqual(theme.nullable, false);
});

test('S16: a user audit relation is created with SET NULL semantics and keeps its relation metadata', async () => {
	const { port, context } = harness('RESTRICT');

	await port.createRelation({ collection: 'pdf_templates', field: 'user_created', relatedCollection: 'directus_users', onDelete: 'SET NULL', onUpdate: 'NO ACTION' });

	assert.deepEqual(context.createdRelation.schema, { on_delete: 'SET NULL', on_update: 'NO ACTION' });
	assert.equal(context.createdRelation.meta.one_collection, 'directus_users');
});

test('S2: a new owned relation is created with restrictive delete semantics', async () => {
	const { port, context } = harness('RESTRICT');

	await port.createRelation({ collection: 'pdf_templates', field: 'theme', relatedCollection: 'pdf_themes' });

	assert.deepEqual(context.createdRelation.schema, { on_delete: 'RESTRICT', on_update: 'NO ACTION' });
});

test('S1: the logo relation uses native Directus file relation metadata and SET NULL on delete', async () => {
	const { port, context } = harness('RESTRICT');
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const relation = (templates.relations ?? []).find((entry) => entry.field === 'logo');

	assert.ok(relation, 'pdf_templates declares a logo relation');
	assert.equal(relation.relatedCollection, 'directus_files');
	assert.equal(relation.onDelete, 'SET NULL');
	assert.equal(relation.onUpdate, 'NO ACTION');

	await port.createRelation(relation);

	assert.deepEqual(context.createdRelation.schema, { on_delete: 'SET NULL', on_update: 'NO ACTION' });
	assert.deepEqual(context.createdRelation.meta, {
		many_collection: 'pdf_templates',
		many_field: 'logo',
		one_collection: 'directus_files',
		one_field: null,
		one_deselect_action: 'nullify',
	});
});

test('S2: existing SET NULL FK transitions transactionally to RESTRICT without changing rows', async () => {
	const { port, migrations, rawCalls } = harness('SET NULL');

	await port.ensureThemeDeleteRestricted();

	assert.equal(migrations.length, 1);
	assert.equal(migrations[0].tableName, 'pdf_templates');
	assert.deepEqual(migrations[0].operations.slice(0, 2), [
		['dropForeign', 'theme', 'pdf_templates_theme_foreign'],
		['foreign', 'theme', 'pdf_templates_theme_foreign'],
	]);
	assert.ok(migrations[0].operations.some((operation) => operation[0] === 'onDelete' && operation[1] === 'RESTRICT'));
	assert.deepEqual(rawCalls, [], 'RESTRICT verification does not query pg_constraint');
});

test('S2: an already restrictive FK is an idempotent no-op without a pg_constraint read', async () => {
	const { port, migrations, rawCalls } = harness('RESTRICT');

	await port.ensureThemeDeleteRestricted();
	assert.deepEqual(migrations, []);
	assert.deepEqual(rawCalls, []);
});

test('S2: an unexpected FK action fails closed without schema writes', async () => {
	const { port, migrations, rawCalls } = harness('CASCADE');

	await assert.rejects(() => port.ensureThemeDeleteRestricted(), /unsupported on_delete action "CASCADE"/);
	assert.deepEqual(migrations, []);
	assert.deepEqual(rawCalls, []);
});

test('S2: a proven non-deferrable NO ACTION FK is accepted without DDL', async () => {
	const { port, migrations, rawCalls } = harness('NO ACTION', null, { rows: [nonDeferrableNoActionRow()] });

	await port.ensureThemeDeleteRestricted();

	assert.deepEqual(migrations, [], 'a verified non-deferrable constraint needs no migration');
	assert.equal(rawCalls.length, 1, 'exactly one narrowly scoped pg_constraint read');

	const [{ sql, bindings }] = rawCalls;

	assert.match(sql, /pg_constraint/);
	assert.match(sql, /to_regclass\(\?\)/);
	assert.match(sql, /con\.conname = \?/);
	assert.match(sql, /con\.contype = \?/);
	assert.match(sql, /con\.confdeltype = \?/);
	assert.doesNotMatch(sql, /pdf_templates|pdf_themes|pdf_templates_theme_foreign/, 'table, target and constraint name are bound, not interpolated');
	assert.deepEqual(bindings, [
		'pdf_templates',
		'pdf_themes',
		'pdf_templates_theme_foreign',
		'f',
		'a',
		'pdf_templates',
		'pdf_themes',
		'theme',
		'id',
	]);
});

test('S2: a deferrable NO ACTION FK fails closed without schema writes', async () => {
	for (const row of [
		nonDeferrableNoActionRow({ is_deferrable: true }),
		nonDeferrableNoActionRow({ is_deferrable: true, is_deferred: true }),
		nonDeferrableNoActionRow({ is_deferred: true }),
	]) {
		const { port, migrations, rawCalls } = harness('NO ACTION', null, { rows: [row] });

		await assert.rejects(
			() => port.ensureThemeDeleteRestricted(),
			/NO ACTION delete rule that is not a verified non-deferrable constraint/,
		);
		assert.deepEqual(migrations, []);
		assert.equal(rawCalls.length, 1);
	}
});

test('S2: a missing or mismatched NO ACTION constraint fails closed without schema writes', async () => {
	const cases = [
		['no row', { rows: [] }],
		['wrong constraint name', { rows: [nonDeferrableNoActionRow({ constraint_name: 'other_foreign' })] }],
		['wrong constraint type', { rows: [nonDeferrableNoActionRow({ constraint_type: 'p' })] }],
		['wrong delete action', { rows: [nonDeferrableNoActionRow({ delete_action: 'r' })] }],
		['wrong table', { rows: [nonDeferrableNoActionRow({ table_matches: false })] }],
		['wrong target', { rows: [nonDeferrableNoActionRow({ target_matches: false })] }],
		['wrong local column', { rows: [nonDeferrableNoActionRow({ local_column: 'other' })] }],
		['wrong foreign column', { rows: [nonDeferrableNoActionRow({ foreign_column: 'other' })] }],
		['multiple rows', { rows: [nonDeferrableNoActionRow(), nonDeferrableNoActionRow()] }],
		['unrecognized result shape', { unexpected: true }],
	];

	for (const [label, result] of cases) {
		const { port, migrations, rawCalls } = harness('NO ACTION', null, result);

		await assert.rejects(
			() => port.ensureThemeDeleteRestricted(),
			/NO ACTION delete rule that is not a verified non-deferrable constraint/,
			label,
		);
		assert.deepEqual(migrations, [], `${label}: no schema writes`);
		assert.equal(rawCalls.length, 1, `${label}: one verification read`);
	}
});

test('S2: migration verification accepts RESTRICT or a proven non-deferrable NO ACTION', async () => {
	const unproven = harness('SET NULL', 'NO ACTION', { rows: [] });

	await assert.rejects(() => unproven.port.ensureThemeDeleteRestricted(), /could not be verified after migration/);
	assert.equal(unproven.migrations.length, 1);
	assert.equal(unproven.rawCalls.length, 1);

	const deferrable = harness('SET NULL', 'NO ACTION', {
		rows: [nonDeferrableNoActionRow({ is_deferrable: true })],
	});

	await assert.rejects(() => deferrable.port.ensureThemeDeleteRestricted(), /could not be verified after migration/);
	assert.equal(deferrable.migrations.length, 1);
	assert.equal(deferrable.rawCalls.length, 1);

	const proven = harness('SET NULL', 'NO ACTION', { rows: [nonDeferrableNoActionRow()] });

	await proven.port.ensureThemeDeleteRestricted();
	assert.equal(proven.migrations.length, 1, 'only the SET NULL migration ran');
	assert.equal(proven.rawCalls.length, 1);
});

function nameMigrationHarness(rows) {
	const state = { rows: rows.map((row) => ({ ...row })), fieldCalls: [] };
	const context = {
		database: {},
		async getSchema() {
			return { collections: {}, relations: [] };
		},
		services: {
			ItemsService: class {
				async readByQuery() {
					return state.rows.map((row) => ({ ...row }));
				}
				async updateOne(id, data) {
					state.fieldCalls.push({ kind: 'backfill', id, data });
					const row = state.rows.find((entry) => entry.id === id);
					if (row) Object.assign(row, data);
				}
			},
			FieldsService: class {
				async createField(collection, payload) {
					state.fieldCalls.push({ kind: 'createField', collection, payload });
				}
				async updateField(collection, payload) {
					state.fieldCalls.push({ kind: 'updateField', collection, payload });
				}
			},
		},
		logger: { info() {}, error() {} },
	};

	return { port: createDirectusPort(context), state };
}

test('S45: making pdf_templates.name required backfills legacy blank names before the schema update', async () => {
	const { port, state } = nameMigrationHarness([
		{ id: 7, name: null },
		{ id: 8, name: '' },
		{ id: 9, name: 'Facturas' },
	]);

	await port.updateField({
		collection: 'pdf_templates',
		definition: { field: 'name', type: 'string', interface: 'input', required: true, nullable: false },
		schema: true,
	});

	assert.deepEqual(state.fieldCalls.slice(0, 2), [
		{ kind: 'backfill', id: 7, data: { name: 'Template 7' } },
		{ kind: 'backfill', id: 8, data: { name: 'Template 8' } },
	]);
	assert.deepEqual(state.rows.map((row) => row.name), ['Template 7', 'Template 8', 'Facturas']);
	const update = state.fieldCalls.find((call) => call.kind === 'updateField');
	assert.equal(update.payload.meta.required, true);
	assert.equal(update.payload.schema.is_nullable, false);
});

test('S1: an owned collection is still read for rows while a system collection is read as metadata only', async () => {
	const context = {
		database: {},
		async getSchema() {
			return {
				collections: {
					pdf_themes: { primary: 'id', singleton: false },
					directus_collections: { primary: 'collection', singleton: false },
				},
				relations: [],
			};
		},
		services: {
			FieldsService: class {
				async readAll() { return []; }
			},
			CollectionsService: class {
				async readByQuery() { return []; }
			},
			ItemsService: class {
				constructor(collection) { this.collection = collection; }
				async readByQuery() { return this.collection === 'pdf_themes' ? [{ id: 1 }] : []; }
			},
		},
		logger: { info() {}, error() {} },
	};

	const snapshot = await createDirectusPort(context).readSnapshot([
		...PDF_STUDIO_SCHEMA.filter((entry) => entry.collection === 'pdf_themes'),
		...SYSTEM_SCHEMA,
	]);

	assert.equal(snapshot.collections.pdf_themes.hasItems, true, 'owned collections still report their rows');
	assert.equal(snapshot.collections.directus_collections.hasItems, false);
});

test('S1: creating pdf_templates.logo sends the native Directus 12.2 file-image payload', async () => {
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const logo = templates.fields.find((field) => field.field === 'logo');

	assert.ok(logo, 'pdf_templates declares a logo field');

	const { port, state } = nameMigrationHarness([]);

	await port.createField('pdf_templates', logo);

	const create = state.fieldCalls.find((call) => call.kind === 'createField');

	assert.deepEqual(create.payload, {
		field: 'logo',
		type: 'uuid',
		schema: {
			is_nullable: true,
			is_primary_key: false,
			has_auto_increment: false,
			is_unique: false,
			is_indexed: false,
			default_value: null,
		},
		meta: {
			interface: 'file-image',
			options: null,
			special: ['file'],
			note: '$t:pdf_studio.field.templates.logo.note',
			translations: [
				{ language: 'es-MX', translation: 'Logo' },
				{ language: 'en-US', translation: 'Logo' },
			],
			hidden: false,
			readonly: false,
			required: false,
			searchable: false,
			width: 'half',
			group: 'group_general',
		},
	});
});

test('S45: adding the required name field creates it nullable, fills names, then tightens it', async () => {
	const { port, state } = nameMigrationHarness([{ id: 1, name: null }]);

	await port.createField('pdf_templates', {
		field: 'name',
		type: 'string',
		interface: 'input',
		required: true,
		nullable: false,
	});

	const create = state.fieldCalls.find((call) => call.kind === 'createField');
	const backfill = state.fieldCalls.find((call) => call.kind === 'backfill');
	const update = state.fieldCalls.find((call) => call.kind === 'updateField');

	assert.equal(create.payload.schema.is_nullable, true, 'the column is created nullable first');
	assert.deepEqual(backfill.data, { name: 'Template 1' });
	assert.equal(update.payload.meta.required, true);
	assert.equal(update.payload.schema.is_nullable, false);
	assert.ok(state.fieldCalls.indexOf(backfill) < state.fieldCalls.indexOf(update), 'backfill runs before NOT NULL');
});

test('S1: a patch update of an owned field preserves the operator note, width and unspecified flags', async () => {
	for (const note of ['Operator note', '', null]) {
		const updates = [];
		const operatorCondition = { name: 'operator_flag', rule: { flag: { _eq: true } } };
		const fieldRecord = {
			field: 'html',
			type: 'text',
			meta: {
				interface: 'input-code',
				special: null,
				options: {
					language: 'html',
					iconRight: 'code',
					placeholder: '$t:pdf_studio.field.templates.html.placeholder',
					customKey: 'keep',
				},
				note,
				width: 'half',
				hidden: true,
				readonly: true,
				required: false,
				searchable: false,
				translations: [{ language: 'fr-FR', translation: 'Modèle' }],
				conditions: [operatorCondition],
				display: 'raw',
				validation: { flag: { _eq: true } },
				sort: 5,
			},
			schema: { is_nullable: true, is_unique: false, is_indexed: true },
		};
		const context = {
			database: {},
			async getSchema() {
				return { collections: { pdf_templates: { primary: 'id', singleton: false } }, relations: [] };
			},
			services: {
				FieldsService: class {
					async readAll() {
						return [structuredClone(fieldRecord)];
					}

					async updateField(collection, payload) {
						updates.push({ collection, payload });
					}
				},
				CollectionsService: class {
					async readByQuery() {
						return [{ collection: 'pdf_templates', meta: { note: null, translations: null, sort_field: null } }];
					}
				},
				ItemsService: class {
					async readByQuery() {
						return [{ id: 1 }];
					}
				},
			},
			logger: { info() {}, error() {} },
		};
		const desired = PDF_STUDIO_SCHEMA.filter((collection) => collection.collection === 'pdf_templates');
		const port = createDirectusPort(context);
		const snapshot = await port.readSnapshot(desired);
		const update = planSchema(snapshot, desired).updateFields.find((entry) => entry.definition.field === 'html');

		assert.ok(update, `note ${JSON.stringify(note)}: the missing bundle locales plan a patch update`);
		await port.updateField(update);

		assert.equal(updates.length, 1);
		assert.equal(updates[0].collection, 'pdf_templates');

		const meta = updates[0].payload.meta;

		assert.equal(meta.note, note, `note ${JSON.stringify(note)} is preserved`);
		assert.equal(meta.width, 'half', 'operator width is preserved');
		assert.equal(meta.hidden, true, 'an unspecified flag is preserved');
		assert.equal(meta.readonly, true, 'an unspecified flag is preserved');
		assert.equal(meta.required, false, 'an unspecified flag is preserved');
		assert.equal(meta.searchable, false, 'the bundle-owned flag is applied');
		assert.deepEqual(meta.conditions, [operatorCondition], 'operator conditions are preserved');
		assert.equal('display' in meta, false, 'unmodelled host metadata is omitted, not rewritten from the snapshot');
		assert.equal('validation' in meta, false, 'unmodelled host metadata is omitted, not rewritten from the snapshot');
		assert.deepEqual(meta.options, {
			language: 'html',
			iconRight: 'code',
			placeholder: '$t:pdf_studio.field.templates.html.placeholder',
			customKey: 'keep',
		});
		assert.ok(meta.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'Modèle'));
		assert.ok(meta.translations.some((entry) => entry.language === 'es-MX' && entry.translation === 'HTML'));
		assert.equal('schema' in updates[0].payload, false, 'no schema flag changed');
	}
});

test('S1: a field schema patch sends only the constraints the update decided', async () => {
	const updates = [];
	const context = {
		database: {},
		async getSchema() {
			return { collections: {}, relations: [] };
		},
		services: {
			FieldsService: class {
				async updateField(collection, payload) {
					updates.push({ collection, payload });
				}
			},
			ItemsService: class {
				async readByQuery() {
					return [];
				}
			},
		},
		logger: { info() {}, error() {} },
	};

	await createDirectusPort(context).updateField({
		collection: 'pdf_templates',
		definition: { field: 'name', type: 'string', interface: 'input', required: true, nullable: false },
		schema: true,
	});

	assert.deepEqual(updates[0].payload.schema, { is_nullable: false }, 'unspecified unique/indexed are not reset');
});

test('S1: a collection metadata patch preserves an operator note and merges only managed metadata', async () => {
	for (const note of ['Operator note', '', null]) {
		const storedMeta = {
			note,
			translations: [{ language: 'fr-FR', translation: 'Modèles PDF', singular: 'Modèle PDF', plural: 'Modèles PDF' }],
			sort_field: null,
		};
		const updates = [];
		const context = {
			database: {},
			async getSchema() {
				return { collections: { pdf_templates: { primary: 'id', singleton: false } }, relations: [] };
			},
			services: {
				FieldsService: class {
					async readAll() {
						const definition = PDF_STUDIO_SCHEMA.find((entry) => entry.collection === 'pdf_templates');

						return definition.fields.map((field) => ({
							field: field.field,
							type: field.type,
							meta: {
								interface: field.interface ?? null,
								special: field.special ?? [],
								options: field.options ?? null,
								note: field.note ?? null,
								width: field.width ?? null,
								sort: field.sort ?? null,
								translations: field.translations ?? null,
								conditions: field.conditions ?? null,
								searchable: field.searchable ?? true,
								hidden: field.hidden ?? false,
								readonly: field.readonly ?? false,
								required: field.required ?? false,
							},
							schema: {
								is_nullable: field.nullable ?? true,
								is_unique: field.unique ?? false,
								is_indexed: field.indexed ?? false,
							},
						}));
					}
				},
				CollectionsService: class {
					async readByQuery() {
						return [{ collection: 'pdf_templates', meta: structuredClone(storedMeta) }];
					}

					async updateOne(collection, payload) {
						updates.push({ collection, payload });
						const meta = payload.meta ?? {};

						for (const [key, value] of Object.entries(meta)) storedMeta[key] = value;
					}
				},
				ItemsService: class {
					async readByQuery() {
						return [{ id: 1 }];
					}
				},
			},
			logger: { info() {}, error() {} },
		};
		const desired = PDF_STUDIO_SCHEMA.filter((collection) => collection.collection === 'pdf_templates');
		const port = createDirectusPort(context);
		const snapshot = await port.readSnapshot(desired);
		const plan = planSchema(snapshot, desired);

		assert.deepEqual(plan.conflicts, []);
		assert.equal(plan.updateCollections.length, 1, `note ${JSON.stringify(note)} plans only the managed collection update`);

		await port.updateCollection(plan.updateCollections[0]);

		assert.equal(updates.length, 1);
		assert.equal(updates[0].collection, 'pdf_templates');
		assert.equal('note' in updates[0].payload.meta, false, `note ${JSON.stringify(note)} is omitted from the partial patch`);
		assert.equal(updates[0].payload.meta.sort_field, 'sort');
		assert.ok(updates[0].payload.meta.translations.some((entry) => entry.language === 'fr-FR'));
		assert.ok(updates[0].payload.meta.translations.some((entry) => entry.language === 'es-MX'));
		assert.equal(storedMeta.note, note, `note ${JSON.stringify(note)} survives the partial meta patch`);
		assert.equal(storedMeta.sort_field, 'sort');
	}
});

test('S1: a sparse field patch never resets unspecified metadata to create defaults', async () => {
	const updates = [];
	const context = {
		database: {},
		async getSchema() {
			return { collections: {}, relations: [] };
		},
		services: {
			FieldsService: class {
				async updateField(collection, payload) {
					updates.push({ collection, payload });
				}
			},
		},
		logger: { info() {}, error() {} },
	};

	await createDirectusPort(context).updateField({
		collection: 'pdf_themes',
		definition: { field: 'name', type: 'string', interface: 'input', note: 'Operator note' },
		schema: false,
	});

	const meta = updates[0].payload.meta;

	assert.equal(meta.note, 'Operator note');
	for (const key of ['width', 'hidden', 'readonly', 'required', 'searchable', 'options', 'special', 'translations', 'conditions', 'sort']) {
		assert.equal(key in meta, false, `${key} is left untouched when the update did not decide it`);
	}
});

test('S1: NO ACTION verification fails closed without DDL when database.raw is missing', async () => {
	const { port, context, migrations } = harness('NO ACTION');

	delete context.database.raw;

	await assert.rejects(
		() => port.ensureThemeDeleteRestricted(),
		/NO ACTION delete rule that is not a verified non-deferrable constraint/,
	);
	assert.deepEqual(migrations, [], 'no schema write without a verification handle');
});

test('S1: NO ACTION verification accepts a bare-array pg_constraint row without DDL', async () => {
	const { port, migrations, rawCalls } = harness('NO ACTION', null, [nonDeferrableNoActionRow()]);

	await port.ensureThemeDeleteRestricted();

	assert.deepEqual(migrations, [], 'the verified non-deferrable constraint needs no migration');
	assert.equal(rawCalls.length, 1, 'one pg_constraint verification read');
});

test('S1: a NO ACTION constraint with is_deferred true alone fails closed without DDL', async () => {
	const { port, migrations, rawCalls } = harness('NO ACTION', null, {
		rows: [nonDeferrableNoActionRow({ is_deferred: true })],
	});

	await assert.rejects(
		() => port.ensureThemeDeleteRestricted(),
		/NO ACTION delete rule that is not a verified non-deferrable constraint/,
	);
	assert.deepEqual(migrations, [], 'no schema write for a deferred constraint');
	assert.equal(rawCalls.length, 1, 'one pg_constraint verification read');
});

test('S25: an existing install gets the new gray labels and keeps operator wording', async () => {
	const key = 'pdf_studio.field.settings.color_mode.gray';

	for (const [stored, expected, renamed] of [
		[['Blanco/Negro', 'White/Black'], ['Grises', 'Gray'], 2],
		[['Monocromo', 'Blanco/Negro'], ['Monocromo', 'Blanco/Negro'], 0],
		[['Grises', 'Gray'], ['Grises', 'Gray'], 0],
	]) {
		const rows = [
			{ id: 1, key, language: 'es-MX', value: stored[0] },
			{ id: 2, key, language: 'en-US', value: stored[1] },
		];
		const context = {
			database: {},
			async getSchema() {
				return { collections: {}, relations: [] };
			},
			services: {
				ItemsService: class {
					async readByQuery({ fields }) {
						return rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])));
					}

					async createMany(created) {
						rows.push(...created);
					}

					async updateOne(id, data) {
						Object.assign(rows.find((row) => row.id === id), data);
					}
				},
			},
			logger: { info() {}, error() {} },
		};

		assert.equal(await createDirectusPort(context).ensureTranslations(TRANSLATION_STRINGS), renamed);
		assert.deepEqual(rows.slice(0, 2).map((row) => row.value), expected);
		assert.equal(rows.length, TRANSLATION_STRINGS.length, 'missing rows are still created');
	}
});

test('S9: the pdf_settings seed carries a fixed key, so a racing second insert cannot duplicate the row', async () => {
	const created = [];
	const port = createDirectusPort({
		database: {},
		async getSchema() { return { collections: {}, relations: [] }; },
		services: { ItemsService: class { constructor(collection) { this.collection = collection; } async createMany(rows) { created.push([this.collection, rows]); } } },
		logger: { info() {}, error() {} },
	});

	await port.seedItems('pdf_settings', [{ batch_size: 10 }]);
	await port.seedItems('pdf_themes', [{ name: 'A' }]);

	assert.deepEqual(created, [['pdf_settings', [{ id: 1, batch_size: 10 }]], ['pdf_themes', [{ name: 'A' }]]]);
});

test('T6 S10: a collection patch writes the native archive settings into the collection meta', async () => {
	const updates = [];
	const port = createDirectusPort({
		database: {},
		async getSchema() { return { collections: {}, relations: [] }; },
		services: {
			CollectionsService: class {
				async updateOne(collection, payload) { updates.push({ collection, payload }); }
			},
		},
		logger: { info() {}, error() {} },
	});

	await port.updateCollection({ collection: 'pdf_templates', archive: { archiveField: 'archived', archiveValue: 'true', unarchiveValue: 'false', archiveAppFilter: true } });

	assert.deepEqual(updates[0].payload.meta, {
		archive_field: 'archived',
		archive_value: 'true',
		unarchive_value: 'false',
		archive_app_filter: true,
	});
});

test('T6 S11: a default patch writes schema.default_value and nothing else on the column', async () => {
	const updates = [];
	const port = createDirectusPort({
		database: {},
		async getSchema() { return { collections: {}, relations: [] }; },
		services: {
			FieldsService: class {
				async updateField(collection, payload) { updates.push({ collection, payload }); }
			},
		},
		logger: { info() {}, error() {} },
	});

	await port.updateField({ collection: 'pdf_templates', definition: { field: 'pdf_timezone', type: 'string', interface: 'select-dropdown', defaultValue: 'UTC' }, schema: true });

	assert.deepEqual(updates[0].payload.schema, { default_value: 'UTC' }, 'unspecified nullable/unique/indexed are not reset');
});

test('T6 S10/S11: the snapshot reads archive settings and column defaults back', async () => {
	const context = {
		database: {},
		async getSchema() {
			return { collections: { pdf_templates: { primary: 'id', singleton: false } }, relations: [] };
		},
		services: {
			FieldsService: class {
				async readAll() {
					return [{ field: 'pdf_timezone', type: 'string', meta: { interface: 'select-dropdown', special: [], options: null }, schema: { is_nullable: true, is_unique: false, is_indexed: false, default_value: 'America/Mexico_City' } }];
				}
			},
			CollectionsService: class {
				async readByQuery() {
					return [{ collection: 'pdf_templates', meta: { archive_field: 'status', archive_value: 'retired', unarchive_value: 'active', archive_app_filter: false } }];
				}
			},
			ItemsService: class {
				async readByQuery() { return [{ id: 1 }]; }
			},
		},
		logger: { info() {}, error() {} },
	};
	const snapshot = await createDirectusPort(context).readSnapshot(PDF_STUDIO_SCHEMA.filter((entry) => entry.collection === 'pdf_templates'));
	const collection = snapshot.collections.pdf_templates;

	assert.equal(collection.archiveField, 'status');
	assert.equal(collection.archiveValue, 'retired');
	assert.equal(collection.unarchiveValue, 'active');
	assert.equal(collection.archiveAppFilter, false);
	assert.equal(collection.fields.pdf_timezone.defaultValue, 'America/Mexico_City');
});

test('T6 S10: creating an owned collection sends its archive settings', async () => {
	const created = [];
	const port = createDirectusPort({
		database: {},
		async getSchema() { return { collections: {}, relations: [] }; },
		services: { CollectionsService: class { async createOne(payload) { created.push(payload); } } },
		logger: { info() {}, error() {} },
	});

	await port.createCollection(PDF_STUDIO_SCHEMA.find((entry) => entry.collection === 'pdf_themes'));

	const { archive_field, archive_value, unarchive_value, archive_app_filter } = created[0].meta;

	assert.deepEqual({ archive_field, archive_value, unarchive_value, archive_app_filter }, {
		archive_field: 'archived',
		archive_value: 'true',
		unarchive_value: 'false',
		archive_app_filter: true,
	});
});

test('T7 S8: the shipped password field note is reworded once; an administrator wording is kept', async () => {
	const key = 'pdf_studio.field.templates.pdf_password_field.note';
	const rows = [
		{ id: 1, key, language: 'es-MX', value: 'Nombre del campo del registro cuyo valor abre su PDF, por ejemplo rfc. Vacío significa sin contraseña. No escribas aquí la contraseña.' },
		{ id: 2, key, language: 'en-US', value: 'My own wording' },
	];
	const port = createDirectusPort({
		database: {},
		async getSchema() { return { collections: {}, relations: [] }; },
		services: { ItemsService: class {
			async readByQuery() { return rows; }
			async updateOne(id, patch) { Object.assign(rows.find((row) => row.id === id), patch); }
			async createMany() {}
		} },
		logger: { info() {}, error() {} },
	});

	assert.equal(await port.ensureTranslations(TRANSLATION_STRINGS), 1);
	assert.match(rows[0].value, /campo del registro manda/);
	assert.equal(rows[1].value, 'My own wording');
});
