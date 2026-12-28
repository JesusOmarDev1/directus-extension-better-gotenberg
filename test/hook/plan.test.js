import test from 'node:test';
import assert from 'node:assert/strict';

import { describeConflicts, planSchema } from '../../src/shared/schema/plan.ts';
import { PDF_STUDIO_SCHEMA, SYSTEM_SCHEMA, THEME_SEEDS, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { notReady } from '../../src/shared/errors.ts';
import { parsePdfSettings } from '../../src/shared/validation.ts';

const SETTINGS_DEFAULTS = {
	gotenberg_url: 'http://gotenberg:3000',
	filename_prefix: '',
	batch_size: 10,
	timeout_seconds: 30,
	color_mode: 'color',
	optimize: true,
	optimize_passes: ['object_streams', 'dedup', 'compress_streams'],
};

/**
 * The snapshot a correctly installed instance produces: every collection and field
 * of the definition, both relations, and nine preset themes already present.
 */
function installedSnapshot() {
	const collections = {};

	for (const definition of PDF_STUDIO_SCHEMA) {
		const fields = {};

		for (const field of definition.fields) {
			fields[field.field] = {
				type: field.type,
				interface: field.interface ?? null,
				defaultValue: field.defaultValue ?? null,
				special: [...(field.special ?? [])],
				options: field.options ?? null,
				note: field.note ?? null,
				translations: field.translations ?? null,
				conditions: field.conditions ?? null,
				validation: field.validation ?? null,
				validationMessage: field.validationMessage ?? null,
				searchable: field.searchable ?? true,
				hidden: field.hidden ?? false,
				readonly: field.readonly ?? false,
				required: field.required ?? false,
				nullable: field.nullable ?? true,
				unique: field.unique ?? false,
				indexed: field.indexed ?? false,
			};
		}

		collections[definition.collection] = {
			singleton: definition.singleton,
			hasItems: true,
			fields,
			note: definition.note,
			translations: definition.translations ?? null,
			sortField: definition.sortField ?? null,
			archiveField: definition.archive?.field ?? null,
			archiveValue: definition.archive?.value ?? null,
			unarchiveValue: definition.archive?.unarchiveValue ?? null,
			archiveAppFilter: definition.archive ? definition.archive.appFilter : null,
		};
	}

	const relations = PDF_STUDIO_SCHEMA.flatMap((definition) =>
		(definition.relations ?? []).map((relation) => ({
			collection: relation.collection,
			field: relation.field,
			relatedCollection: relation.relatedCollection,
		})),
	);

	return { collections, relations };
}

const EMPTY_SNAPSHOT = { collections: {}, relations: [] };

function exportedPlanKeys(plan) {
	return Object.keys(plan).sort();
}

test('S3: a clean install plans the three collections, the theme relation and the nine presets', () => {
	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(
		plan.createCollections.map((collection) => collection.collection),
		['pdf_templates', 'pdf_themes', 'pdf_settings'],
	);
	assert.deepEqual(plan.addFields, []);
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(plan.updateCollections, []);
	assert.deepEqual(
		plan.createRelations.map((relation) => `${relation.collection}.${relation.field}->${relation.relatedCollection}`),
		[
			'pdf_templates.theme->pdf_themes',
			'pdf_templates.logo->directus_files',
			'pdf_templates.user_created->directus_users',
			'pdf_templates.user_updated->directus_users',
			'pdf_themes.user_created->directus_users',
			'pdf_themes.user_updated->directus_users',
			'pdf_settings.user_created->directus_users',
			'pdf_settings.user_updated->directus_users',
		],
	);
	assert.deepEqual(
		plan.seedItems.map((seed) => seed.collection),
		['pdf_themes', 'pdf_settings'],
	);
	assert.equal(plan.seedItems[0].rows.length, 9);
	assert.equal(plan.seedItems[1].rows.length, 1);
	assert.deepEqual(plan.skip, { collections: [], fields: [], relations: [] });
});

test('S3: the nine preset themes are seeded by name and no example template is seeded', () => {
	assert.deepEqual(
		THEME_SEEDS.map((theme) => theme.name),
		[
			'Professional',
			'Modern',
			'Corporate',
			'Welcoming',
			'Playful',
			'Editorial',
			'Executive',
			'Technical',
			'Software',
		],
	);
	assert.ok(
		THEME_SEEDS.every((theme) => theme.css.includes('--pdf-')),
		'every preset carries usable CSS',
	);

	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);

	assert.ok(
		plan.seedItems.every((seed) => seed.collection !== 'pdf_templates'),
		'no example templates are seeded',
	);
});

test('S3: the definition names only the collections and fields S3 requires', () => {
	const fields = Object.fromEntries(
		PDF_STUDIO_SCHEMA.map((collection) => [collection.collection, collection.fields.map((field) => field.field)]),
	);

	assert.deepEqual(fields.pdf_templates, [
		'id', 'group_general', 'notice_general', 'name', 'theme', 'logo',
		'group_content', 'notice_content', 'html', 'css', 'header_html', 'footer_html',
		'group_document', 'notice_document', 'pdf_watermark', 'pdf_password_field', 'pdf_password', 'pdf_timezone',
		'pdf_accessibility', 'notice_accessibility', 'pdf_tagged', 'pdf_bookmarks', 'pdf_bookmarks_notice', 'pdf_language',
		'archived', 'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	]);
	assert.deepEqual(fields.pdf_themes, [
		'id', 'group_general', 'notice_general', 'name', 'description', 'group_styles', 'notice_styles', 'css',
		'archived', 'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	]);
	assert.deepEqual(fields.pdf_settings, [
		'id', 'group_connection', 'notice_connection', 'gotenberg_url', 'timeout_seconds',
		'group_downloads', 'notice_downloads', 'filename_prefix', 'batch_size',
		'group_output', 'notice_output', 'color_mode', 'optimize', 'optimize_passes',
		'group_ai', 'notice_ai', 'mcp_enabled', 'mcp_guide',
		'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	]);

	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const themes = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_themes');

	assert.equal(templates.fields.find((field) => field.field === 'html').interface, 'input-code');
	assert.equal(templates.fields.find((field) => field.field === 'css').interface, 'input-code');
	assert.equal(themes.fields.find((field) => field.field === 'css').interface, 'input-code');
	assert.equal(PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_settings').singleton, true);
});

test('S3: a collection that exists and matches is skipped entirely', () => {
	const plan = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, []);
	assert.deepEqual(plan.addFields, []);
	assert.deepEqual(plan.createRelations, []);
	assert.deepEqual(plan.seedItems, []);
	assert.deepEqual(plan.skip.collections, ['pdf_templates', 'pdf_themes', 'pdf_settings']);
	assert.equal(plan.skip.fields.length, 67, 'every existing field is reported as skipped');
	assert.deepEqual(plan.skip.relations, [
		'pdf_templates.theme',
		'pdf_templates.logo',
		'pdf_templates.user_created',
		'pdf_templates.user_updated',
		'pdf_themes.user_created',
		'pdf_themes.user_updated',
		'pdf_settings.user_created',
		'pdf_settings.user_updated',
	]);
});

test('S3: a second run after a successful first run has nothing to create', () => {
	const plan = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(exportedPlanKeys(plan), [
		'addFields',
		'conflicts',
		'createCollections',
		'createRelations',
		'seedItems',
		'skip',
		'updateCollections',
		'updateFields',
		'warnings',
	]);
	assert.equal(
		plan.createCollections.length + plan.addFields.length + plan.createRelations.length + plan.seedItems.length,
		0,
	);
});

test('S3: an edited preset theme is never re-seeded, so no operation can overwrite it', () => {
	// The presets exist and were edited; the snapshot only knows that rows exist.
	const plan = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.seedItems, []);
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(plan.updateCollections, []);
	assert.ok(!exportedPlanKeys(plan).some((key) => /replace|overwrite/i.test(key)), 'a plan carries no overwrite step');
});

test('S3: a preset theme collection that is empty is seeded again', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_themes.hasItems = false;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(
		plan.seedItems.map((seed) => seed.collection),
		['pdf_themes'],
	);
});

test('S3: a mismatched field names the exact field and blocks the plan', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_templates.fields.html = { type: 'integer', interface: 'input', special: [] };

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].location, 'pdf_templates.html');
	assert.equal(plan.conflicts[0].collection, 'pdf_templates');
	assert.equal(plan.conflicts[0].field, 'html');
	assert.match(plan.conflicts[0].reason, /type "text"/);
	assert.match(plan.conflicts[0].reason, /type "integer"/);
});

test('S14: a field that kept its type but lost the Code interface warns instead of conflicting', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_themes.fields.css = { type: 'text', interface: 'input-multiline', special: [] };

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.match(plan.warnings.join(), /pdf_themes\.css.*"input-multiline".*"input-code"/);
	const update = plan.updateFields.find((entry) => entry.collection === 'pdf_themes' && entry.definition.field === 'css');
	assert.equal(update.definition.interface, 'input-multiline', 'the operator interface is kept');
});

