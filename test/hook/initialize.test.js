import test from 'node:test';
import assert from 'node:assert/strict';

import { runInitialization } from '../../src/shared/schema/initialize.ts';
import { PDF_STUDIO_SCHEMA, THEME_SEEDS, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { getFailure, isReady, resetReadiness } from '../../src/shared/readiness.ts';
import { notReady } from '../../src/shared/errors.ts';

/**
 * A schema backend that behaves like the parts of Directus the executor touches:
 * it answers a snapshot read with its own state and mutates that state on writes.
 * Every write is recorded, so "wrote nothing" is an assertion and not an opinion.
 */
function fakeDirectus(initial = {}) {
	const state = {
		collections: initial.collections ?? {},
		relations: initial.relations ?? [],
		items: initial.items ?? {},
		translations: initial.translations ?? [],
	};

	function port({ writes = [], failOn = null, failure = 'boom' } = {}) {
		const record = (kind, detail) => {
			if (failOn === kind) throw new Error(failure);
			writes.push({ kind, ...detail });
		};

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

				return { collections, relations: state.relations.map((relation) => ({ ...relation })) };
			},

			async createCollection(definition) {
				record('createCollection', { collection: definition.collection });

				const fields = {};

				for (const field of definition.fields) {
					fields[field.field] = fieldState(field);
				}

				state.collections[definition.collection] = {
					singleton: definition.singleton,
					fields,
					note: definition.note,
					translations: definition.translations ?? null,
					sortField: definition.sortField ?? null,
					archiveField: definition.archive?.field ?? null,
				};
				state.items[definition.collection] = [];
			},

			async createField(collection, definition) {
				record('createField', { collection, field: definition.field });

				state.collections[collection].fields[definition.field] = fieldState(definition);
			},

			async updateField(update) {
				record('updateField', { collection: update.collection, field: update.definition.field });

				const current = state.collections[update.collection].fields[update.definition.field];
				state.collections[update.collection].fields[update.definition.field] = { ...current, ...fieldState(update.definition), defaultValue: update.definition.defaultValue ?? current.defaultValue };
			},

			async updateCollection(update) {
				record('updateCollection', { collection: update.collection });

				const current = state.collections[update.collection];
				state.collections[update.collection] = {
					...current,
					...(update.note !== undefined ? { note: update.note } : {}),
					...(update.translations !== undefined ? { translations: update.translations } : {}),
					...(update.sortField !== undefined ? { sortField: update.sortField } : {}),
					...(update.archive !== undefined ? { archiveField: update.archive.archiveField } : {}),
				};
			},

			async createRelation(relation) {
				record('createRelation', { collection: `${relation.collection}.${relation.field}` });

				state.relations.push({
					collection: relation.collection,
					field: relation.field,
					relatedCollection: relation.relatedCollection,
				});
			},

			async seedItems(collection, rows) {
				record('seedItems', { collection, count: rows.length });

				state.items[collection] = [...(state.items[collection] ?? []), ...structuredClone(rows)];
			},

			async ensureTranslations(rows) {
				const seen = new Set(state.translations.map((row) => `${row.language}:${row.key}`));
				const missing = rows.filter((row) => !seen.has(`${row.language}:${row.key}`));

				if (missing.length > 0) {
					record('ensureTranslations', { collection: 'directus_translations' });
					state.translations.push(...structuredClone(missing));
				}
			},

			async migrateOptimizePasses() {
				return 0;
			},

			async migrateCollectionTemplates() {
				return 0;
			},

			async ensureThemeDeleteRestricted() {
				if (failOn === 'ensureThemeDeleteRestricted') throw new Error(failure);
			},
		};
	}

	return { state, port };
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

