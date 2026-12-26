import test from 'node:test';
import assert from 'node:assert/strict';

import { PDF_STUDIO_SCHEMA, RETIRED_TRANSLATIONS, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { planSchema } from '../../src/shared/schema/plan.ts';
import { createDirectusPort } from '../../src/shared/schema/directus.ts';
import { parsePdfSettings } from '../../src/shared/validation.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { loadAdvancedSettings, saveAdvancedSettings, advancedSettingsForm } from '../../src/layout/actions.ts';
import { emptyFonts, fakeDataPort, fakeHttp, partText, settings } from '../generate/support.js';

const PASSES = ['object_streams', 'dedup', 'recompress_images', 'compress_streams', 'subset_fonts'];
const STAGE_PASSES = ['objectStreams', 'dedup', 'recompressImages', 'compressStreams', 'subsetFonts'];
const settingsSchema = PDF_STUDIO_SCHEMA.filter((entry) => entry.collection === 'pdf_settings');
const field = (name) => settingsSchema[0].fields.find((entry) => entry.field === name);
const translationsOf = (rows, wanted) => rows.filter(({ key }) => key === wanted);

/** An installed pdf_settings as the previous release left it, with operator overrides. */
function legacySnapshot(overrides = {}) {
	const fields = {};

	for (const entry of settingsSchema[0].fields) {
		fields[entry.field] = {
			type: entry.type,
			interface: entry.interface ?? null,
			special: [...(entry.special ?? [])],
			options: entry.options ?? null,
			note: entry.note ?? null,
			translations: entry.translations ?? null,
			searchable: entry.searchable ?? true,
			hidden: entry.hidden ?? false,
			readonly: entry.readonly ?? false,
			required: entry.required ?? false,
			nullable: entry.nullable ?? true,
			unique: false,
			indexed: entry.indexed ?? false,
		};
	}

	Object.assign(fields.optimize_passes, { interface: 'input-code', special: ['cast-json'], options: { language: 'json' } });
	for (const [name, override] of Object.entries(overrides)) Object.assign(fields[name], override);

	return {
		collections: { pdf_settings: { singleton: true, hasItems: true, fields, translations: settingsSchema[0].translations, sortField: 'sort' } },
		relations: settingsSchema[0].relations,
	};
}

const updates = (snapshot) => Object.fromEntries(
	planSchema(snapshot, settingsSchema).updateFields.map((update) => [update.definition.field, update]),
);

test('S28: the passes are five native checkboxes, hidden only when optimize is off', () => {
	const passes = field('optimize_passes');

	assert.equal(passes.type, 'json');
	assert.equal(passes.interface, 'select-multiple-checkbox');
	assert.deepEqual(passes.options.choices.map((choice) => choice.value), PASSES);
	assert.deepEqual(passes.conditions, [
		{ name: 'pdf_studio_optimize_off', rule: { optimize: { _eq: false } }, hidden: true, clear_hidden_value_on_save: false },
	]);
	assert.deepEqual(field('color_mode').options.choices.map((choice) => choice.value), ['color', 'gray', 'cmyk', 'rgb']);
});

test('S28: URL and timeout carry field validation with translated messages', () => {
	assert.deepEqual(field('gotenberg_url').validation, { _and: [{ gotenberg_url: { _regex: '^https?://([^\\s/?#@:\\[\\]]+|\\[[0-9A-Fa-f:.]+\\])(:[0-9]{0,5})?([/?#].*)?\\s*$' } }] });
	assert.deepEqual(field('timeout_seconds').validation, {
		_and: [{ _or: [{ timeout_seconds: { _null: true } }, { timeout_seconds: { _between: [1, 300] } }] }],
	});

	for (const name of ['gotenberg_url', 'timeout_seconds']) {
		const wanted = field(name).validationMessage.replace('$t:', '');

		assert.equal(translationsOf(TRANSLATION_STRINGS, wanted).length, 2, wanted);
	}

	const regex = new RegExp(field('gotenberg_url').validation._and[0].gotenberg_url._regex);

	assert.ok(regex.test('http://gotenberg:3000'));
	assert.ok(!regex.test('gotenberg:3000'));
});

test('S28: rewritten notes replace only the text an earlier release seeded', () => {
	for (const suffix of ['optimize_passes.note', 'color_mode.note', 'timeout_seconds.note']) {
		const wanted = `pdf_studio.field.settings.${suffix}`;
		const retired = translationsOf(RETIRED_TRANSLATIONS, wanted);

		assert.equal(retired.length, 2, wanted);
		for (const old of retired) {
			const current = translationsOf(TRANSLATION_STRINGS, wanted).find((seed) => seed.language === old.language);

			assert.notEqual(current.value, old.value);
		}
	}
});

test('S28: an installed JSON editor is adopted as checkboxes, once', () => {
	const snapshot = legacySnapshot();
	const plan = planSchema(snapshot, settingsSchema);

	assert.deepEqual(plan.conflicts, []);

	const update = updates(snapshot).optimize_passes;

	assert.equal(update.definition.interface, 'select-multiple-checkbox');
	assert.equal(update.schema, false, 'the column is not altered');
	assert.equal(update.definition.options.language, 'json', 'stored option keys survive');

	for (const { definition } of plan.updateFields) {
		Object.assign(snapshot.collections.pdf_settings.fields[definition.field], definition);
	}

	assert.deepEqual(planSchema(snapshot, settingsSchema).updateFields, []);
});

test('S28: an operator validation and message are never overwritten', () => {
	const validation = { _and: [{ timeout_seconds: { _lte: 900 } }] };
	const snapshot = legacySnapshot({ timeout_seconds: { validation, validationMessage: 'Mine', options: null } });
	const { definition } = updates(snapshot).timeout_seconds;

	assert.deepEqual(definition.validation, validation);
	assert.equal(definition.validationMessage, 'Mine');
});

test('S14: an interface the operator chose is kept with a warning, not a conflict', () => {
	const plan = planSchema(legacySnapshot({ optimize_passes: { interface: 'input-multiline' } }), settingsSchema);

	assert.deepEqual(plan.conflicts, []);
	assert.match(plan.warnings.join(), /pdf_settings\.optimize_passes/);
});

function migrationContext(stored) {
	const rows = [{ id: 1, optimize_passes: stored }];
	const writes = [];
	const port = createDirectusPort({
		database: {},
		async getSchema() {
			return { collections: { pdf_settings: { primary: 'id', singleton: true } }, relations: [] };
		},
		services: {
			ItemsService: class {
				async readByQuery() {
					return structuredClone(rows);
				}

				async updateOne(id, data) {
					writes.push(data);
					Object.assign(rows[0], data);
				}
			},
		},
		logger: { info() {}, error() {} },
	});

	return { port, rows, writes };
}

test('S28: stored pass objects become the list of active passes without losing a value, once', async () => {
	for (const [stored, expected] of [
		[
			{ object_streams: true, dedup: true, recompress_images: false, compress_streams: true, subset_fonts: false },
			['object_streams', 'dedup', 'compress_streams'],
		],
		[{ dedup: false, subset_fonts: null }, ['object_streams', 'recompress_images', 'compress_streams', 'subset_fonts']],
		[{}, PASSES],
		[null, PASSES],
		[Object.fromEntries(PASSES.map((name) => [name, false])), []],
		['{"dedup":false}', PASSES.filter((name) => name !== 'dedup')],
	]) {
		const { port, rows, writes } = migrationContext(stored);

		assert.equal(await port.migrateOptimizePasses(), 1, JSON.stringify(stored));
		assert.deepEqual(rows[0].optimize_passes, expected, JSON.stringify(stored));
		assert.equal(await port.migrateOptimizePasses(), 0, 'idempotent');
		assert.equal(writes.length, 1);
	}
});

test('S28: a list or a malformed value is left exactly as stored', async () => {
	for (const stored of [[], ['dedup'], 'all', 7, { dedup: 'si' }, { dedup: false, custom: true }]) {
		const { port, writes } = migrationContext(stored);

		assert.equal(await port.migrateOptimizePasses(), 0, JSON.stringify(stored));
		assert.deepEqual(writes, []);
	}
});

async function stagesFor(override) {
	const data = fakeDataPort({
		settings: settings(override),
		templatesForCollection: [{ id: 7, collection: 'invoices', html: '<p>x</p>', css: '', theme: 3 }],
		themesById: { 3: { id: 3, name: 'Test', css: '' } },
		records: [{ id: 'r1' }],
	});
	const { http, calls } = fakeHttp();

	await generate({ collection: 'invoices', ids: ['r1'] }, { data, http, fonts: emptyFonts() });

	const part = calls[0].parts.find(({ name }) => name === 'stages');

	return part === undefined ? [] : JSON.parse(partText(part));
}

test('S28: generation honors the list, the old object and survives a malformed value', async () => {
	for (const [stored, active] of [
		[['dedup', 'subset_fonts'], ['dedup', 'subsetFonts']],
		[[], []],
		[{ dedup: false }, STAGE_PASSES.filter((name) => name !== 'dedup')],
		[{ dedup: 'si', subset_fonts: false }, STAGE_PASSES.filter((name) => name !== 'subsetFonts')],
		['all', STAGE_PASSES],
	]) {
		const [stage] = await stagesFor({ optimize: true, optimize_passes: stored });

		assert.deepEqual(STAGE_PASSES.filter((name) => stage[name] === true), active, JSON.stringify(stored));
	}
});

test('S28: cmyk and rgb are accepted and sent to convert-colors', async () => {
	for (const mode of ['cmyk', 'rgb']) {
		assert.equal(parsePdfSettings(settings({ color_mode: mode })).color_mode, mode);
		assert.deepEqual(await stagesFor({ color_mode: mode }), [{ op: 'convert-colors', target: mode }, { op: 'set-metadata', title: 'acme-r1' }]);
	}
});

test('S28: an existing long timeout still generates; the bound applies when saving', () => {
	assert.equal(parsePdfSettings(settings({ timeout_seconds: 900 })).timeout_seconds, 900);
});

test('S28: the sidebar reads the list and writes it back, with the new color modes', async () => {
	const writes = [];
	const api = {
		async get() {
			return { data: { data: { color_mode: 'cmyk', optimize: true, optimize_passes: ['dedup'] } } };
		},
		async patch(url, body) {
			writes.push(body);
		},
	};
	const form = advancedSettingsForm(await loadAdvancedSettings(api));

	assert.equal(form.colorMode, 'cmyk');
	assert.deepEqual(form.passes, { objectStreams: false, dedup: true, recompressImages: false, compressStreams: false, subsetFonts: false });

	await saveAdvancedSettings(api, { ...form, colorMode: 'rgb', passes: { ...form.passes, subsetFonts: true } }, form);

	assert.deepEqual(writes, [{ color_mode: 'rgb', optimize_passes: ['dedup', 'subset_fonts'] }]);
});

test('S3: the MCP switch is a visible boolean, off by default, labelled in both locales', () => {
	const entry = field('mcp_enabled');

	assert.equal(entry.type, 'boolean');
	assert.equal(entry.interface, 'boolean');
	assert.equal(entry.defaultValue, false);
	assert.notEqual(entry.hidden, true);
	assert.deepEqual(entry.translations, [{ language: 'es-MX', translation: 'Servidor MCP' }, { language: 'en-US', translation: 'MCP server' }]);
	assert.deepEqual(translationsOf(TRANSLATION_STRINGS, 'pdf_studio.field.settings.mcp_enabled.note').map((row) => row.language), ['es-MX', 'en-US']);
});