test('S3: a missing field on an existing collection is added without recreating anything', () => {
	const snapshot = installedSnapshot();
	delete snapshot.collections.pdf_themes.fields.description;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, []);
	assert.deepEqual(
		plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`),
		['pdf_themes.description'],
	);
	assert.deepEqual(plan.seedItems, []);
	assert.ok(plan.skip.fields.includes('pdf_themes.css'));
});

test('S3: a newly added Code field is planned with the interface S3 requires', () => {
	const snapshot = installedSnapshot();
	delete snapshot.collections.pdf_templates.fields.css;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.equal(plan.addFields.length, 1);
	assert.equal(plan.addFields[0].definition.interface, 'input-code');
	assert.equal(plan.addFields[0].definition.options?.language, 'css');
});

test('S3: a missing relation on an existing theme field is created on its own', () => {
	const snapshot = installedSnapshot();
	snapshot.relations = [];

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, []);
	assert.deepEqual(plan.addFields, []);
	assert.deepEqual(
		plan.createRelations.map((relation) => `${relation.collection}.${relation.field}`),
		[
			'pdf_templates.theme',
			'pdf_templates.logo',
			'pdf_templates.user_created',
			'pdf_templates.user_updated',
			'pdf_themes.user_created',
			'pdf_themes.user_updated',
			'pdf_settings.user_created',
			'pdf_settings.user_updated',
		],
	);
});

test('S3: a relation pointing at another collection conflicts instead of being replaced', () => {
	const snapshot = installedSnapshot();
	snapshot.relations = snapshot.relations.map((relation) =>
		relation.collection === 'pdf_templates' && relation.field === 'theme'
			? { ...relation, relatedCollection: 'some_other_collection' }
			: relation,
	);

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].location, 'pdf_templates.theme');
	assert.match(plan.conflicts[0].reason, /some_other_collection/);
	assert.deepEqual(plan.createRelations, []);
});

test('S3: a collection whose singleton flag does not match conflicts at collection level', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_settings.singleton = false;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].location, 'pdf_settings');
	assert.equal(plan.conflicts[0].field, null);
	assert.match(plan.conflicts[0].reason, /singleton/);
});

test('S16: every owned collection and field carries es-MX labels, icons/placeholders and audit configuration', () => {
	for (const collection of PDF_STUDIO_SCHEMA) {
		assert.ok(collection.translations?.some((entry) => entry.language === 'es-MX' && entry.translation), `${collection.collection} has an es-MX collection label`);
		assert.ok(collection.translations?.some((entry) => entry.language === 'en-US' && entry.translation), `${collection.collection} has an en-US collection label`);
		assert.equal(collection.sortField, 'sort');

		for (const field of collection.fields) {
			assert.ok(field.translations?.some((entry) => entry.language === 'es-MX' && entry.translation), `${collection.collection}.${field.field} has an es-MX label`);
			assert.ok(field.translations?.some((entry) => entry.language === 'en-US' && entry.translation), `${collection.collection}.${field.field} has an en-US label`);
		}

		for (const audit of ['date_created', 'date_updated', 'user_created', 'user_updated', 'sort']) {
			const field = collection.fields.find((entry) => entry.field === audit);
			assert.ok(field, `${collection.collection}.${audit} exists`);
			assert.equal(field.hidden, true, `${collection.collection}.${audit} is hidden`);
			assert.equal(field.searchable, false, `${collection.collection}.${audit} is not searchable`);
		}

		const relations = (collection.relations ?? []).map((relation) => `${relation.field}->${relation.relatedCollection}`);
		assert.ok(relations.includes('user_created->directus_users'));
		assert.ok(relations.includes('user_updated->directus_users'));
	}

	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const themes = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_themes');
	const settings = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_settings');
	const html = templates.fields.find((field) => field.field === 'html');
	const theme = templates.fields.find((field) => field.field === 'theme');
	const name = themes.fields.find((field) => field.field === 'name');
	const gotenberg = settings.fields.find((field) => field.field === 'gotenberg_url');

	assert.equal(html.searchable, false);
	assert.equal(html.options?.placeholder, '$t:pdf_studio.field.templates.html.placeholder');
	assert.equal(html.options?.iconRight, 'code');
	assert.equal(theme.indexed, true);
	assert.equal(theme.nullable, true);
	assert.equal(name.unique, true);
	assert.equal(name.nullable, false);
	assert.equal(gotenberg.options?.placeholder, '$t:pdf_studio.field.settings.gotenberg_url.placeholder');
	assert.equal(gotenberg.options?.iconRight, 'link');
	assert.equal(gotenberg.searchable, false);
	assert.equal(
		templates.translations.find((entry) => entry.language === 'en-US')?.translation,
		'PDF Templates',
	);
	assert.equal(
		theme.translations.find((entry) => entry.language === 'en-US')?.translation,
		'Theme',
	);
});

test('S19: every $t: key used by owned schema notes/placeholders is seeded in es-MX and en-US', () => {
	const keys = new Set();

	for (const collection of PDF_STUDIO_SCHEMA) {
		if (collection.note?.startsWith('$t:')) keys.add(collection.note.slice(3));

		for (const field of collection.fields) {
			if (field.note?.startsWith('$t:')) keys.add(field.note.slice(3));
			const placeholder = field.options?.placeholder;
			if (typeof placeholder === 'string' && placeholder.startsWith('$t:')) keys.add(placeholder.slice(3));
		}
	}

	for (const key of keys) {
		for (const language of ['es-MX', 'en-US']) {
			assert.ok(
				TRANSLATION_STRINGS.some((row) => row.key === key && row.language === language),
				`${key} has a ${language} translation seed`,
			);
		}
	}

	assert.equal(new Set(TRANSLATION_STRINGS.map((row) => `${row.language}:${row.key}`)).size, TRANSLATION_STRINGS.length);
	assert.ok(TRANSLATION_STRINGS.length >= keys.size * 2);
});

test('S3: the removed pdf_templates.collection field leaves no translation seeds', () => {
	const keys = new Set(TRANSLATION_STRINGS.map((row) => row.key));

	assert.equal(keys.has('pdf_studio.field.templates.collection.note'), false);
	assert.equal(keys.has('pdf_studio.field.templates.collection.placeholder'), false);
});

test('S1: an operator-edited collection note is preserved and never plans an update on its own', () => {
	for (const note of ['Operator note', '', null]) {
		const snapshot = installedSnapshot();

		snapshot.collections.pdf_templates.note = note;

		const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

		assert.deepEqual(plan.conflicts, [], `note ${JSON.stringify(note)} conflicts nothing`);
		assert.deepEqual(plan.updateCollections, [], `note ${JSON.stringify(note)} alone never plans a collection update`);
	}
});

test('S1: an operator-edited collection note survives managed collection reconciliation', () => {
	for (const note of ['Operator note', '', null]) {
		const snapshot = installedSnapshot();
		const templates = snapshot.collections.pdf_templates;

		templates.note = note;
		templates.translations = [{ language: 'fr-FR', translation: 'Modèles PDF', singular: 'Modèle PDF', plural: 'Modèles PDF' }];
		templates.sortField = null;

		const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
		const update = plan.updateCollections.find((entry) => entry.collection === 'pdf_templates');

		assert.deepEqual(plan.conflicts, []);
		assert.ok(update, `note ${JSON.stringify(note)} still receives the managed collection update`);
		assert.equal('note' in update, false, `note ${JSON.stringify(note)} is never sent back in a patch`);
		assert.equal(update.sortField, 'sort');
		assert.ok(update.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'Modèles PDF'));
		assert.ok(update.translations.some((entry) => entry.language === 'es-MX' && entry.translation === 'Plantillas PDF'));
		assert.ok(update.translations.some((entry) => entry.language === 'en-US' && entry.translation === 'PDF Templates'));
	}
});

test('S1: fresh creation still seeds the collection notes on the created definitions', () => {
	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);

	assert.deepEqual(
		plan.createCollections.map((collection) => [collection.collection, collection.note]),
		PDF_STUDIO_SCHEMA.map((collection) => [collection.collection, collection.note]),
	);
});

test('S16: a legacy owned schema plans additive metadata, index/unique and audit-field updates', () => {
	const snapshot = installedSnapshot();

	for (const collection of Object.values(snapshot.collections)) {
		collection.translations = null;
		collection.sortField = null;

		for (const field of Object.values(collection.fields)) {
			field.translations = null;
			field.options = null;
			field.searchable = true;
			field.hidden = false;
			field.unique = false;
			field.indexed = false;
		}
	}

	for (const name of ['date_created', 'date_updated', 'user_created', 'user_updated', 'sort']) {
		delete snapshot.collections.pdf_templates.fields[name];
	}

	snapshot.relations = snapshot.relations.filter((relation) => relation.collection !== 'pdf_templates' || relation.field !== 'user_created' && relation.field !== 'user_updated');

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, []);
	assert.deepEqual(plan.updateCollections.map((update) => update.collection), ['pdf_templates', 'pdf_themes', 'pdf_settings']);
	assert.deepEqual(plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`), [
		'pdf_templates.date_created',
		'pdf_templates.date_updated',
		'pdf_templates.user_created',
		'pdf_templates.user_updated',
		'pdf_templates.sort',
	]);
	assert.deepEqual(plan.createRelations.map((relation) => `${relation.collection}.${relation.field}`), [
		'pdf_templates.user_created',
		'pdf_templates.user_updated',
	]);
	assert.ok(plan.updateFields.some((update) => update.collection === 'pdf_templates' && update.definition.field === 'html'));
	assert.ok(plan.updateFields.some((update) => update.collection === 'pdf_themes' && update.definition.field === 'name' && update.schema === true));
});