/** State of an instance where every collection and field already matches. */
function installedState() {
	const collections = {};
	const items = {};

	for (const definition of PDF_STUDIO_SCHEMA) {
		const fields = {};

		for (const field of definition.fields) {
			fields[field.field] = fieldState(field);
		}

		collections[definition.collection] = {
			singleton: definition.singleton,
			fields,
			note: definition.note,
			translations: definition.translations ?? null,
			sortField: definition.sortField ?? null,
			archiveField: definition.archive?.field ?? null,
		};
		items[definition.collection] = definition.seeds ? definition.seeds.map((row) => structuredClone(row)) : [];
	}

	items.pdf_themes = THEME_SEEDS.map((theme) => ({ ...theme, css: `${theme.css}\n/* edited */` }));

	const relations = PDF_STUDIO_SCHEMA.flatMap((definition) =>
		(definition.relations ?? []).map((relation) => ({
			collection: relation.collection,
			field: relation.field,
			relatedCollection: relation.relatedCollection,
		})),
	);

	return { collections, relations, items, translations: structuredClone(TRANSLATION_STRINGS) };
}

const SETTINGS_DEFAULTS = {
	gotenberg_url: 'http://gotenberg:3000',
	filename_prefix: '',
	batch_size: 10,
	timeout_seconds: 30,
	color_mode: 'color',
	optimize: true,
	optimize_passes: ['object_streams', 'dedup', 'compress_streams'],
};

function captureLogger() {
	const entries = [];

	return {
		entries,
		logger: {
			info: (message) => entries.push({ level: 'info', message }),
			error: (message) => entries.push({ level: 'error', message }),
		},
	};
}

