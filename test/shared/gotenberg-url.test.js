import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';

import { generate } from '../../src/generate/pipeline.ts';
import { PDF_STUDIO_SCHEMA, RETIRED_TRANSLATIONS, TRANSLATION_STRINGS } from '../../src/shared/schema/definition.ts';
import { planSchema } from '../../src/shared/schema/plan.ts';
import { parsePdfSettings } from '../../src/shared/validation.ts';
import { fakeDataPort, settings } from '../generate/support.js';

const OLD_RULE = { _and: [{ gotenberg_url: { _regex: '^https?://[^\\s/]+' } }] };
const settingsSchema = PDF_STUDIO_SCHEMA.filter((entry) => entry.collection === 'pdf_settings');
const urlField = settingsSchema[0].fields.find((entry) => entry.field === 'gotenberg_url');
const rule = () => new RegExp(urlField.validation._and[0].gotenberg_url._regex);

const ACCEPTED = [
	'http://gotenberg:3000',
	'https://pdf.example.com/gotenberg',
	'http://gotenberg_1:3000',
	'http://[::1]:3000',
	'http://evil.com/@x',
	// Accepted before this rule and unrelated to credentials.
	'http://bücher.example:3000',
	'http://gotenberg:3000/',
	'http://gotenberg:3000 ',
	'http://gotenberg:3000?a=1',
];
const REJECTED = [
	'http://user:pass@gotenberg:3000',
	'http://user@gotenberg',
	'http://gotenberg:3000@evil.com',
	'ftp://gotenberg',
	'http://',
	'http://a b',
];

test('the gotenberg_url field rule accepts service URLs and rejects credentials', () => {
	for (const url of ACCEPTED) assert.ok(rule().test(url), url);
	for (const url of REJECTED) assert.ok(!rule().test(url), url);
});

test('the runtime check accepts the same service URLs and refuses the same ones', () => {
	for (const url of ACCEPTED) assert.equal(parsePdfSettings(settings({ gotenberg_url: url })).gotenberg_url, url, url);
	for (const url of REJECTED) {
		assert.throws(() => parsePdfSettings(settings({ gotenberg_url: url })), { code: 'PDF_STUDIO_SETTINGS_INVALID' }, url);
	}
});

const SECRET_URL = 'http://admin:s3cr3t@gotenberg:3000';

/** Fails the way `fetch` does: with a message that quotes the whole URL. */
function quotingHttp() {
	const calls = [];

	return { calls, async http({ url }) { calls.push(url); throw new Error(`failed: ${url}`); } };
}

test('generation refuses a URL with credentials before the engine, quoting no password', async () => {
	const transport = quotingHttp();
	const data = fakeDataPort({ settings: settings({ gotenberg_url: SECRET_URL }) });

	await assert.rejects(generate({ collection: 'invoices', ids: ['r1'] }, { data, http: transport.http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_SETTINGS_INVALID');
		assert.match(error.message, /pdf_settings\.gotenberg_url.*without a user name or password/);
		assert.doesNotMatch(inspect(error), /s3cr3t/);
		return true;
	});
	assert.deepEqual(transport.calls, []);
});

/** An installed pdf_settings whose URL field carries the given validation metadata. */
function installed(url) {
	const fields = {};

	for (const entry of settingsSchema[0].fields) {
		fields[entry.field] = {
			type: entry.type,
			interface: entry.interface ?? null,
			special: [...(entry.special ?? [])],
			options: entry.options ?? null,
			note: entry.note ?? null,
			translations: entry.translations ?? null,
			conditions: entry.conditions ?? null,
			validation: entry.validation ?? null,
			validationMessage: entry.validationMessage ?? null,
			searchable: entry.searchable ?? true,
			hidden: entry.hidden ?? false,
			readonly: entry.readonly ?? false,
			required: entry.required ?? false,
			nullable: entry.nullable ?? true,
			unique: entry.unique ?? false,
			indexed: entry.indexed ?? false,
			width: entry.width ?? null,
			sort: entry.sort ?? null,
		};
	}

	Object.assign(fields.gotenberg_url, url);

	return {
		collections: { pdf_settings: { singleton: true, hasItems: true, fields, translations: settingsSchema[0].translations, sortField: 'sort' } },
		relations: settingsSchema[0].relations ?? [],
	};
}

const urlUpdate = (snapshot) => planSchema(snapshot, settingsSchema).updateFields.find((update) => update.definition.field === 'gotenberg_url');

test('the old bundled URL rule is upgraded once, keeping the stored message', () => {
	const message = urlField.validationMessage;
	const { definition } = urlUpdate(installed({ validation: OLD_RULE, validationMessage: message }));

	assert.deepEqual(definition.validation, urlField.validation);
	assert.notDeepEqual(definition.validation, OLD_RULE);
	assert.equal(definition.validationMessage, message);
	assert.equal(urlUpdate(installed({ validation: definition.validation, validationMessage: definition.validationMessage })), undefined);
});

test('an administrator URL rule and message are kept', () => {
	const custom = { _and: [{ gotenberg_url: { _regex: '^https://pdf\\.internal' } }] };

	assert.equal(urlUpdate(installed({ validation: custom, validationMessage: 'Only internal' })), undefined);
});

test('the URL validation message says credentials are not allowed and replaces only the seeded text', () => {
	const wanted = 'pdf_studio.field.settings.gotenberg_url.validation';
	const texts = (rows) => Object.fromEntries(rows.filter((row) => Object.values(row).includes(wanted)).map(({ language, value }) => [language, value]));
	const current = texts(TRANSLATION_STRINGS);

	assert.match(current['en-US'], /user name or password/);
	assert.match(current['es-MX'], /usuario ni contraseña/);
	assert.deepEqual(texts(RETIRED_TRANSLATIONS), {
		'es-MX': 'Escribe la URL completa, empezando con http:// o https://. Ejemplo: http://gotenberg:3000',
		'en-US': 'Enter the full URL, starting with http:// or https://. Example: http://gotenberg:3000',
	});
});