test('S3: describeConflicts feeds notReady with the exact location and reason', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_templates.fields.html = { type: 'integer', interface: 'input', special: [] };

	const detail = describeConflicts(planSchema(snapshot, PDF_STUDIO_SCHEMA).conflicts);
	const error = notReady(detail);

	assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
	assert.match(error.message, /pdf_templates\.html/);
	assert.match(error.message, /type "integer"/);
});

test('S10: header_html and footer_html are optional Code fields of pdf_templates', () => {
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');

	for (const name of ['header_html', 'footer_html']) {
		const field = templates.fields.find((entry) => entry.field === name);

		assert.equal(field.type, 'text');
		assert.equal(field.interface, 'input-code');
		assert.equal(field.options?.language, 'html');
		assert.notEqual(field.required, true);
		assert.equal(field.nullable, true);
	}
});

test('S10: a clean install plans both blocks inside the pdf_templates creation', () => {
	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);
	const templates = plan.createCollections.find((collection) => collection.collection === 'pdf_templates');

	assert.deepEqual(
		templates.fields.map((field) => field.field),
		['id', 'group_general', 'notice_general', 'name', 'theme', 'logo', 'group_content', 'notice_content', 'html', 'css', 'header_html', 'footer_html', 'group_document', 'notice_document', 'pdf_watermark', 'pdf_password_field', 'pdf_password', 'pdf_timezone', 'pdf_accessibility', 'notice_accessibility', 'pdf_tagged', 'pdf_bookmarks', 'pdf_bookmarks_notice', 'pdf_language', 'archived', 'date_created', 'date_updated', 'user_created', 'user_updated', 'sort'],
	);
});

test('S1: pdf_templates.logo is an optional native file-image UUID with bilingual label and seeded note', () => {
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const logo = templates.fields.find((field) => field.field === 'logo');

	assert.ok(logo, 'pdf_templates has a logo field');
	assert.equal(logo.type, 'uuid');
	assert.equal(logo.interface, 'file-image');
	assert.deepEqual(logo.special, ['file']);
	assert.equal(logo.nullable, true);
	assert.notEqual(logo.required, true);
	assert.equal(logo.searchable, false);
	assert.equal(logo.note, '$t:pdf_studio.field.templates.logo.note');
	assert.equal(logo.translations.find((entry) => entry.language === 'es-MX')?.translation, 'Logo');
	assert.equal(logo.translations.find((entry) => entry.language === 'en-US')?.translation, 'Logo');

	for (const language of ['es-MX', 'en-US']) {
		const row = TRANSLATION_STRINGS.find((entry) => entry.key === 'pdf_studio.field.templates.logo.note' && entry.language === language);

		assert.ok(row, `pdf_studio.field.templates.logo.note has a ${language} translation seed`);
		assert.ok(row.value.trim().length > 0, `pdf_studio.field.templates.logo.note has non-empty ${language} text`);
	}
});

test('S1: pdf_templates.logo relates to directus_files with SET NULL and upgrades additively', () => {
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const relation = (templates.relations ?? []).find((entry) => entry.field === 'logo');

	assert.ok(relation, 'pdf_templates declares a logo relation');
	assert.equal(relation.relatedCollection, 'directus_files');
	assert.equal(relation.onDelete, 'SET NULL');
	assert.equal(relation.onUpdate, 'NO ACTION');

	const installed = installedSnapshot();

	delete installed.collections.pdf_templates.fields.logo;
	installed.relations = installed.relations.filter((entry) => !(entry.collection === 'pdf_templates' && entry.field === 'logo'));

	const plan = planSchema(installed, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, [], 'the collection is not recreated');
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(plan.updateCollections, []);
	assert.deepEqual(
		plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`),
		['pdf_templates.logo'],
	);
	assert.deepEqual(
		plan.createRelations.map((entry) => `${entry.collection}.${entry.field}->${entry.relatedCollection}`),
		['pdf_templates.logo->directus_files'],
	);

	const second = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(second.addFields, [], 'a matching schema plans no further field additions');
	assert.deepEqual(second.createRelations, [], 'a matching schema plans no further relations');
});

test('S10: an installation without the two blocks plans exactly those two additive fields', () => {
	const installed = installedSnapshot();

	delete installed.collections.pdf_templates.fields.header_html;
	delete installed.collections.pdf_templates.fields.footer_html;

	const plan = planSchema(installed, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, [], 'the collection is not recreated');
	assert.deepEqual(
		plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`),
		['pdf_templates.header_html', 'pdf_templates.footer_html'],
	);
});