test('S3: a clean install creates the schema, seeds the nine presets and opens the gate', async () => {
	resetReadiness();

	const directus = fakeDirectus();
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection ?? write.field}`),
		[
			'createCollection:pdf_templates',
			'createCollection:pdf_themes',
			'createCollection:pdf_settings',
			'createRelation:pdf_templates.theme',
			'createRelation:pdf_templates.logo',
			'createRelation:pdf_templates.user_created',
			'createRelation:pdf_templates.user_updated',
			'createRelation:pdf_themes.user_created',
			'createRelation:pdf_themes.user_updated',
			'createRelation:pdf_settings.user_created',
			'createRelation:pdf_settings.user_updated',
			'seedItems:pdf_themes',
			'seedItems:pdf_settings',
			'ensureTranslations:directus_translations',
		],
	);
	assert.equal(isReady(), true);
	assert.equal(directus.state.items.pdf_themes.length, 9);
	assert.equal(directus.state.translations.length, TRANSLATION_STRINGS.length);
	assert.equal(directus.state.relations.length, 8);
	assert.equal(directus.state.relations[0].relatedCollection, 'pdf_themes');
	assert.equal(directus.state.relations.find((relation) => relation.field === 'logo')?.relatedCollection, 'directus_files');
	assert.deepEqual(directus.state.items.pdf_templates, [], 'no example templates are seeded');
	assert.equal(directus.state.collections.pdf_templates.fields.css.interface, 'input-code');
	assert.equal(directus.state.collections.pdf_templates.fields.logo.interface, 'file-image');
	assert.equal(directus.state.collections.pdf_settings.singleton, true);
});

test('S2: a failed theme-delete constraint transition keeps initialization unready', async () => {
	resetReadiness();

	const directus = fakeDirectus(installedState());
	const { entries, logger } = captureLogger();

	await runInitialization(directus.port({ failOn: 'ensureThemeDeleteRestricted', failure: 'unsupported constraint state' }), { logger });

	assert.equal(isReady(), false);
	assert.match(getFailure(), /unsupported constraint state/);
	assert.equal(entries.filter((entry) => entry.level === 'error').length, 1);
});

test('S19: existing translation strings are preserved while missing language rows are seeded', async () => {
	resetReadiness();

	const initial = installedState();
	initial.translations = [{ key: 'pdf_studio.field.templates.html.note', language: 'es-MX', value: 'Custom operator wording' }];

	const directus = fakeDirectus(initial);

	await runInitialization(directus.port());

	assert.equal(
		directus.state.translations.find((row) => row.key === 'pdf_studio.field.templates.html.note' && row.language === 'es-MX')?.value,
		'Custom operator wording',
	);
	assert.ok(directus.state.translations.some((row) => row.key === 'pdf_studio.field.templates.html.note' && row.language === 'en-US'));
	assert.equal(directus.state.translations.length, TRANSLATION_STRINGS.length);
	assert.equal(isReady(), true);
});

test('S3: a second run after a successful first run writes nothing', async () => {
	resetReadiness();

	const directus = fakeDirectus();

	await runInitialization(directus.port());

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, []);
	assert.equal(isReady(), true);
	assert.equal(directus.state.items.pdf_themes.length, 9, 'the presets are not duplicated');
	assert.equal(directus.state.relations.length, 8);
});

test('S3: an edited preset theme survives a restart untouched', async () => {
	resetReadiness();

	const directus = fakeDirectus(installedState());
	const before = structuredClone(directus.state.items.pdf_themes);

	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(writes, []);
	assert.equal(isReady(), true);
	assert.deepEqual(directus.state.items.pdf_themes, before);
	assert.match(directus.state.items.pdf_themes[0].css, /\/\* edited \*\//);
});

test('S3: a conflicting field blocks every write and records the exact location', async () => {
	resetReadiness();

	const state = installedState();

	state.collections.pdf_templates.fields.html = { type: 'integer', interface: 'input', special: [] };

	const directus = fakeDirectus(state);
	const writes = [];
	const { entries, logger } = captureLogger();

	await runInitialization(directus.port({ writes }), { logger });

	assert.deepEqual(writes, [], 'nothing is written while a conflict stands');
	assert.equal(isReady(), false);
	assert.match(getFailure(), /pdf_templates\.html/);
	assert.match(getFailure(), /type "integer"/);
	assert.equal(entries.filter((entry) => entry.level === 'error').length, 1);
	assert.match(entries[0].message, /pdf_templates\.html/);
});

test('S3: a conflicting collection name blocks the writes of the other collections too', async () => {
	resetReadiness();

	const directus = fakeDirectus({
		collections: {
			pdf_settings: {
				singleton: false,
				fields: {
					id: { type: 'integer', interface: 'input', special: [] },
					gotenberg_url: { type: 'string', interface: 'input', special: [] },
					filename_prefix: { type: 'string', interface: 'input', special: [] },
					batch_size: { type: 'integer', interface: 'input', special: [] },
					timeout_seconds: { type: 'integer', interface: 'input', special: [] },
				},
			},
		},
	});

	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(writes, []);
	assert.equal(isReady(), false);
	assert.match(getFailure(), /pdf_settings/);
	assert.match(getFailure(), /singleton/);
});

test('S3: a missing field is added and the collection is not recreated', async () => {
	resetReadiness();

	const state = installedState();

	delete state.collections.pdf_themes.fields.description;

	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}.${write.field}`),
		['createField:pdf_themes.description'],
	);
	assert.equal(isReady(), true);
	assert.equal(directus.state.collections.pdf_themes.fields.description.interface, 'input-multiline');
});

test('S3: an initialization error is recorded instead of thrown, and the gate stays closed', async () => {
	resetReadiness();

	const directus = fakeDirectus();
	const { entries, logger } = captureLogger();

	await assert.doesNotReject(() =>
		runInitialization(directus.port({ failOn: 'createCollection', failure: 'permission denied for schema public' }), {
			logger,
		}),
	);

	assert.equal(isReady(), false);
	assert.equal(getFailure(), 'permission denied for schema public');
	assert.equal(entries.filter((entry) => entry.level === 'error').length, 1);
});

test('S3: the failure text is what the operation and the endpoint report', async () => {
	resetReadiness();

	const directus = fakeDirectus();

	await runInitialization(directus.port({ failOn: 'seedItems', failure: 'insert failed' }));

	assert.equal(isReady(), false);
	assert.throws(
		() => {
			if (!isReady()) throw notReady(getFailure());
		},
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /insert failed/);
			return true;
		},
	);
});

