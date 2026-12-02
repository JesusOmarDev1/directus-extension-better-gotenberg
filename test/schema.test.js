import test from 'node:test';
import assert from 'node:assert/strict';
import { COLLECTIONS, PRESETS } from '../src/schema/collections.ts';
import { planInstall } from '../src/schema/plan.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const byCollection = (name) => COLLECTIONS.find((spec) => spec.collection === name);
const fieldOf = (collection, field) =>
	byCollection(collection).fields.find((spec) => spec.field === field);

const labelsTo = (labels) =>
	Object.entries(labels).map(([language, translation]) => ({ language, translation }));

/** Mirrors the snapshot `readExisting` returns for a schema the installer created itself. */
function fieldRow(collection, spec) {
	return {
		collection,
		field: spec.field,
		type: spec.type,
		nullable: spec.nullable ?? true,
		defaultValue: spec.defaultValue,
		interface: spec.interface ?? null,
		options: spec.options ?? null,
		translations: labelsTo(spec.labels),
		relation: spec.relation ? { ...spec.relation } : null,
	};
}

function matchingExisting() {
	const collections = [];
	const fields = [];
	for (const spec of COLLECTIONS) {
		collections.push({
			collection: spec.collection,
			singleton: spec.singleton,
			archive_field: spec.archive?.field ?? null,
			archive_value: spec.archive?.value ?? null,
			unarchive_value: spec.archive?.unarchive ?? null,
			translations: labelsTo(spec.labels),
		});
		for (const fieldSpec of spec.fields) fields.push(fieldRow(spec.collection, fieldSpec));
	}
	return {
		collections,
		fields,
		presets: PRESETS.map((preset) => ({ id: preset.id })),
	};
}

const EMPTY = { collections: [], fields: [], presets: [] };

test('S2: the three collections are declared in dependency order', () => {
	assert.deepEqual(
		COLLECTIONS.map((spec) => spec.collection),
		['pdf_themes', 'pdf_templates', 'pdf_settings'],
	);
});

test('S2: template fields carry the declared types, interfaces and language', () => {
	const id = fieldOf('pdf_templates', 'id');
	assert.equal(id.type, 'uuid');
	assert.equal(id.primaryKey, true);
	assert.equal(fieldOf('pdf_templates', 'html').type, 'text');
	assert.equal(fieldOf('pdf_templates', 'html').interface, 'input-rich-text-html');
	assert.equal(fieldOf('pdf_templates', 'css').interface, 'input-code');
	assert.deepEqual(fieldOf('pdf_templates', 'css').options, { language: 'css' });
	assert.equal(fieldOf('pdf_templates', 'gotenberg_config').type, 'json');
	assert.equal(fieldOf('pdf_templates', 'gotenberg_config').interface, 'input-code');
	assert.deepEqual(fieldOf('pdf_templates', 'gotenberg_config').options, { language: 'json' });
	assert.equal(fieldOf('pdf_templates', 'timezone').nullable, true);
	assert.deepEqual(fieldOf('pdf_templates', 'theme').relation, {
		collection: 'pdf_themes',
		field: 'id',
		on_delete: 'RESTRICT',
	});
});

test('S2: archive semantics and singleton declaration are native collection meta', () => {
	for (const collection of ['pdf_templates', 'pdf_themes']) {
		const spec = byCollection(collection);
		assert.deepEqual(spec.archive, { field: 'status', value: 'archived', unarchive: 'active' });
		assert.equal(fieldOf(collection, 'status').defaultValue, 'active');
	}
	assert.equal(byCollection('pdf_settings').singleton, true);
	assert.ok(!byCollection('pdf_settings').archive);
});

test('S2: settings expose the Gotenberg URL, prefix, batch and timeout fields', () => {
	const fields = byCollection('pdf_settings').fields.map((spec) => spec.field);
	for (const expected of [
		'gotenberg_url',
		'directus_url',
		'filename_prefix',
		'max_batch_records',
		'max_batch_bytes',
		'generation_timeout_seconds',
		'gotenberg_headers',
	]) {
		assert.ok(fields.includes(expected), `${expected} must be declared`);
	}
	assert.equal(fieldOf('pdf_settings', 'max_batch_records').type, 'integer');
	assert.equal(fieldOf('pdf_settings', 'generation_timeout_seconds').type, 'integer');
	assert.equal(fieldOf('pdf_settings', 'gotenberg_headers').interface, 'input-code');
	assert.deepEqual(fieldOf('pdf_settings', 'gotenberg_headers').options, { language: 'json' });
});

