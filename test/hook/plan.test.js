import test from 'node:test';
import assert from 'node:assert/strict';

import { describeConflicts, planSchema } from '../../src/shared/schema/plan.ts';
import { PDF_STUDIO_SCHEMA, THEME_SEEDS } from '../../src/shared/schema/definition.ts';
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
			};
		}

		collections[definition.collection] = { singleton: definition.singleton, hasItems: true, fields };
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
	assert.deepEqual(
		plan.createRelations.map((relation) => `${relation.collection}.${relation.field}->${relation.relatedCollection}`),
		['pdf_templates.theme->pdf_themes'],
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

	assert.deepEqual(fields.pdf_templates, ['id', 'collection', 'html', 'css', 'header_html', 'footer_html', 'theme']);
	assert.deepEqual(fields.pdf_themes, ['id', 'name', 'description', 'css', 'date_created', 'date_updated']);
	assert.deepEqual(fields.pdf_settings, ['id', 'gotenberg_url', 'filename_prefix', 'batch_size', 'timeout_seconds']);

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
	assert.equal(plan.skip.fields.length, 18, 'every existing field is reported as skipped');
	assert.deepEqual(plan.skip.relations, ['pdf_templates.theme']);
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
	assert.ok(!exportedPlanKeys(plan).some((key) => /update|replace|alter/i.test(key)), 'a plan carries no overwrite step');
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
	assert.deepEqual(plan.addFields[0].definition.options, { language: 'css' });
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
		['pdf_templates.theme'],
	);
});

test('S3: a relation pointing at another collection conflicts instead of being replaced', () => {
	const snapshot = installedSnapshot();
	snapshot.relations = [{ collection: 'pdf_templates', field: 'theme', relatedCollection: 'some_other_collection' }];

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
		assert.deepEqual(field.options, { language: 'html' });
		assert.notEqual(field.required, true);
		assert.equal(field.nullable, true);
	}
});

test('S10: a clean install plans both blocks inside the pdf_templates creation', () => {
	const plan = planSchema(EMPTY_SNAPSHOT, PDF_STUDIO_SCHEMA);
	const templates = plan.createCollections.find((collection) => collection.collection === 'pdf_templates');

	assert.deepEqual(
		templates.fields.map((field) => field.field),
		['id', 'collection', 'html', 'css', 'header_html', 'footer_html', 'theme'],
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

test('S14: Technical labels and Software code blocks carry the element rules the contract now allows', () => {
	const byName = Object.fromEntries(THEME_SEEDS.map((theme) => [theme.name, theme.css]));

	assert.match(byName.Technical, /th \{[^}]*font-family: var\(--font-geist-mono, "Geist Mono"\)/);
	assert.match(byName.Technical, /th \{[^}]*text-transform: uppercase;/);
	assert.match(byName.Technical, /th \{[^}]*letter-spacing: 0\.08em;/);

	assert.match(byName.Software, /pre, code \{[^}]*font-family: var\(--font-jetbrains-mono, "JetBrains Mono"\), monospace;/);
	assert.match(byName.Software, /pre, code \{[^}]*background: #0f172a;/);
});