test('S10: a clean install creates both optional template blocks', async () => {
	resetReadiness();

	const directus = fakeDirectus();

	await runInitialization(directus.port());

	const fields = directus.state.collections.pdf_templates.fields;

	assert.equal(fields.header_html.type, 'text');
	assert.equal(fields.header_html.interface, 'input-code');
	assert.equal(fields.footer_html.type, 'text');
	assert.equal(fields.footer_html.interface, 'input-code');
	assert.equal(isReady(), true);
});

test('S21: a clean install creates the required template name field', async () => {
	resetReadiness();

	const directus = fakeDirectus();

	await runInitialization(directus.port());

	const name = directus.state.collections.pdf_templates.fields.name;

	assert.equal(name.type, 'string');
	assert.equal(name.interface, 'input');
	assert.equal(name.nullable, false);
	assert.equal(name.required, true);
	assert.equal(name.searchable, true);
	assert.equal(name.note, '$t:pdf_studio.field.templates.name.required_note');
	assert.equal(name.options?.placeholder, '$t:pdf_studio.field.templates.name.placeholder');
	assert.equal(isReady(), true);
});

test('S1: an existing pdf_templates gains the optional logo field and file relation without touching rows, and the upgrade is idempotent', async () => {
	resetReadiness();

	const state = installedState();

	delete state.collections.pdf_templates.fields.logo;
	state.relations = state.relations.filter((relation) => !(relation.collection === 'pdf_templates' && relation.field === 'logo'));
	state.items.pdf_templates = [
		{ id: 1, name: 'Facturas', html: '<p>Hi</p>', css: '', header_html: null, footer_html: null, theme: null },
		{ id: 2, name: 'Presupuestos', html: '<p>Bye</p>', css: '', header_html: null, footer_html: null, theme: null },
	];

	const before = structuredClone(state.items.pdf_templates);
	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}${write.field ? `.${write.field}` : ''}`),
		['createField:pdf_templates.logo', 'createRelation:pdf_templates.logo'],
	);

	const logo = directus.state.collections.pdf_templates.fields.logo;

	assert.equal(logo.type, 'uuid');
	assert.equal(logo.interface, 'file-image');
	assert.deepEqual(logo.special, ['file']);
	assert.equal(logo.nullable, true);
	assert.equal(logo.required, false);
	assert.equal(logo.note, '$t:pdf_studio.field.templates.logo.note');
	assert.equal(logo.translations.find((entry) => entry.language === 'es-MX')?.translation, 'Logo');
	assert.equal(logo.translations.find((entry) => entry.language === 'en-US')?.translation, 'Logo');
	assert.equal(
		directus.state.relations.find((relation) => relation.collection === 'pdf_templates' && relation.field === 'logo')?.relatedCollection,
		'directus_files',
	);
	assert.deepEqual(directus.state.items.pdf_templates, before, 'existing template rows are untouched');
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, [], 'the upgrade is idempotent');
	assert.deepEqual(directus.state.items.pdf_templates, before);
});

test('S21: an existing pdf_templates gains name additively without touching rows, and the upgrade is idempotent', async () => {
	resetReadiness();

	const state = installedState();

	delete state.collections.pdf_templates.fields.name;
	state.items.pdf_templates = [
		{ id: 1, collection: 'invoices', html: '<p>Hi</p>', css: '', theme: null },
		{ id: 2, collection: 'quotes', html: '<p>Bye</p>', css: '', theme: null },
	];

	const before = structuredClone(state.items.pdf_templates);
	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}.${write.field}`),
		['createField:pdf_templates.name'],
	);
	assert.equal(directus.state.collections.pdf_templates.fields.name.interface, 'input');
	assert.equal(directus.state.collections.pdf_templates.fields.name.nullable, false);
	assert.equal(directus.state.collections.pdf_templates.fields.name.required, true);
	assert.deepEqual(directus.state.items.pdf_templates, before, 'existing template rows are untouched');
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, [], 'the upgrade is idempotent');
	assert.deepEqual(directus.state.items.pdf_templates, before);
});

