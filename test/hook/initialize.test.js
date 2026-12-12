import test from 'node:test';
import assert from 'node:assert/strict';

import { runInitialization } from '../../src/shared/schema/initialize.ts';
import { PDF_STUDIO_SCHEMA, THEME_SEEDS } from '../../src/shared/schema/definition.ts';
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
					};
				}

				return { collections, relations: state.relations.map((relation) => ({ ...relation })) };
			},

			async createCollection(definition) {
				record('createCollection', { collection: definition.collection });

				const fields = {};

				for (const field of definition.fields) {
					fields[field.field] = {
						type: field.type,
						interface: field.interface ?? null,
						special: [...(field.special ?? [])],
					};
				}

				state.collections[definition.collection] = { singleton: definition.singleton, fields };
				state.items[definition.collection] = [];
			},

			async createField(collection, definition) {
				record('createField', { collection, field: definition.field });

				state.collections[collection].fields[definition.field] = {
					type: definition.type,
					interface: definition.interface ?? null,
					special: [...(definition.special ?? [])],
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

			async ensureThemeDeleteRestricted() {
				if (failOn === 'ensureThemeDeleteRestricted') throw new Error(failure);
			},
		};
	}

	return { state, port };
}

/** State of an instance where every collection and field already matches. */
function installedState() {
	const collections = {};
	const items = {};

	for (const definition of PDF_STUDIO_SCHEMA) {
		const fields = {};

		for (const field of definition.fields) {
			fields[field.field] = {
				type: field.type,
				interface: field.interface ?? null,
				special: [...(field.special ?? [])],
			};
		}

		collections[definition.collection] = { singleton: definition.singleton, fields };
		items[definition.collection] = [];
	}

	items.pdf_themes = THEME_SEEDS.map((theme) => ({ ...theme, css: `${theme.css}\n/* edited */` }));

	const relations = PDF_STUDIO_SCHEMA.flatMap((definition) =>
		(definition.relations ?? []).map((relation) => ({
			collection: relation.collection,
			field: relation.field,
			relatedCollection: relation.relatedCollection,
		})),
	);

	return { collections, relations, items };
}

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
			'seedItems:pdf_themes',
		],
	);
	assert.equal(isReady(), true);
	assert.equal(directus.state.items.pdf_themes.length, 9);
	assert.equal(directus.state.relations.length, 1);
	assert.equal(directus.state.relations[0].relatedCollection, 'pdf_themes');
	assert.deepEqual(directus.state.items.pdf_templates, [], 'no example templates are seeded');
	assert.equal(directus.state.collections.pdf_templates.fields.css.interface, 'input-code');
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

test('S3: a second run after a successful first run writes nothing', async () => {
	resetReadiness();

	const directus = fakeDirectus();

	await runInitialization(directus.port());

	const secondRun = [];

	await runInitialization(directus.port({ writes: secondRun }));

	assert.deepEqual(secondRun, []);
	assert.equal(isReady(), true);
	assert.equal(directus.state.items.pdf_themes.length, 9, 'the presets are not duplicated');
	assert.equal(directus.state.relations.length, 1);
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
