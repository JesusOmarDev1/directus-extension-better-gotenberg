import test from 'node:test';
import assert from 'node:assert/strict';

import { createDirectusPort } from '../../src/shared/schema/directus.ts';
import { PDF_STUDIO_SCHEMA } from '../../src/shared/schema/definition.ts';

function harness(onDelete = 'SET NULL') {
	let action = onDelete;
	const migrations = [];
	const context = {
		database: {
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
					schema: { constraint_name: 'pdf_templates_theme_foreign', on_delete: action },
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

	return { port: createDirectusPort(context), migrations, context };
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

test('S2: existing SET NULL FK transitions transactionally to RESTRICT without changing rows', async () => {
	const { port, migrations } = harness('SET NULL');

	await port.ensureThemeDeleteRestricted();

	assert.equal(migrations.length, 1);
	assert.equal(migrations[0].tableName, 'pdf_templates');
	assert.deepEqual(migrations[0].operations.slice(0, 2), [
		['dropForeign', 'theme', 'pdf_templates_theme_foreign'],
		['foreign', 'theme', 'pdf_templates_theme_foreign'],
	]);
	assert.ok(migrations[0].operations.some((operation) => operation[0] === 'onDelete' && operation[1] === 'RESTRICT'));
});

test('S2: an already restrictive FK is an idempotent no-op', async () => {
	const { port, migrations } = harness('RESTRICT');

	await port.ensureThemeDeleteRestricted();
	assert.deepEqual(migrations, []);
});

test('S2: an unexpected FK action fails closed without schema writes', async () => {
	const { port, migrations } = harness('CASCADE');

	await assert.rejects(() => port.ensureThemeDeleteRestricted(), /unsupported on_delete action "CASCADE"/);
	assert.deepEqual(migrations, []);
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