test('S2: audit fields use the native specials Directus maintains', () => {
	for (const spec of COLLECTIONS) {
		assert.deepEqual(
			spec.fields.filter((field) => (field.special ?? []).some((value) => value.includes('created') || value.includes('updated'))).map((field) => field.special[0]),
			['user-created', 'date-created', 'user-updated', 'date-updated'],
		);
	}
});

test('S2: every collection and field has en-US and es-MX labels', () => {
	const expected = {
		pdf_templates: ['PDF Templates', 'Plantillas PDF'],
		pdf_themes: ['PDF Themes', 'Temas PDF'],
		pdf_settings: ['PDF Settings', 'Configuración del generador PDF'],
	};
	for (const spec of COLLECTIONS) {
		assert.deepEqual([spec.labels['en-US'], spec.labels['es-MX']], expected[spec.collection]);
		for (const field of spec.fields) {
			assert.ok(field.labels['en-US'] && field.labels['es-MX'], `${spec.collection}.${field.field} labels`);
		}
	}
	assert.deepEqual(
		[fieldOf('pdf_settings', 'gotenberg_url').labels['en-US'], fieldOf('pdf_settings', 'gotenberg_url').labels['es-MX']],
		['Gotenberg URL', 'URL de Gotenberg'],
	);
});

test('S2: six presets with stable identity keys and distinct CSS', () => {
	assert.deepEqual(
		PRESETS.map((preset) => preset.name),
		['Professional', 'Corporate', 'Elegant', 'Executive', 'Minimal', 'Modern'],
	);
	assert.equal(new Set(PRESETS.map((preset) => preset.id)).size, PRESETS.length);
	assert.equal(new Set(PRESETS.map((preset) => preset.key)).size, PRESETS.length);
	for (const preset of PRESETS) {
		assert.match(preset.id, UUID);
		assert.ok(preset.css.trim().length > 0, `${preset.key} needs CSS`);
	}
	assert.equal(new Set(PRESETS.map((preset) => preset.css)).size, PRESETS.length);
});

test('plan: empty schema plans everything as created', () => {
	const plan = planInstall(EMPTY);
	assert.equal(plan.ready, true);
	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.reused, []);
	assert.equal(plan.created.filter((entry) => entry.kind === 'collection').length, COLLECTIONS.length);
	assert.equal(
		plan.created.filter((entry) => entry.kind === 'field').length,
		COLLECTIONS.flatMap((spec) => spec.fields).filter((field) => !field.primaryKey).length,
	);
	assert.equal(plan.created.filter((entry) => entry.kind === 'relation').length, 1);
	assert.deepEqual(
		plan.created.filter((entry) => entry.kind === 'preset').map((entry) => entry.preset.name),
		PRESETS.map((preset) => preset.name),
	);
	assert.equal(plan.created.filter((entry) => entry.kind === 'label').length, 0);
});

test('plan: a fully matching schema creates nothing and conflicts on nothing', () => {
	const plan = planInstall(matchingExisting());
	assert.equal(plan.ready, true);
	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.created, []);
	assert.equal(plan.reused.filter((entry) => entry.kind === 'collection').length, COLLECTIONS.length);
	assert.equal(plan.reused.filter((entry) => entry.kind === 'field').length, COLLECTIONS.flatMap((spec) => spec.fields).length);
	assert.equal(plan.reused.filter((entry) => entry.kind === 'preset').length, PRESETS.length);
});

test('plan: a wrong field type conflicts on that field and plans no write for it', () => {
	const existing = matchingExisting();
	existing.fields.find((field) => field.collection === 'pdf_templates' && field.field === 'css').type = 'string';

	const plan = planInstall(existing);
	assert.equal(plan.ready, false);
	assert.equal(plan.conflicts.length, 1);
	assert.deepEqual(plan.conflicts[0], {
		collection: 'pdf_templates',
		field: 'css',
		check: 'type',
		expected: 'text',
		found: 'string',
	});
	assert.equal(
		plan.created.filter((entry) => entry.collection === 'pdf_templates' && entry.field === 'css').length,
		0,
	);
});

