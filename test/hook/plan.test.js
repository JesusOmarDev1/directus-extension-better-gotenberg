import test from 'node:test';
import assert from 'node:assert/strict';

import { describeConflicts, planSchema } from '../../src/shared/schema/plan.ts';
import { PDF_STUDIO_SCHEMA, THEME_SEEDS, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { notReady } from '../../src/shared/errors.ts';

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
				special: [...(field.special ?? [])],
				options: field.options ?? null,
				note: field.note ?? null,
				translations: field.translations ?? null,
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
		['pdf_themes'],
	);
	assert.equal(plan.seedItems[0].rows.length, 9);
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
		'id', 'name', 'collection', 'html', 'css', 'header_html', 'footer_html', 'theme',
		'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	]);
	assert.deepEqual(fields.pdf_themes, [
		'id', 'name', 'description', 'css',
		'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	]);
	assert.deepEqual(fields.pdf_settings, [
		'id', 'gotenberg_url', 'filename_prefix', 'batch_size', 'timeout_seconds',
		'color_mode', 'optimize', 'optimize_passes',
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
	assert.equal(plan.skip.fields.length, 35, 'every existing field is reported as skipped');
	assert.deepEqual(plan.skip.relations, [
		'pdf_templates.theme',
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

test('S3: a field that kept its type but lost the Code interface conflicts', () => {
	const snapshot = installedSnapshot();
	snapshot.collections.pdf_themes.fields.css = { type: 'text', interface: 'input-multiline', special: [] };

	const plan = planSchema(snapshot, PDF_STUDIO_SCHEMA);

	assert.equal(plan.conflicts.length, 1);
	assert.equal(plan.conflicts[0].location, 'pdf_themes.css');
	assert.match(plan.conflicts[0].reason, /interface "input-code"/);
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
	assert.equal(templates.fields.find((field) => field.field === 'collection').indexed, true);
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
	assert.equal(
		templates.fields.find((field) => field.field === 'collection').translations.find((entry) => entry.language === 'en-US')?.translation,
		'Collection',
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
	assert.ok(plan.updateFields.some((update) => update.collection === 'pdf_templates' && update.definition.field === 'collection' && update.schema === true));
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
		['id', 'name', 'collection', 'html', 'css', 'header_html', 'footer_html', 'theme', 'date_created', 'date_updated', 'user_created', 'user_updated', 'sort'],
	);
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

	assert.match(executive.css, /h1, h2, h3, h4, h5, h6 \{ font-weight: 900; \}/);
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
		{ text: 'Color', value: 'color' },
		{ text: 'Gray', value: 'gray' },
	]);
	assert.equal(colorMode.note, '$t:pdf_studio.field.settings.color_mode.note');

	assert.equal(optimize.type, 'boolean');
	assert.equal(optimize.interface, 'boolean');
	assert.equal(optimize.nullable, true);
	assert.equal(optimize.searchable, false);
	assert.equal(optimize.defaultValue, true);
	assert.equal(optimize.note, '$t:pdf_studio.field.settings.optimize.note');

	assert.equal(passes.type, 'json');
	assert.equal(passes.interface, 'input-code');
	assert.equal(passes.options?.language, 'json');
	assert.equal(passes.nullable, true);
	assert.equal(passes.searchable, false);
	assert.equal(passes.defaultValue, null);
	assert.equal(passes.note, '$t:pdf_studio.field.settings.optimize_passes.note');
	assert.equal(passes.options?.placeholder, '$t:pdf_studio.field.settings.optimize_passes.placeholder');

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