test('S21: pdf_templates.name is a required, non-null, searchable input with bilingual metadata and seeded notes', () => {
	const templates = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_templates');
	const name = templates.fields.find((field) => field.field === 'name');

	assert.ok(name, 'pdf_templates has a name field');
	assert.equal(name.type, 'string');
	assert.equal(name.interface, 'input');
	assert.equal(name.required, true);
	assert.equal(name.nullable, false);
	assert.equal(name.searchable, true);
	assert.equal(name.note, '$t:pdf_studio.field.templates.name.required_note');
	assert.equal(name.options?.placeholder, '$t:pdf_studio.field.templates.name.placeholder');
	assert.ok(name.options?.iconRight, 'the name field carries an iconRight');
	assert.equal(
		name.translations.find((entry) => entry.language === 'es-MX')?.translation,
		'Nombre de la plantilla',
	);
	assert.equal(
		name.translations.find((entry) => entry.language === 'en-US')?.translation,
		'Template name',
	);

	for (const key of ['pdf_studio.field.templates.name.required_note', 'pdf_studio.field.templates.name.placeholder']) {
		for (const language of ['es-MX', 'en-US']) {
			const row = TRANSLATION_STRINGS.find((entry) => entry.key === key && entry.language === language);

			assert.ok(row, `${key} has a ${language} translation seed`);
			assert.ok(row.value.trim().length > 0, `${key} has non-empty ${language} text`);
		}
	}
});

test('S1: a patch update of an ordinary field preserves operator metadata and unspecified flags', () => {
	const snapshot = installedSnapshot();
	const name = snapshot.collections.pdf_themes.fields.name;

	name.translations = [{ language: 'fr-FR', translation: 'Nom du modèle' }];
	name.note = 'Operator note';
	name.width = 'half';
	name.options = { ...name.options, customKey: 'keep' };
	name.hidden = true;
	name.readonly = true;
	name.searchable = false;
	name.indexed = true;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
	const update = plan.updateFields.find((entry) => entry.collection === 'pdf_themes' && entry.definition.field === 'name');

	assert.deepEqual(plan.conflicts, []);
	assert.ok(update, 'the missing bundle locales plan one patch update');
	assert.equal(update.definition.note, 'Operator note');
	assert.equal(update.definition.width, 'half');
	assert.equal(update.definition.hidden, true);
	assert.equal(update.definition.readonly, true);
	assert.equal(update.definition.searchable, false);
	assert.equal(update.definition.indexed, true, 'an unspecified indexed flag is preserved');
	assert.equal(update.definition.required, true, 'explicit bundle metadata is still applied');
	assert.equal(update.definition.nullable, false, 'explicit bundle metadata is still applied');
	assert.equal(update.definition.unique, true, 'explicit bundle metadata is still applied');
	assert.equal(update.schema, false, 'unspecified unique/indexed keep the existing schema flags');
	assert.deepEqual(update.definition.options, {
		iconRight: 'label',
		placeholder: '$t:pdf_studio.field.themes.name.placeholder',
		customKey: 'keep',
	});
	assert.ok(update.definition.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'Nom du modèle'));
	assert.ok(update.definition.translations.some((entry) => entry.language === 'es-MX' && entry.translation === 'Nombre'));
});

test('S1: an operator-edited seeded note is preserved and never plans an update on its own', () => {
	for (const note of ['Operator note', '', null]) {
		const snapshot = installedSnapshot();

		snapshot.collections.pdf_templates.fields.html.note = note;

		const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

		assert.deepEqual(plan.conflicts, [], `note ${JSON.stringify(note)} conflicts nothing`);
		assert.deepEqual(plan.updateFields, [], `note ${JSON.stringify(note)} alone never plans a field update`);
	}
});

test('S1: an operator-edited seeded note survives a managed patch while bundle metadata is applied', () => {
	const operatorCondition = { name: 'operator_flag', rule: { flag: { _eq: true } } };

	for (const note of ['Operator note', '', null]) {
		const snapshot = installedSnapshot();
		const html = snapshot.collections.pdf_templates.fields.html;

		html.translations = [{ language: 'fr-FR', translation: 'HTML' }];
		html.note = note;
		html.width = 'half';
		html.options = { ...html.options, customKey: 'keep' };
		html.hidden = true;
		html.indexed = true;
		html.searchable = true;
		html.conditions = [operatorCondition];

		const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
		const update = plan.updateFields.find((entry) => entry.collection === 'pdf_templates' && entry.definition.field === 'html');

		assert.ok(update, `note ${JSON.stringify(note)} still receives the managed update`);
		assert.equal(update.definition.note, note, `note ${JSON.stringify(note)} is preserved`);
		assert.equal(update.definition.width, 'half', 'operator width is preserved');
		assert.equal(update.definition.hidden, true, 'an unspecified flag is preserved');
		assert.equal(update.definition.indexed, true, 'an unspecified constraint is preserved');
		assert.equal(update.definition.searchable, false, 'the bundle-owned flag is applied');
		assert.deepEqual(update.definition.options, {
			language: 'html',
			iconRight: 'code',
			placeholder: '$t:pdf_studio.field.templates.html.placeholder',
			customKey: 'keep',
		});
		assert.deepEqual(update.definition.conditions, [operatorCondition], 'operator conditions are preserved');
		assert.ok(update.definition.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'HTML'));
		assert.ok(update.definition.translations.some((entry) => entry.language === 'en-US' && entry.translation === 'HTML'));
		assert.equal(update.schema, false, 'unspecified unique/indexed keep the existing schema flags');
	}
});

test('S1: an ordinary schema patch keeps unspecified unique and indexed constraints', () => {
	const snapshot = installedSnapshot();
	const name = snapshot.collections.pdf_templates.fields.name;

	name.required = false;
	name.nullable = true;
	name.unique = true;
	name.indexed = true;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
	const update = plan.updateFields.find((entry) => entry.collection === 'pdf_templates' && entry.definition.field === 'name');

	assert.ok(update);
	assert.equal(update.schema, true, 'the required non-null change alters the column');
	assert.equal(update.definition.nullable, false, 'the bundle requires a non-null name (S45)');
	assert.equal(update.definition.required, true);
	assert.equal(update.definition.unique, true, 'an unspecified unique flag is preserved');
	assert.equal(update.definition.indexed, true, 'an unspecified indexed flag is preserved');
});

test('S1: operator cosmetic metadata alone never plans a field update', () => {
	const snapshot = installedSnapshot();
	const name = snapshot.collections.pdf_themes.fields.name;

	name.note = 'Operator note';
	name.width = 'half';
	name.options = { ...name.options, customKey: 'keep' };
	name.hidden = true;
	name.indexed = true;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.updateFields, []);
});