test('S1: a clean install seeds the default pdf_settings row and a restart does not duplicate it', async () => {
	resetReadiness();

	const directus = fakeDirectus();
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(directus.state.items.pdf_settings, [SETTINGS_DEFAULTS]);
	assert.ok(
		writes.some((write) => write.kind === 'seedItems' && write.collection === 'pdf_settings' && write.count === 1),
		'pdf_settings is seeded once with one row',
	);
	assert.equal(directus.state.items.pdf_themes.length, 9, 'the nine presets are still seeded');

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, []);
	assert.deepEqual(directus.state.items.pdf_settings, [SETTINGS_DEFAULTS], 'the default row is not duplicated');
	assert.equal(directus.state.items.pdf_themes.length, 9, 'the presets are not duplicated');
});

test('S1: an existing empty pdf_settings collection is seeded with the defaults', async () => {
	resetReadiness();

	const state = installedState();

	state.items.pdf_settings = [];

	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}`),
		['seedItems:pdf_settings'],
	);
	assert.deepEqual(directus.state.items.pdf_settings, [SETTINGS_DEFAULTS]);
	assert.equal(isReady(), true);
});

test('S1: an existing saved pdf_settings row is preserved on every boot and never replaced', async () => {
	resetReadiness();

	const state = installedState();
	const saved = {
		id: 1,
		gotenberg_url: 'http://gotenberg.internal:3000',
		filename_prefix: 'acme-',
		batch_size: 25,
		timeout_seconds: 120,
		color_mode: 'gray',
		optimize: false,
		optimize_passes: {
			object_streams: false,
			dedup: true,
			recompress_images: true,
			compress_streams: false,
			subset_fonts: true,
		},
	};

	state.items.pdf_settings = [structuredClone(saved)];

	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(writes, []);
	assert.deepEqual(directus.state.items.pdf_settings, [saved], 'the saved row is untouched');
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, []);
	assert.deepEqual(directus.state.items.pdf_settings, [saved], 'no default is inserted on later boots');
});

test('S1: seed reporting names each seeded collection with its own row count', async () => {
	resetReadiness();

	const directus = fakeDirectus();
	const { entries, logger } = captureLogger();

	await runInitialization(directus.port(), { logger });

	const ready = entries.find((entry) => entry.message.includes('schema ready'));

	assert.ok(ready);
	assert.match(ready.message, /seeded 9 row\(s\) in pdf_themes, 1 row\(s\) in pdf_settings/);
	assert.doesNotMatch(ready.message, /preset theme/);

	const second = captureLogger();

	await runInitialization(directus.port(), { logger: second.logger });

	const secondReady = second.entries.find((entry) => entry.message.includes('schema ready'));

	assert.ok(secondReady);
	assert.match(secondReady.message, /seeded 0 row\(s\)/);
});

test('S33: an existing pdf_settings gains the quality fields additively and the upgrade is idempotent', async () => {
	resetReadiness();

	const state = installedState();

	for (const name of ['color_mode', 'optimize', 'optimize_passes']) {
		delete state.collections.pdf_settings.fields[name];
	}

	state.items.pdf_settings = [{ id: 1, gotenberg_url: 'http://gotenberg:3000' }];

	const before = structuredClone(state.items.pdf_settings);
	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}.${write.field}`),
		['createField:pdf_settings.color_mode', 'createField:pdf_settings.optimize', 'createField:pdf_settings.optimize_passes'],
	);

	const fields = directus.state.collections.pdf_settings.fields;

	assert.equal(fields.color_mode.interface, 'select-radio');
	assert.equal(fields.color_mode.nullable, true);
	assert.equal(fields.optimize.type, 'boolean');
	assert.equal(fields.optimize_passes.interface, 'select-multiple-checkbox');
	assert.deepEqual(directus.state.items.pdf_settings, before, 'the existing settings row is untouched');
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, [], 'the upgrade is idempotent');
	assert.deepEqual(directus.state.items.pdf_settings, before);
});

