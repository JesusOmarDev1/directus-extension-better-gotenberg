import assert from 'node:assert/strict';
import test from 'node:test';

import { mountEndpoint } from '../../src/endpoint/index.ts';
import { t } from '../../src/shared/i18n/index.ts';
import { markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { PNG_BYTES, fakeFontTree, fakeHttp, settings } from '../generate/support.js';

/**
 * S6: every localized diagnostic is answered, and logged, in the locale of its own
 * request, also while requests of other locales are in flight.
 */

const TEMPLATE = { id: 7, html: '<p>{{ $title }}</p>', theme: 3, pdf_password_field: null };
const LOGO = '11111111-1111-1111-1111-111111111111';

/** Yields to the event loop, so concurrent requests interleave at every read. */
const later = () => new Promise((resolve) => setImmediate(resolve));

function host({ row = settings(), template = TEMPLATE, assigned = 7, theme = { id: 3, css: '' }, records = { r1: { title: 'Uno' } }, asset } = {}, log) {
	class ItemsService {
		constructor(collection) {
			this.collection = collection;
		}

		async readByQuery() {
			await later();

			return row === null ? [] : [row];
		}

		async readOne() {
			await later();

			return this.collection === 'pdf_templates' ? template : theme;
		}

		async readMany(keys) {
			await later();

			return keys.filter((key) => key in records).map((key) => ({ id: key, ...records[key] }));
		}
	}

	class CollectionsService {
		async readOne() {
			await later();

			return { meta: { pdf_studio_template: assigned } };
		}
	}

	class AssetsService {
		async getAsset() {
			return { stream: (async function* () { yield asset.bytes; })(), file: { type: asset.type } };
		}
	}

	return {
		services: { ItemsService, CollectionsService, ...(asset && { AssetsService }) },
		database: {},
		getSchema: async () => ({ collections: { invoices: { primary: 'id' } } }),
		logger: { error: (message) => log.push(message) },
	};
}

async function call(scenario, locale) {
	const {
		path = '/document/:collection/:id', params = { collection: 'invoices', id: 'r1' }, query = {},
		accountability = { user: 'u1' }, respond, fonts = null,
	} = scenario;
	const routes = new Map();
	const log = [];
	let body;

	mountEndpoint({ get: (route, handler) => routes.set(route, handler) }, host(scenario, log), { http: fakeHttp(respond).http, fonts });

	const response = {
		status() {},
		setHeader() {},
		end(value) {
			body = value;
		},
	};

	await routes.get(path)({ params, query, accountability, headers: { 'directus-locale': locale } }, response);

	return { error: JSON.parse(String(body)).errors[0], log: log.join('\n') };
}

const many = { path: '/document/:collection', params: { collection: 'invoices' } };
const image = (bytes, type = 'image/png') => ({ template: { ...TEMPLATE, logo: LOGO }, asset: { bytes, type } });
const html = (source, extra = {}) => ({ template: { ...TEMPLATE, html: source }, ...extra });

const SCENARIOS = [
	{ key: 'request.invalid.preview_collection', path: '/preview/:collection/:id', params: { id: 'r1' } },
	{ key: 'request.invalid.preview_id', path: '/preview/:collection/:id', params: { collection: 'invoices' } },
	{ key: 'request.invalid.document_collection', params: { id: 'r1' } },
	{ key: 'request.invalid.document_ids', ...many },
	{ key: 'request.invalid.output', query: { output: 'xml' } },
	{ key: 'request.invalid.template', query: { template: 'x' } },
	{ key: 'request.invalid.template', path: '/thumbnail/:id', params: { id: 'x' } },
	{ key: 'request.unidentified', accountability: null },
	{ key: 'settings.row_missing', row: null },
	{ key: 'batch.too.large', values: { selected: 2, maximum: 1 }, ...many, query: { id: ['r1', 'r2'] }, row: settings({ batch_size: 1 }) },
	{ key: 'template.assignment_unavailable', values: { collection: 'invoices' }, assigned: null },
	{ key: 'template.override_refused', values: { collection: 'invoices', requested: '9' }, query: { template: '9' } },
	{ key: 'template.empty', values: { id: 7 }, ...html('') },
	{ key: 'template.language_invalid', values: { id: 7 }, template: { ...TEMPLATE, pdf_language: '??' } },
	{ key: 'template.unrenderable', ...html('<p>{{title}}</p>') },
	{ key: 'theme.unavailable.none', template: { ...TEMPLATE, theme: null } },
	{ key: 'theme.unavailable.unreadable', values: { id: 3 }, theme: null },
	{ key: 'records.unreadable', values: { missing: 1, total: 1, list: 'r1' }, records: {} },
	{ key: 'records.unreadable', values: { missing: 1, total: 1, list: 'r1' }, records: {}, path: '/preview/:collection/:id' },
	{ key: 'field.unavailable', ...html('<p>{{ $nope }}</p>') },
	{ key: 'remote.resource', ...html('<img src="https://example.com/a.png">') },
	{ key: 'asset.missing', ...html('<img src="a.png">') },
	{ key: 'asset.invalid', ...html('<img src="data:image/png,abc">') },
	{ key: 'logo.unreadable', template: { ...TEMPLATE, logo: LOGO } },
	{ key: 'logo.too_large', values: { maxKiB: 512 }, ...image(new Uint8Array(512 * 1024 + 1)) },
	{ key: 'logo.invalid', ...image(new Uint8Array(4)) },
	{ key: 'logo.unsupported_type', ...image(PNG_BYTES, 'image/gif') },
	{ key: 'font.conflict', fonts: { fs: fakeFontTree({ a: ['x.ttf'], b: ['x.ttf'] }) } },
	{ key: 'engine.busy', respond: () => ({ status: 429, ok: false }) },
	{ key: 'engine.failed', respond: () => ({ status: 400, ok: false, message: 'boom' }) },
	{ key: 'engine.timeout', values: { seconds: 30, label: 'record r1' }, respond: () => Object.assign(new Error('late'), { name: 'TimeoutError' }) },
	{ key: 'template.thumbnail_unavailable', path: '/thumbnail/:id', params: { id: '7' }, template: null },
	{ key: 'template.thumbnail_unavailable', path: '/thumbnail/:id', params: { id: '7' }, respond: () => ({ status: 400, ok: false }) },
];

/** Messages quoting a renderer or engine detail: the frame is localized, the detail is not. */
const DETAILED = {
	'template.unrenderable': (locale) => new RegExp(t(locale, 'template.position', { line: 1, column: '\\d+' }).replace(/[()]/g, '\\$&')),
	'field.unavailable': (locale) => (locale === 'es-MX' ? /La plantilla no pudo leer un campo del registro r1/ : /could not read a field of record r1/),
	'remote.resource': (locale) => (locale === 'es-MX' ? /hace referencia a un recurso remoto en / : /references a remote resource in /),
	'asset.missing': (locale) => (locale === 'es-MX' ? /al recurso "a\.png"/ : /references the asset "a\.png"/),
	'asset.invalid': (locale) => (locale === 'es-MX' ? /incrusta una imagen que no se puede usar: / : /embeds an image that cannot be used: /),
	'font.conflict': (locale) => (locale === 'es-MX' ? /Dos archivos de fuente se llaman "x\.ttf"/ : /Two font files are named "x\.ttf"/),
	'engine.failed': (locale) => (locale === 'es-MX' ? /^PDF Studio no pudo completar la conversión: Gotenberg rejected record r1/ : /^Gotenberg rejected record r1/),
};

test('S6: concurrent requests each get their diagnostics and log line in their own locale', async () => {
	resetReadiness();
	markReady();

	await Promise.all(SCENARIOS.flatMap((scenario) => ['es-MX', 'en-US'].map(async (locale) => {
		const { error, log } = await call(scenario, locale);
		const label = `${scenario.key} ${locale}: ${error.message}`;

		if (DETAILED[scenario.key]) assert.match(error.message, DETAILED[scenario.key](locale), label);
		else assert.equal(error.message, t(locale, scenario.key, scenario.values), label);

		assert.ok(log.includes(error.message), `${label}: the log quotes the same message`);
	})));
});

test('S6: the neutral readiness answer is in the locale of its request', async () => {
	resetReadiness();
	markFailed('conflict');

	const answers = await Promise.all(['es-MX', 'en-US'].map((locale) => call({}, locale)));

	assert.deepEqual(answers.map(({ error }) => error.message), ['es-MX', 'en-US'].map((locale) => t(locale, 'not_ready.neutral')));
	resetReadiness();
});