test('S45: an existing optional template name plans a required non-null update', () => {
	const installed = installedSnapshot();
	const name = installed.collections.pdf_templates.fields.name;
	name.required = false;
	name.nullable = true;

	const plan = planSchema(installed, PDF_STUDIO_SCHEMA);
	const update = plan.updateFields.find((entry) => entry.collection === 'pdf_templates' && entry.definition.field === 'name');

	assert.deepEqual(plan.conflicts, []);
	assert.ok(update, 'the existing name field is updated');
	assert.equal(update.schema, true);
	assert.equal(update.definition.required, true);
	assert.equal(update.definition.nullable, false);
});

test('S21: an existing pdf_templates without name plans one additive field and is idempotent', () => {
	const installed = installedSnapshot();

	delete installed.collections.pdf_templates.fields.name;

	const plan = planSchema(installed, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, [], 'the collection is not recreated');
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(
		plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`),
		['pdf_templates.name'],
	);
	assert.equal(plan.addFields[0].definition.interface, 'input');
	assert.equal(plan.addFields[0].definition.nullable, false);
	assert.equal(plan.addFields[0].definition.required, true);

	const second = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(second.addFields, [], 'a matching schema plans no further field additions');
});

test('S13: the presets name a delivered family through --font-*, always with a literal fallback', () => {
	const byName = Object.fromEntries(THEME_SEEDS.map((theme) => [theme.name, theme.css]));

	// The rebased presets keep the families they already shipped with.
	assert.match(byName.Professional, /--pdf-font-family: var\(--font-inter, "Inter"\), "Helvetica Neue", Arial, sans-serif;/);
	assert.match(byName.Corporate, /--pdf-font-family: var\(--font-open-sans, "Open Sans"\), "Segoe UI", Arial, sans-serif;/);
	assert.match(byName.Modern, /--pdf-font-family: var\(--font-inter, "Inter"\), system-ui, sans-serif;/);

	// Every new preset reads its own delivered family (S14).
	assert.match(byName.Welcoming, /--pdf-font-family: var\(--font-roboto, "Roboto"\)/);
	assert.match(byName.Playful, /--pdf-font-family: var\(--font-poppins, "Poppins"\)/);
	assert.match(byName.Editorial, /--pdf-font-family: var\(--font-lato, "Lato"\)/);
	assert.match(byName.Executive, /--pdf-font-family: var\(--font-lato, "Lato"\)/);
	assert.match(byName.Technical, /--pdf-font-family: var\(--font-geist, "Geist"\)/);
	assert.match(byName.Software, /--pdf-font-family: var\(--font-inter, "Inter"\)/);

	// A bare var() would make font-family invalid at computed-value time when the family
	// is not delivered, so every reference carries its own fallback.
	for (const theme of THEME_SEEDS) {
		for (const match of theme.css.matchAll(/var\(--font-[a-z0-9-]+([^)]*)\)/g)) {
			assert.match(match[1], /^,\s*"[^"]+"$/, `${theme.name}: ${match[0]} needs a quoted fallback family`);
		}
	}
});

test('S14: one preset per delivered family, and every family it names is delivered', () => {
	const delivered = ['geist', 'geist-mono', 'inter', 'jetbrains-mono', 'lato', 'open-sans', 'poppins', 'roboto'];
	const named = new Set();

	assert.equal(THEME_SEEDS.length, 9, 'nine presets over eight delivered families');

	for (const theme of THEME_SEEDS) {
		for (const match of theme.css.matchAll(/var\(--font-([a-z0-9-]+),/g)) named.add(match[1]);
	}

	assert.deepEqual(
		[...named].sort(),
		delivered,
		'every preset reads a family fonts/ ships, and every shipped family has a preset',
	);
});

test('S14: Minimal and Elegant are gone, and no preset depends on a family fonts/ does not ship', () => {
	const names = THEME_SEEDS.map((theme) => theme.name);

	for (const removed of ['Minimal', 'Elegant']) {
		assert.ok(!names.includes(removed), `${removed} had no delivered family`);
	}

	for (const theme of THEME_SEEDS) {
		assert.doesNotMatch(
			theme.css,
			/--pdf-font-family: (?:system-ui|Georgia)/,
			`${theme.name} must not open its stack with a family fonts/ does not ship`,
		);
	}
});

test('S14: Executive sets its heading weight on the headings themselves', () => {
	const executive = THEME_SEEDS.find((theme) => theme.name === 'Executive');

	assert.match(executive.css, /h1, h2, h3, h4, h5, h6 \{[^}]*font-weight: 900;/);
});

test('S33: pdf_settings carries color_mode, optimize and optimize_passes with bilingual labels and seeded notes', () => {
	const settingsCollection = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_settings');
	const byName = Object.fromEntries(settingsCollection.fields.map((field) => [field.field, field]));
	const colorMode = byName.color_mode;
	const optimize = byName.optimize;
	const passes = byName.optimize_passes;

	assert.equal(colorMode.type, 'string');
	assert.equal(colorMode.interface, 'select-radio');
	assert.equal(colorMode.nullable, true);
	assert.notEqual(colorMode.required, true);
	assert.equal(colorMode.searchable, false);
	assert.equal(colorMode.defaultValue, null);
	assert.deepEqual(colorMode.options?.choices, [
		{ text: '$t:pdf_studio.field.settings.color_mode.color', value: 'color' },
		{ text: '$t:pdf_studio.field.settings.color_mode.gray', value: 'gray' },
		{ text: '$t:pdf_studio.field.settings.color_mode.cmyk', value: 'cmyk' },
		{ text: '$t:pdf_studio.field.settings.color_mode.rgb', value: 'rgb' },
	]);
	assert.equal(colorMode.note, '$t:pdf_studio.field.settings.color_mode.note');

	assert.equal(optimize.type, 'boolean');
	assert.equal(optimize.interface, 'boolean');
	assert.equal(optimize.nullable, true);
	assert.equal(optimize.searchable, false);
	assert.equal(optimize.defaultValue, true);
	assert.equal(optimize.note, '$t:pdf_studio.field.settings.optimize.note');

	assert.equal(passes.type, 'json');
	assert.equal(passes.interface, 'select-multiple-checkbox');
	assert.equal(passes.nullable, true);
	assert.equal(passes.searchable, false);
	assert.equal(passes.defaultValue, null);
	assert.equal(passes.note, '$t:pdf_studio.field.settings.optimize_passes.note');

	const labels = {
		color_mode: ['Modo de color', 'Color mode'],
		optimize: ['Optimizar PDF', 'Optimize PDF'],
		optimize_passes: ['Pases de optimización', 'Optimization passes'],
	};

	for (const [name, [es, en]] of Object.entries(labels)) {
		const field = byName[name];

		assert.equal(field.translations.find((entry) => entry.language === 'es-MX')?.translation, es, `${name} es-MX label`);
		assert.equal(field.translations.find((entry) => entry.language === 'en-US')?.translation, en, `${name} en-US label`);
	}

	const keys = [
		'pdf_studio.field.settings.color_mode.color',
		'pdf_studio.field.settings.color_mode.gray',
		'pdf_studio.field.settings.color_mode.note',
		'pdf_studio.field.settings.optimize.note',
		'pdf_studio.field.settings.optimize_passes.note',
		'pdf_studio.field.settings.optimize_passes.placeholder',
	];

	for (const key of keys) {
		for (const language of ['es-MX', 'en-US']) {
			const row = TRANSLATION_STRINGS.find((entry) => entry.key === key && entry.language === language);

			assert.ok(row, `${key} has a ${language} translation seed`);
			assert.ok(row.value.trim().length > 0, `${key} has non-empty ${language} text`);
		}
	}

	assert.equal(TRANSLATION_STRINGS.find((row) => row.key === 'pdf_studio.field.settings.color_mode.gray' && row.language === 'es-MX')?.value, 'Grises');
	assert.equal(TRANSLATION_STRINGS.find((row) => row.key === 'pdf_studio.field.settings.color_mode.gray' && row.language === 'en-US')?.value, 'Gray');
});

test('S1: a clean install seeds the default pdf_settings row alongside the nine presets', () => {
	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);
	const settingsBatch = plan.seedItems.find((seed) => seed.collection === 'pdf_settings');

	assert.ok(settingsBatch, 'pdf_settings is seeded on install');
	assert.equal(settingsBatch.rows.length, 1);
	assert.deepEqual(settingsBatch.rows, [SETTINGS_DEFAULTS]);

	const themeBatch = plan.seedItems.find((seed) => seed.collection === 'pdf_themes');

	assert.ok(themeBatch, 'the theme presets are still seeded');
	assert.equal(themeBatch.rows.length, 9);
	assert.deepEqual(
		themeBatch.rows.map((row) => row.name),
		THEME_SEEDS.map((theme) => theme.name),
	);
});

test('S1: the pdf_settings seed is accepted by the settings boundary and matches the documented defaults', () => {
	const settings = PDF_STUDIO_SCHEMA.find((collection) => collection.collection === 'pdf_settings');

	assert.ok(settings?.seeds, 'the definition declares a pdf_settings seed');
	assert.equal(settings.seeds.length, 1);
	assert.deepEqual(settings.seeds[0], SETTINGS_DEFAULTS);
	assert.deepEqual(parsePdfSettings(settings.seeds[0]), SETTINGS_DEFAULTS);
});

test('S1: an existing empty pdf_settings collection is seeded with the defaults', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_settings.hasItems = false;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
	const settingsBatch = plan.seedItems.find((seed) => seed.collection === 'pdf_settings');

	assert.deepEqual(plan.conflicts, []);
	assert.ok(settingsBatch, 'an empty pdf_settings collection is seeded');
	assert.deepEqual(settingsBatch.rows, [SETTINGS_DEFAULTS]);
	assert.equal(
		plan.seedItems.some((seed) => seed.collection === 'pdf_themes'),
		false,
		'a non-empty theme collection is left untouched',
	);
});

test('S1: an existing saved pdf_settings row is never replaced or re-seeded', () => {
	const plan = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.seedItems, []);
	assert.ok(!exportedPlanKeys(plan).some((key) => /replace|overwrite/i.test(key)), 'a plan carries no overwrite step');
});

test('S33: an existing pdf_settings without the quality fields plans exactly those additive fields and is idempotent', () => {
	const installed = installedSnapshot();

	for (const name of ['color_mode', 'optimize', 'optimize_passes']) {
		delete installed.collections.pdf_settings.fields[name];
	}

	const plan = planSchema(installed, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.createCollections, [], 'the collection is not recreated');
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(
		plan.addFields.map((addition) => `${addition.collection}.${addition.definition.field}`),
		['pdf_settings.color_mode', 'pdf_settings.optimize', 'pdf_settings.optimize_passes'],
	);
	assert.equal(plan.addFields[1].definition.defaultValue, true);

	const second = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(second.addFields, [], 'a matching schema plans no further field additions');
});

test('S14: Technical labels and Software code blocks carry the element rules the contract now allows', () => {
	const byName = Object.fromEntries(THEME_SEEDS.map((theme) => [theme.name, theme.css]));

	assert.match(byName.Technical, /th \{[^}]*font-family: var\(--font-geist-mono, "Geist Mono"\)/);
	assert.match(byName.Technical, /th \{[^}]*text-transform: uppercase;/);
	assert.match(byName.Technical, /th \{[^}]*letter-spacing: 0\.08em;/);

	assert.match(byName.Software, /pre, code \{[^}]*font-family: var\(--font-jetbrains-mono, "JetBrains Mono"\), monospace;/);
	assert.match(byName.Software, /pre, code \{[^}]*background: #0f172a;/);
});

test('S1–S2: all nine presets ship complete stylesheets and keep their seeded names and descriptions', () => {
	const byName = Object.fromEntries(THEME_SEEDS.map((theme) => [theme.name, theme]));
	const descriptions = {
		Professional: 'Sans serif sobria, azul marino y titulares en mayúsculas.',
		Modern: 'Sans geométrica, acento violeta y titulares en minúsculas.',
		Corporate: 'Azul corporativo, filas alternas y encabezado de tabla destacado.',
		Welcoming: 'Roboto, verde cálido y filas amplias para un tono cercano.',
		Playful: 'Poppins geométrica, titulares en negrita y ámbar cálido.',
		Editorial: 'Lato humanista, bronce y líneas finas con titulares en cursiva.',
		Executive: 'Lato Black, azul marino profundo y titulares espaciados en mayúsculas.',
		Technical: 'Geist y Geist Mono, pizarra fría y bordes de un solo trazo para listas densas.',
		Software: 'Inter con bloques de código en JetBrains Mono y acento verde azulado.',
	};

	assert.deepEqual(Object.keys(byName).sort(), Object.keys(descriptions).sort(), 'the nine presets keep their names');

	for (const [name, description] of Object.entries(descriptions)) {
		assert.equal(byName[name].description, description, `${name} keeps its seeded description`);
		assert.match(byName[name].css, /\nbody \{/, `${name} ships a complete stylesheet`);
	}

	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);
	const themeBatches = plan.seedItems.filter((seed) => seed.collection === 'pdf_themes');

	assert.equal(themeBatches.length, 1, 'the same single theme seed batch is planned');
	assert.deepEqual(
		themeBatches[0].rows.map((row) => row.name),
		THEME_SEEDS.map((theme) => theme.name),
	);
	assert.deepEqual(
		themeBatches[0].rows.map((row) => row.css),
		THEME_SEEDS.map((theme) => theme.css),
	);
});

test('S13: operator choices and edited labels survive, and only what is missing is added', () => {
	const snapshot = installedSnapshot();
	const colorMode = snapshot.collections.pdf_settings.fields.color_mode;
	const operator = { text: 'Sepia', value: 'sepia' };
	const edited = { text: 'Full color', value: 'color' };

	colorMode.options = { ...colorMode.options, choices: [edited, operator] };
	colorMode.translations = [{ language: 'en-US', translation: 'Ink' }];
	snapshot.collections.pdf_templates.translations = [{ language: 'en-US', translation: 'Layouts', singular: 'Layout', plural: 'Layouts' }];

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
	const update = plan.updateFields.find((entry) => entry.definition.field === 'color_mode');
	const choices = update.definition.options.choices;

	assert.deepEqual(choices.slice(0, 2), [edited, operator]);
	assert.deepEqual(choices.map((choice) => choice.value), ['color', 'sepia', 'gray', 'cmyk', 'rgb']);
	assert.deepEqual(update.definition.translations.map((entry) => [entry.language, entry.translation]), [['en-US', 'Ink'], ['es-MX', 'Modo de color']]);

	const collection = plan.updateCollections.find((entry) => entry.collection === 'pdf_templates');
	assert.equal(collection.translations.find((entry) => entry.language === 'en-US').translation, 'Layouts');
	assert.ok(collection.translations.some((entry) => entry.language === 'es-MX'));
});

// ---------------------------------------------------------------------------
// T6 (S9–S11): placeholders, archive, defaults (L15/L17).
// ---------------------------------------------------------------------------

test('T6 S9: pdf_watermark and pdf_password_field carry bilingual placeholders seeded in both languages', () => {
	const templates = PDF_STUDIO_SCHEMA.find((definition) => definition.collection === 'pdf_templates');

	for (const field of ['pdf_watermark', 'pdf_password_field']) {
		const placeholderKey = templates.fields.find((entry) => entry.field === field).options.placeholder;

		assert.match(placeholderKey, /^\$t:pdf_studio\.field\.templates\./, `${field} shows a translation-string placeholder`);

		const seeded = TRANSLATION_STRINGS.filter((row) => row.key === placeholderKey.slice(3));

		assert.deepEqual(seeded.map((row) => row.language).sort(), ['en-US', 'es-MX'], `${field} placeholder is seeded in both languages`);
	}
});

test('T6 S11: pdf_timezone defaults to UTC and pdf_language defaults to en-US with only Spanish and English', () => {
	const templates = PDF_STUDIO_SCHEMA.find((definition) => definition.collection === 'pdf_templates');

	assert.equal(templates.fields.find((entry) => entry.field === 'pdf_timezone').defaultValue, 'UTC');
	assert.equal(templates.fields.find((entry) => entry.field === 'pdf_language').defaultValue, 'en-US');
	assert.deepEqual(
		templates.fields.find((entry) => entry.field === 'pdf_language').options.choices.map((choice) => choice.value),
		['es-MX', 'en-US'],
		'the document language offers only es-MX and en-US',
	);
});

test('T7 L23: the language dropdown offers no other value and no empty one; stored tags stay valid', () => {
	const templates = PDF_STUDIO_SCHEMA.find((definition) => definition.collection === 'pdf_templates');
	const language = templates.fields.find((entry) => entry.field === 'pdf_language');

	assert.equal(language.options.allowOther, false);
	assert.equal(language.options.allowNone, false);
	assert.match(JSON.stringify(language.validation), /pdf_language/, 'the language-tag validation stays so stored tags remain valid');
});

test('T6 S10: a clean install creates the hidden archived boolean field and the native archive settings', () => {
	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);

	for (const collection of ['pdf_templates', 'pdf_themes']) {
		const created = plan.createCollections.find((entry) => entry.collection === collection);
		const archived = created.fields.find((entry) => entry.field === 'archived');

		assert.ok(archived, `${collection} carries an archived field`);
		assert.equal(archived.type, 'boolean');
		assert.equal(archived.defaultValue, false, 'rows are not archived by default and never null');
		assert.equal(archived.nullable, false);
		assert.equal(archived.hidden, true, 'the archive action manages the field, so the form hides it');
		assert.deepEqual(created.archive, { field: 'archived', value: 'true', unarchiveValue: 'false', appFilter: true }, `${collection} is configured to archive natively`);
	}
});

test('T6 S10/L17: an installed host without archive settings adopts them once; an administrator archive field is left alone; a second startup plans nothing', () => {
	// Upgraded host: rows exist, the archived column and the archive meta are missing.
	const legacy = structuredClone(installedSnapshot());

	for (const collection of ['pdf_templates', 'pdf_themes']) {
		delete legacy.collections[collection].fields.archived;
		legacy.collections[collection].archiveField = null;
		legacy.collections[collection].archiveValue = null;
		legacy.collections[collection].unarchiveValue = null;
		legacy.collections[collection].archiveAppFilter = null;
	}

	const first = planSchema(legacy, PDF_STUDIO_SCHEMA);

	assert.deepEqual(
		first.updateCollections.map((update) => update.collection).sort(),
		['pdf_templates', 'pdf_themes'],
		'both collections adopt the archive settings',
	);

	for (const update of first.updateCollections) {
		assert.deepEqual(update.archive, { archiveField: 'archived', archiveValue: 'true', unarchiveValue: 'false', archiveAppFilter: true });
	}

	assert.equal(first.addFields.filter((add) => add.definition.field === 'archived').length, 2, 'both collections gain the archived column');

	// An administrator who chose another archive field is never rewritten.
	const customized = structuredClone(installedSnapshot());
	customized.collections.pdf_templates.archiveField = 'status';
	customized.collections.pdf_templates.archiveValue = 'retired';
	customized.collections.pdf_templates.fields.status = { type: 'string', interface: null, special: [] };

	const kept = planSchema(customized, PDF_STUDIO_SCHEMA);
	const templatesUpdate = kept.updateCollections.find((update) => update.collection === 'pdf_templates');

	assert.equal(templatesUpdate?.archive, undefined, 'an administrator archive field is left alone');

	// After adoption a second startup plans nothing.
	const second = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.deepEqual(second.updateCollections, [], 'a second startup changes nothing at collection level');
	assert.equal(second.addFields.some((add) => add.definition.field === 'archived'), false, 'a second startup adds no archived column');
});

test('T6 S11/L17: an upgraded host gains the UTC and en-US defaults once; operator defaults and shipped-row shapes survive', () => {
	// Upgraded host: shipped defaults (none) and the shipped three-choice list.
	const legacy = structuredClone(installedSnapshot());

	for (const field of ['pdf_timezone', 'pdf_language']) {
		legacy.collections.pdf_templates.fields[field].defaultValue = null;
	}
	legacy.collections.pdf_templates.fields.pdf_language.options = {
		allowOther: true,
		allowNone: true,
		placeholder: '$t:pdf_studio.field.templates.pdf_language.placeholder',
		choices: [
			{ text: 'Español (México) · es-MX', value: 'es-MX' },
			{ text: 'English (United States) · en-US', value: 'en-US' },
			{ text: 'Português (Brasil) · pt-BR', value: 'pt-BR' },
		],
	};

	const plan = planSchema(legacy, PDF_STUDIO_SCHEMA);
	const timezone = plan.updateFields.find((entry) => entry.definition.field === 'pdf_timezone');
	const language = plan.updateFields.find((entry) => entry.definition.field === 'pdf_language');

	assert.ok(timezone, 'pdf_timezone plans an update');
	assert.equal(timezone.definition.defaultValue, 'UTC');
	assert.equal(timezone.schema, true, 'the default lives on the column, so the schema is patched');
	assert.ok(language, 'pdf_language plans an update');
	assert.equal(language.definition.defaultValue, 'en-US');
	assert.deepEqual(language.definition.options.choices.map((choice) => choice.value), ['es-MX', 'en-US'], 'the shipped choice list is replaced by the two languages');
	assert.equal(language.definition.options.allowOther, false, 'L23: the shipped options lose free entry');
	assert.equal(language.definition.options.allowNone, false);

	// An operator default and customized choices survive.
	const customized = structuredClone(legacy);
	customized.collections.pdf_templates.fields.pdf_timezone.defaultValue = 'America/Mexico_City';
	customized.collections.pdf_templates.fields.pdf_language.options.choices = [
		{ text: 'Español', value: 'es-MX' },
		{ text: 'English', value: 'en-US' },
		{ text: 'Português', value: 'pt-BR' },
	];

	const kept = planSchema(customized, PDF_STUDIO_SCHEMA);
	const timezoneKept = kept.updateFields.find((entry) => entry.definition.field === 'pdf_timezone');
	const languageKept = kept.updateFields.find((entry) => entry.definition.field === 'pdf_language');

	assert.equal(timezoneKept?.schema, undefined, 'an operator default is never replaced');
	if (timezoneKept) assert.equal(timezoneKept.definition.defaultValue, 'America/Mexico_City');
	assert.ok(languageKept, 'the customized list is patched, not replaced');
	assert.deepEqual(languageKept.definition.options.choices.map((choice) => choice.value).sort(), ['en-US', 'es-MX', 'pt-BR'], 'operator choices are kept');
	assert.equal(languageKept.definition.options.allowOther, true, 'L23: customized options keep free entry');
	assert.equal(languageKept.definition.options.allowNone, true);

	// A second startup on the adopted schema plans nothing.
	const second = planSchema(installedSnapshot(), PDF_STUDIO_SCHEMA);

	assert.equal(second.updateFields.some((entry) => entry.definition.field === 'pdf_timezone'), false);
	assert.equal(second.updateFields.some((entry) => entry.definition.field === 'pdf_language'), false);
});

test('T6 S10: archived rows leave the native selectors: the theme selector and the collection template selector filter them', () => {
	const templates = PDF_STUDIO_SCHEMA.find((definition) => definition.collection === 'pdf_templates');
	const themeFilter = templates.fields.find((entry) => entry.field === 'theme').options.filter;

	assert.ok(themeFilter, 'the theme selector filters archived themes');
	assert.match(JSON.stringify(themeFilter), /archived/);

	const assignment = SYSTEM_SCHEMA.find((definition) => definition.collection === 'directus_collections').fields.find((entry) => entry.field === 'pdf_studio_template_ref');

	assert.ok(assignment.options.filter, 'the collection template selector filters archived templates');
	assert.match(JSON.stringify(assignment.options.filter), /archived/);
});

test('T6 S10/L17: an upgraded host gains the archived filter on the collection template selector; a custom filter survives', () => {
	const snapshot = () => ({
		collections: {
			directus_collections: {
				singleton: false,
				hasItems: false,
				fields: {
					pdf_studio_template_ref: {
						type: 'json',
						interface: 'collection-item-dropdown',
						special: ['cast-json'],
						options: { selectedCollection: 'pdf_templates', template: '{{name}}' },
					},
				},
			},
		},
		relations: [],
	});
	const find = (plan) => plan.updateFields.find((entry) => entry.definition.field.startsWith('pdf_studio_template'));
	const field = SYSTEM_SCHEMA[0].fields.find((entry) => entry.interface === 'collection-item-dropdown').field;
	const upgraded = snapshot();

	upgraded.collections.directus_collections.fields = { [field]: upgraded.collections.directus_collections.fields.pdf_studio_template_ref };
	assert.match(JSON.stringify(find(planSchema(upgraded, SYSTEM_SCHEMA)).definition.options.filter), /archived/);

	const custom = structuredClone(upgraded);
	const own = { name: { _starts_with: 'A' } };

	custom.collections.directus_collections.fields[field].options.filter = own;
	assert.deepEqual(find(planSchema(custom, SYSTEM_SCHEMA)).definition.options.filter, own);
});

test('T6 L17: a customized placeholder or theme filter survives and an empty one is filled', () => {
	const snapshot = installedSnapshot();
	const fields = snapshot.collections.pdf_templates.fields;
	const own = { name: { _neq: 'x' } };

	fields.pdf_watermark.options = { iconRight: 'branding_watermark', placeholder: 'Mi marca' };
	fields.pdf_password_field.options = { iconRight: 'lock' };
	fields.theme.options = { ...fields.theme.options, filter: own };

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);
	const update = (name) => plan.updateFields.find((entry) => entry.definition.field === name);

	assert.equal(update('pdf_watermark'), undefined);
	assert.equal(update('theme'), undefined);
	assert.equal(update('pdf_password_field').definition.options.placeholder, '$t:pdf_studio.field.templates.pdf_password_field.placeholder');
});

test('T6 L17: a default an administrator removed from another field is not restored', () => {
	const snapshot = installedSnapshot();

	snapshot.collections.pdf_settings.fields.optimize.defaultValue = null;

	assert.equal(planSchema(snapshot, PDF_STUDIO_SCHEMA).updateFields.some((entry) => entry.definition.field === 'optimize'), false);
});

test('T6 S10: the archived field is labelled in both languages', () => {
	const templates = PDF_STUDIO_SCHEMA.find((definition) => definition.collection === 'pdf_templates');

	assert.deepEqual(
		templates.fields.find((entry) => entry.field === 'archived').translations.map((entry) => entry.translation),
		['Archivado', 'Archived'],
	);
});

// ---------------------------------------------------------------------------
// T7 (S8): the fixed, encrypted PDF password.
// ---------------------------------------------------------------------------

const templateField = (name) => PDF_STUDIO_SCHEMA.find((definition) => definition.collection === 'pdf_templates').fields.find((entry) => entry.field === name);
const texts = (key) => Object.fromEntries(TRANSLATION_STRINGS.filter((row) => `$t:${row.key}` === key).map((row) => [row.language, row.value]));

test('T7 S8: pdf_password is a masked, encrypted, unsearchable text field in Document options', () => {
	const field = templateField('pdf_password');

	assert.equal(field.type, 'text', 'the encrypted text grows with the password');
	assert.equal(field.interface, 'input');
	assert.equal(field.options.masked, true);
	assert.deepEqual(field.special, ['encrypt']);
	assert.equal(field.nullable, true);
	assert.equal(field.searchable, false);
	assert.equal(field.group, 'group_document');
	assert.equal(field.defaultValue, undefined);
	assert.deepEqual(field.translations.map((entry) => entry.translation), ['Contraseña del PDF', 'PDF password']);

	for (const key of [field.note, field.options.placeholder]) assert.deepEqual(Object.keys(texts(key)).sort(), ['en-US', 'es-MX']);

	// Both notes say which of the two wins.
	for (const name of ['pdf_password', 'pdf_password_field']) {
		assert.match(texts(templateField(name).note)['en-US'], /record field.*wins/i, name);
		assert.match(texts(templateField(name).note)['es-MX'], /campo del registro.*manda/i, name);
	}

	assert.deepEqual(templateField('pdf_password_field').translations.map((entry) => entry.translation), [
		'Campo del registro con la contraseña', 'Record field holding the password',
	]);
});

test('T7 S8: an upgraded host gains pdf_password in Document options and nothing else moves', () => {
	const snapshot = installedSnapshot();

	delete snapshot.collections.pdf_templates.fields.pdf_password;

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.deepEqual(plan.conflicts, []);
	assert.deepEqual(plan.updateFields, []);
	assert.deepEqual(plan.addFields.map((entry) => [entry.collection, entry.definition.field, entry.definition.group, entry.definition.sort]), [
		['pdf_templates', 'pdf_password', 'group_document', undefined],
	]);
});

test('T7 S8: a pdf_password field without the encrypt special stops initialization', () => {
	const snapshot = installedSnapshot();

	snapshot.collections.pdf_templates.fields.pdf_password.special = [];

	assert.deepEqual(planSchema(snapshot, PDF_STUDIO_SCHEMA).conflicts.map((entry) => entry.location), ['pdf_templates.pdf_password']);
});

test('T7 S8: the shipped label of pdf_password_field is replaced once, an administrator label and note are kept', () => {
	const shipped = installedSnapshot();
	const label = (es, en) => [{ language: 'es-MX', translation: es }, { language: 'en-US', translation: en }];

	shipped.collections.pdf_templates.fields.pdf_password_field.translations = label('Campo de contraseña', 'Password field');

	const update = planSchema(shipped, PDF_STUDIO_SCHEMA).updateFields.find((entry) => entry.definition.field === 'pdf_password_field');

	assert.deepEqual(update.definition.translations, label('Campo del registro con la contraseña', 'Record field holding the password'));

	const own = installedSnapshot();

	own.collections.pdf_templates.fields.pdf_password_field.translations = label('Mi campo', 'My field');
	own.collections.pdf_templates.fields.pdf_password_field.note = 'My own note';

	assert.deepEqual(planSchema(own, PDF_STUDIO_SCHEMA).updateFields, []);
});
