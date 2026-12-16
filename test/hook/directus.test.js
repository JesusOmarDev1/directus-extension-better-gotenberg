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