test('plan: a preset with edited CSS is preserved, never reseeded', () => {
	const existing = matchingExisting();
	const preset = PRESETS[0];
	existing.presets = existing.presets.map((row) =>
		row.id === preset.id ? { ...row, name: 'Professional (editado)', css: 'body { color: red; }', status: 'archived' } : row,
	);

	const plan = planInstall(existing);
	assert.deepEqual(plan.conflicts, []);
	assert.equal(plan.created.filter((entry) => entry.kind === 'preset').length, 0);
	assert.equal(plan.reused.filter((entry) => entry.kind === 'preset' && entry.preset.id === preset.id).length, 1);
});

test('plan: an archived preset is not reactivated and not duplicated', () => {
	const existing = matchingExisting();
	existing.presets = existing.presets.map((row) => ({ ...row, status: 'archived' }));

	const plan = planInstall(existing);
	assert.deepEqual(plan.created.filter((entry) => entry.kind === 'preset'), []);
	assert.equal(plan.reused.filter((entry) => entry.kind === 'preset').length, PRESETS.length);
});

test('plan: a renamed preset is recognised by its stable key, not its name', () => {
	const existing = matchingExisting();
	existing.presets = existing.presets.map((row) => ({ ...row, name: `Tema ${row.id.slice(0, 4)}` }));

	const plan = planInstall(existing);
	assert.deepEqual(plan.created.filter((entry) => entry.kind === 'preset'), []);
	assert.equal(plan.reused.filter((entry) => entry.kind === 'preset').length, PRESETS.length);
});

test('plan: a missing preset is planned once and never as an example template', () => {
	const existing = matchingExisting();
	existing.presets = existing.presets.filter((row) => row.id !== PRESETS[2].id);

	const plan = planInstall(existing);
	assert.deepEqual(
		plan.created.filter((entry) => entry.kind === 'preset').map((entry) => entry.preset.name),
		[PRESETS[2].name],
	);
	assert.equal(plan.created.filter((entry) => entry.kind === 'collection').length, 0);
});

test('plan: a singleton flag mismatch conflicts', () => {
	const existing = matchingExisting();
	existing.collections.find((collection) => collection.collection === 'pdf_settings').singleton = false;

	const plan = planInstall(existing);
	assert.equal(plan.ready, false);
	assert.equal(plan.conflicts.length, 1);
	assert.deepEqual(plan.conflicts[0], {
		collection: 'pdf_settings',
		field: null,
		check: 'singleton',
		expected: true,
		found: false,
	});
});

test('plan: archive meta mismatch conflicts on the collection', () => {
	const existing = matchingExisting();
	existing.collections.find((collection) => collection.collection === 'pdf_templates').archive_value = 'trash';

	const plan = planInstall(existing);
	assert.equal(plan.ready, false);
	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].collection, 'pdf_templates');
	assert.equal(plan.conflicts[0].field, null);
	assert.equal(plan.conflicts[0].check, 'archive');
	assert.equal(plan.conflicts[0].found.value, 'trash');
});

test('plan: a relation mismatch conflicts on the field', () => {
	const existing = matchingExisting();
	existing.fields.find((field) => field.collection === 'pdf_templates' && field.field === 'theme').relation = {
		collection: 'pdf_themes',
		field: 'id',
		on_delete: 'SET NULL',
	};

	const plan = planInstall(existing);
	assert.equal(plan.ready, false);
	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].check, 'relation');
	assert.equal(plan.conflicts[0].field, 'theme');
	assert.equal(plan.conflicts[0].found.on_delete, 'SET NULL');
});

test('plan: an existing collection missing a label gets that label only', () => {
	const existing = matchingExisting();
	existing.collections.find((collection) => collection.collection === 'pdf_templates').translations = [
		{ language: 'en-US', translation: 'PDF Templates' },
	];

	const plan = planInstall(existing);
	assert.deepEqual(plan.conflicts, []);
	const labels = plan.created.filter((entry) => entry.kind === 'label');
	assert.equal(labels.length, 1);
	assert.deepEqual(labels[0].labels, [
		{ language: 'en-US', translation: 'PDF Templates' },
		{ language: 'es-MX', translation: 'Plantillas PDF' },
	]);
});

test('plan: an edited label is reused, never overwritten', () => {
	const existing = matchingExisting();
	existing.collections.find((collection) => collection.collection === 'pdf_templates').translations = [
		{ language: 'en-US', translation: 'Mis plantillas' },
		{ language: 'es-MX', translation: 'Plantillas PDF' },
	];

	const plan = planInstall(existing);
	assert.deepEqual(plan.created.filter((entry) => entry.kind === 'label'), []);
	assert.deepEqual(plan.conflicts, []);
});