test('S1: a startup patch update preserves an operator-edited seeded note and stays idempotent', async () => {
	resetReadiness();

	const state = installedState();
	const html = state.collections.pdf_templates.fields.html;

	html.translations = [{ language: 'fr-FR', translation: 'HTML' }];
	html.note = 'Operator note';
	html.width = 'half';
	html.options = { ...html.options, customKey: 'keep' };
	html.hidden = true;
	html.indexed = true;

	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}.${write.field}`),
		['updateField:pdf_templates.html'],
	);

	const updated = directus.state.collections.pdf_templates.fields.html;

	assert.equal(updated.note, 'Operator note', 'the operator-edited seeded note is not reset');
	assert.equal(updated.width, 'half');
	assert.equal(updated.hidden, true);
	assert.equal(updated.indexed, true);
	assert.equal(updated.options.customKey, 'keep');
	assert.equal(updated.searchable, false, 'the bundle-owned flag is applied');
	assert.ok(updated.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'HTML'));
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, [], 'the metadata update is idempotent');
});

test('S1: startup preserves an existing collection note while reconciling managed collection metadata', async () => {
	for (const note of ['Operator note', '', null]) {
		resetReadiness();

		const state = installedState();
		const templates = state.collections.pdf_templates;

		templates.note = note;
		templates.translations = [{ language: 'fr-FR', translation: 'Modèles PDF', singular: 'Modèle PDF', plural: 'Modèles PDF' }];
		templates.sortField = null;

		const directus = fakeDirectus(state);
		const writes = [];

		await runInitialization(directus.port({ writes }));

		assert.deepEqual(
			writes.map((write) => `${write.kind}:${write.collection}`),
			['updateCollection:pdf_templates'],
			`note ${JSON.stringify(note)}: only the managed collection update is written`,
		);

		const updated = directus.state.collections.pdf_templates;

		assert.equal(updated.note, note, `note ${JSON.stringify(note)} is preserved`);
		assert.equal(updated.sortField, 'sort');
		assert.ok(updated.translations.some((entry) => entry.language === 'fr-FR' && entry.translation === 'Modèles PDF'));
		assert.ok(updated.translations.some((entry) => entry.language === 'es-MX' && entry.translation === 'Plantillas PDF'));
		assert.ok(updated.translations.some((entry) => entry.language === 'en-US' && entry.translation === 'PDF Templates'));
		assert.equal(isReady(), true);

		const secondRun = [];

		await runInitialization(directus.port({ writes: secondRun }));

		assert.deepEqual(secondRun, [], `note ${JSON.stringify(note)}: the upgrade is idempotent`);
		assert.equal(directus.state.collections.pdf_templates.note, note);
	}
});

test('S10: an existing pdf_templates gains both blocks without being recreated', async () => {
	resetReadiness();

	const state = installedState();

	delete state.collections.pdf_templates.fields.header_html;
	delete state.collections.pdf_templates.fields.footer_html;

	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(
		writes.map((write) => `${write.kind}:${write.collection}.${write.field}`),
		['createField:pdf_templates.header_html', 'createField:pdf_templates.footer_html'],
	);
	assert.equal(directus.state.collections.pdf_templates.fields.header_html.interface, 'input-code');
	assert.equal(directus.state.collections.pdf_templates.fields.footer_html.interface, 'input-code');
	assert.equal(isReady(), true);

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, [], 'the upgrade is idempotent');
});

test('S9: a pass that loses the race to another process re-reads and becomes ready without seeding twice', async () => {
	resetReadiness();

	const directus = fakeDirectus();
	const writes = [];
	const port = directus.port({ writes });
	let raced = false;
	const racing = {
		...port,
		async createCollection(definition) {
			if (raced) return port.createCollection(definition);
			raced = true;
			// The other process finishes the whole installation before this create lands.
			await runInitialization(directus.port());
			resetReadiness();
			throw new Error(`relation "${definition.collection}" already exists`);
		},
	};

	await runInitialization(racing, { retryDelaysMs: [0] });

	assert.equal(isReady(), true);
	assert.equal(writes.filter((write) => write.kind === 'seedItems').length, 0);
	assert.equal(directus.state.items.pdf_themes.length, THEME_SEEDS.length);
	assert.equal(directus.state.items.pdf_settings.length, 1);
});

test('S9: the retry is bounded and the last error closes the gate', async () => {
	resetReadiness();

	let reads = 0;
	const port = { ...fakeDirectus().port(), async readSnapshot() { reads += 1; throw new Error('down'); } };

	await runInitialization(port, { retryDelaysMs: [0, 0] });

	assert.equal(reads, 3);
	assert.equal(isReady(), false);
	assert.equal(getFailure(), 'down');
});

test('S12: a failing translation or migration step is logged and does not close the generator', async () => {
	for (const step of ['ensureTranslations', 'migrateOptimizePasses', 'migrateCollectionTemplates']) {
		resetReadiness();

		const { logger, entries } = captureLogger();
		const port = { ...fakeDirectus(installedState()).port(), async [step]() { throw new Error(`${step} broke`); } };

		await runInitialization(port, { logger });

		assert.equal(isReady(), true, step);
		assert.ok(entries.some((entry) => entry.level === 'error' && entry.message.includes(`${step} broke`)), step);
	}
});

test('S14: an operator-changed interface opens the gate, warns and is left as stored', async () => {
	resetReadiness();

	const state = installedState();
	state.collections.pdf_themes.fields.css.interface = 'input-multiline';
	const directus = fakeDirectus(state);
	const { logger, entries } = captureLogger();

	await runInitialization(directus.port(), { logger });

	assert.equal(isReady(), true);
	assert.equal(directus.state.collections.pdf_themes.fields.css.interface, 'input-multiline');
	assert.ok(entries.some((entry) => /warning: pdf_themes\.css.*input-multiline/.test(entry.message)));
});

test('S9: two concurrent initializations on one database both finish ready and seed once', async () => {
	resetReadiness();

	const directus = fakeDirectus();
	const collisions = [];
	// Like the database: the second create of the same collection fails.
	const instance = () => {
		const port = directus.port();

		return {
			...port,
			async createCollection(definition) {
				if (directus.state.collections[definition.collection]) {
					collisions.push(definition.collection);
					throw new Error(`relation "${definition.collection}" already exists`);
				}
				return port.createCollection(definition);
			},
		};
	};

	await Promise.all([
		runInitialization(instance(), { retryDelaysMs: [0, 0] }),
		runInitialization(instance(), { retryDelaysMs: [0, 0] }),
	]);

	assert.ok(collisions.length > 0, 'the two passes really overlapped');
	assert.equal(isReady(), true);
	assert.equal(directus.state.items.pdf_themes.length, THEME_SEEDS.length);
	assert.equal(directus.state.items.pdf_settings.length, 1);
});

test('S3: an existing pdf_settings gains the MCP switch, off, with no data change', async () => {
	resetReadiness();

	const state = installedState();

	delete state.collections.pdf_settings.fields.mcp_enabled;
	state.items.pdf_settings = [{ id: 1, gotenberg_url: 'http://gotenberg:3000' }];

	const before = structuredClone(state.items.pdf_settings);
	const directus = fakeDirectus(state);
	const writes = [];

	await runInitialization(directus.port({ writes }));

	assert.deepEqual(writes.map((write) => `${write.kind}:${write.collection}.${write.field}`), ['createField:pdf_settings.mcp_enabled']);
	assert.equal(directus.state.collections.pdf_settings.fields.mcp_enabled.type, 'boolean');
	assert.deepEqual(directus.state.items.pdf_settings, before);
});
