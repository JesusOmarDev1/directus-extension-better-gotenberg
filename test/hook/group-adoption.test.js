import test from 'node:test';
import assert from 'node:assert/strict';

import { initializeSchema } from '../../src/shared/schema/initialize.ts';
import { PDF_STUDIO_SCHEMA, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { isReady, resetReadiness } from '../../src/shared/readiness.ts';

const LAYOUT = {
	pdf_templates: {
		group_general: ['notice_general', 'name', 'theme', 'logo'],
		group_content: ['notice_content', 'html', 'css', 'header_html', 'footer_html'],
		group_document: ['notice_document', 'pdf_watermark', 'pdf_password_field', 'pdf_password', 'pdf_timezone'],
		pdf_accessibility: ['notice_accessibility', 'pdf_tagged', 'pdf_bookmarks', 'pdf_bookmarks_notice', 'pdf_language'],
	},
	pdf_themes: {
		group_general: ['notice_general', 'name', 'description'],
		group_styles: ['notice_styles', 'css'],
	},
	pdf_settings: {
		group_connection: ['notice_connection', 'gotenberg_url', 'timeout_seconds'],
		group_downloads: ['notice_downloads', 'filename_prefix', 'batch_size'],
		group_output: ['notice_output', 'color_mode', 'optimize', 'optimize_passes'],
		group_ai: ['notice_ai', 'mcp_enabled', 'mcp_guide'],
	},
};

/** The field order the previous release created; only Accessibility was grouped. */
const PREVIOUS = {
	pdf_templates: [
		'id', 'name', 'html', 'css', 'header_html', 'footer_html', 'pdf_watermark', 'pdf_password_field', 'theme', 'logo', 'pdf_timezone',
		'pdf_accessibility', 'pdf_tagged', 'pdf_bookmarks', 'pdf_bookmarks_notice', 'pdf_language',
		'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	],
	pdf_themes: ['id', 'name', 'description', 'css', 'date_created', 'date_updated', 'user_created', 'user_updated', 'sort'],
	pdf_settings: [
		'id', 'gotenberg_url', 'filename_prefix', 'batch_size', 'timeout_seconds', 'color_mode', 'optimize', 'optimize_passes', 'mcp_enabled',
		'date_created', 'date_updated', 'user_created', 'user_updated', 'sort',
	],
};

const declared = (collection, name) => PDF_STUDIO_SCHEMA.find((entry) => entry.collection === collection).fields.find((field) => field.field === name);

/** A host behind the real port: stored field metadata, and every field write recorded. */
function host() {
	const fields = {};

	for (const [collection, names] of Object.entries(PREVIOUS)) {
		fields[collection] = names.map((name, index) => {
			const field = declared(collection, name);

			return {
				field: name,
				type: field.type,
				meta: {
					interface: field.interface ?? null,
					special: field.special ? [...field.special] : null,
					options: field.options ?? null,
					note: field.note ?? null,
					translations: field.translations ?? null,
					conditions: field.conditions ?? null,
					validation: field.validation ?? null,
					validation_message: field.validationMessage ?? null,
					hidden: field.hidden ?? false,
					readonly: field.readonly ?? false,
					required: field.required ?? false,
					searchable: field.searchable ?? true,
					width: field.group ? field.width ?? 'full' : 'full',
					group: field.group === 'pdf_accessibility' ? 'pdf_accessibility' : null,
					sort: index,
				},
				schema: { is_nullable: field.nullable ?? true, is_unique: field.unique ?? false, is_indexed: field.indexed ?? false },
			};
		});
	}

	const writes = [];
	const stored = (collection, name) => fields[collection].find((entry) => entry.field === name);
	const rows = { pdf_settings: [{ id: 1, gotenberg_url: 'http://gotenberg.internal:3000', optimize_passes: ['dedup'] }], pdf_themes: [{ id: 1 }], pdf_templates: [], directus_translations: structuredClone(TRANSLATION_STRINGS) };
	const relations = PDF_STUDIO_SCHEMA.flatMap((definition) => (definition.relations ?? []).map((relation) => ({
		collection: relation.collection,
		field: relation.field,
		related_collection: relation.relatedCollection,
		schema: { constraint_name: `${relation.collection}_${relation.field}`, on_delete: 'RESTRICT' },
	})));
	const context = {
		database: {},
		logger: { info() {}, error(message) { throw new Error(message); } },
		async getSchema() {
			return {
				collections: Object.fromEntries(PDF_STUDIO_SCHEMA.map((entry) => [entry.collection, { primary: 'id', singleton: entry.singleton }])),
				relations,
			};
		},
		services: {
			CollectionsService: class {
				async readByQuery() {
					return PDF_STUDIO_SCHEMA.map((entry) => ({ collection: entry.collection, meta: { translations: entry.translations, sort_field: entry.sortField } }));
				}
				async updateOne() {}
				async createOne() { throw new Error('no collection is created'); }
			},
			FieldsService: class {
				async readAll(collection) { return structuredClone(fields[collection] ?? []); }
				async createField(collection, field) {
					writes.push(`create:${collection}.${field.field}`);
					fields[collection].push(structuredClone(field));
				}
				async updateField(collection, patch) {
					writes.push(`update:${collection}.${patch.field}`);
					const current = stored(collection, patch.field);
					Object.assign(current.meta, structuredClone(patch.meta));
					Object.assign(current.schema, patch.schema);
				}
			},
			RelationsService: class { async createOne() { throw new Error('no relation is created'); } },
			ItemsService: class {
				constructor(collection) { this.collection = collection; }
				async readByQuery() { return structuredClone(rows[this.collection] ?? []); }
				async createMany() { throw new Error('no row is created'); }
				async updateOne() { throw new Error('no row is changed'); }
			},
		},
	};
	const start = async () => {
		resetReadiness();
		writes.length = 0;
		await initializeSchema(context);
		assert.equal(isReady(), true);

		return [...writes];
	};
	/** Member names of a group, in the order Studio shows them. */
	const members = (collection, group) => fields[collection]
		.filter((entry) => (entry.meta.group ?? null) === group && !entry.meta.hidden)
		.sort((a, b) => a.meta.sort - b.meta.sort)
		.map((entry) => entry.field);

	return { fields, stored, start, members, rows };
}

function assertLayout(members) {
	for (const [collection, groups] of Object.entries(LAYOUT)) {
		assert.deepEqual(members(collection, null), Object.keys(groups), `${collection} groups`);
		for (const [group, names] of Object.entries(groups)) assert.deepEqual(members(collection, group), names, `${collection}.${group}`);
	}
}

test('S2: a host from the previous release adopts the grouped layout once', async () => {
	const instance = host();
	const { stored, start } = instance;

	await start();

	assertLayout(instance.members);
	assert.equal(stored('pdf_templates', 'theme').meta.width, 'half');
	assert.equal(stored('pdf_templates', 'logo').meta.width, 'half');
	assert.deepEqual(await start(), [], 'a second startup changes nothing');
});

test('S2: adoption keeps notes, custom widths, administrator groups and stored values', async () => {
	const instance = host();
	const { stored, start, rows } = instance;
	const before = structuredClone(rows);

	stored('pdf_templates', 'theme').meta.note = 'Operator note';
	stored('pdf_templates', 'theme').meta.width = 'fill';
	stored('pdf_templates', 'logo').meta.width = null;
	stored('pdf_templates', 'html').meta.group = 'operator_group';
	stored('pdf_templates', 'html').meta.sort = 99;

	await start();

	assert.equal(stored('pdf_templates', 'theme').meta.note, 'Operator note');
	assert.equal(stored('pdf_templates', 'theme').meta.width, 'fill');
	assert.equal(stored('pdf_templates', 'theme').meta.group, 'group_general');
	assert.equal(stored('pdf_templates', 'logo').meta.width, 'half');
	assert.equal(stored('pdf_templates', 'html').meta.group, 'operator_group');
	assert.equal(stored('pdf_templates', 'html').meta.sort, 99);
	assert.deepEqual(rows, before);
});

test('S2: an existing group is never rearranged, even when a child was moved out', async () => {
	const instance = host();
	const { stored, start } = instance;

	await start();
	Object.assign(stored('pdf_settings', 'timeout_seconds').meta, { group: null, sort: 40, width: 'full' });

	assert.deepEqual(await start(), []);
	assert.equal(stored('pdf_settings', 'timeout_seconds').meta.group, null);
});

test('S2: a deleted group alias is recreated and takes back its ungrouped children', async () => {
	const instance = host();
	const { fields, stored, start } = instance;

	await start();
	// Directus clears `group` on the children of a deleted group field.
	fields.pdf_settings = fields.pdf_settings.filter((entry) => entry.field !== 'group_downloads');
	for (const name of ['notice_downloads', 'filename_prefix', 'batch_size']) stored('pdf_settings', name).meta.group = null;

	await start();

	assertLayout(instance.members);
});
