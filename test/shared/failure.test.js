import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { failurePlan, failureReport, isAdminUser, readApiFailure, reportUrl } from '../../src/shared/failure.ts';
import { enUS, esMX } from '../../src/shared/i18n/index.ts';

const failure = (code, extra = {}) => ({ code, status: 500, message: 'Server text.', records: [], at: '2026-05-14T16:32:00.000Z', ...extra });
const plan = (input) => failurePlan({ admin: false, collection: 'invoices', templateId: 7, selected: [], ...input });
const links = (result) => result.links.map((link) => link.to);

test('S24: a failed response is read with its code, status and unreadable ids, also from a Blob', async () => {
	const body = { errors: [{ message: 'No.', extensions: { code: 'PDF_STUDIO_RECORD_UNREADABLE', records: ['b'] } }] };
	const read = await readApiFailure({ response: { status: 403, data: new Blob([JSON.stringify(body)]) } });

	assert.deepEqual({ ...read, at: '' }, { code: 'PDF_STUDIO_RECORD_UNREADABLE', status: 403, message: 'No.', records: ['b'], at: '' });
	assert.ok(!Number.isNaN(Date.parse(read.at)));

	const network = await readApiFailure(new Error('offline'));
	assert.deepEqual({ ...network, at: '' }, { code: null, status: null, message: null, records: [], at: '' });
});

test('S24: staff never get administrator links; administrators get the one that fixes the cause', () => {
	const cases = {
		PDF_STUDIO_INVALID_CONFIGURATION: ['/settings/data-model/invoices'],
		PDF_STUDIO_TEMPLATE_INVALID: ['/content/pdf_templates/7'],
		PDF_STUDIO_THEME_UNAVAILABLE: ['/content/pdf_templates/7'],
		PDF_STUDIO_ENGINE_TIMEOUT: ['/content/pdf_settings'],
		PDF_STUDIO_SETTINGS_INVALID: ['/content/pdf_settings'],
		PDF_STUDIO_RECORD_UNREADABLE: ['/settings/policies'],
		PDF_STUDIO_INTERNAL_ERROR: [],
	};

	for (const [code, expected] of Object.entries(cases)) {
		assert.deepEqual(links(plan({ failure: failure(code), admin: true })), expected, code);
		assert.deepEqual(links(plan({ failure: failure(code) })), [], code);
		assert.notEqual(plan({ failure: failure(code), admin: true }).textKey, plan({ failure: failure(code) }).textKey, code);
	}

	assert.deepEqual(links(plan({ failure: failure('PDF_STUDIO_TEMPLATE_INVALID'), admin: true, templateId: null })), []);
});

test('S24: retry is offered only where trying again can help', () => {
	for (const code of ['PDF_STUDIO_ENGINE_TIMEOUT', 'PDF_STUDIO_ENGINE_FAILED', null]) assert.equal(plan({ failure: failure(code) }).retry, true, String(code));
	for (const code of ['PDF_STUDIO_INVALID_CONFIGURATION', 'PDF_STUDIO_RECORD_UNREADABLE']) assert.equal(plan({ failure: failure(code) }).retry, false, code);
});

test('S24: the others are the selection minus the unreadable ids, and never an empty or unchanged one', () => {
	const unreadable = (records) => failure('PDF_STUDIO_RECORD_UNREADABLE', { records });

	assert.deepEqual(plan({ failure: unreadable(['b']), selected: ['a', 'b', 'c'] }).remaining, ['a', 'c']);
	assert.deepEqual(plan({ failure: unreadable(['a']), selected: ['a'] }).remaining, []);
	assert.deepEqual(plan({ failure: unreadable(['z']), selected: ['a', 'b'] }).remaining, []);
	assert.deepEqual(plan({ failure: unreadable([]), selected: ['a', 'b'] }).remaining, []);
	assert.deepEqual(plan({ failure: failure('PDF_STUDIO_ENGINE_TIMEOUT', { records: ['b'] }), selected: ['a', 'b'] }).remaining, []);
});

test('S24: the copied details keep safe messages and drop those that may quote settings, values or engine internals', () => {
	const report = (code, message) => failureReport({ locale: 'en-US', failure: failure(code, { message }), collection: 'invoices', ids: ['a', 'b'], page: '/admin/content/invoices' });

	assert.equal(
		report('PDF_STUDIO_TEMPLATE_INVALID', 'No body.'),
		'PDF Studio · PDF_STUDIO_TEMPLATE_INVALID (500)\nNo body.\nCollection: invoices\nRecords: a, b\nDate: 2026-05-14T16:32:00.000Z\nPage: /admin/content/invoices',
	);

	assert.doesNotMatch(report('PDF_STUDIO_INVALID_CONFIGURATION', 'pdf_settings.gotenberg_url "http://u:SECRET@h:x" is not a valid URL.'), /SECRET|u:|@h/);

	for (const code of ['PDF_STUDIO_SETTINGS_INVALID', 'PDF_STUDIO_FIELD_UNAVAILABLE', 'PDF_STUDIO_NOT_READY', 'PDF_STUDIO_ASSET_INVALID', 'FORBIDDEN', null]) {
		assert.doesNotMatch(report(code, 'secret-token'), /secret-token/, String(code));
	}

	const engine = report('PDF_STUDIO_ENGINE_FAILED', 'Gotenberg rejected record 1: at Object.<anonymous> (/srv/x.js). (trace id: abc-1)');
	assert.doesNotMatch(engine, /srv|rejected/);
	assert.match(engine, /Trace id: abc-1/);

	const unreadable = failureReport({ locale: 'es-MX', failure: failure('PDF_STUDIO_RECORD_UNREADABLE', { records: ['b'] }), collection: 'invoices', ids: ['a', 'b'], page: '/p' });
	assert.match(unreadable, /\nRegistros: b\n/);
});

test('S24: the report link is only the configured http(s) or mailto URL', () => {
	const stores = (url) => ({ useSettingsStore: () => ({ settings: { report_error_url: url } }) });

	assert.equal(reportUrl(stores('https://help.example.com/new')), 'https://help.example.com/new');
	assert.equal(reportUrl(stores('mailto:it@example.com')), 'mailto:it@example.com');
	for (const value of [null, '', '  ', 'javascript:alert(1)', 'not a url']) assert.equal(reportUrl(stores(value)), null, String(value));
	assert.equal(reportUrl({}), null);
});

test('S24: the administrator role comes from the host user store and fails closed', () => {
	assert.equal(isAdminUser({ useUserStore: () => ({ isAdmin: true }) }), true);
	assert.equal(isAdminUser({ useUserStore: () => ({ isAdmin: false }) }), false);
	assert.equal(isAdminUser({}), false);
});

test('S24: every message the plan can name exists in both locales', () => {
	for (const code of [null, 'PDF_STUDIO_ENGINE_TIMEOUT', 'PDF_STUDIO_ENGINE_FAILED', 'PDF_STUDIO_INVALID_CONFIGURATION', 'PDF_STUDIO_SETTINGS_INVALID', 'PDF_STUDIO_TEMPLATE_INVALID', 'PDF_STUDIO_RECORD_UNREADABLE']) {
		for (const admin of [true, false]) {
			const result = plan({ failure: failure(code), admin });

			for (const label of [result.titleKey, result.textKey, ...result.links.map((link) => link.label)]) {
				assert.ok(enUS[label], label);
				assert.ok(esMX[label], label);
			}
		}
	}
});

test('S20/S24: the error block is built from Directus components and wired into both entries', async () => {
	const read = (path) => readFile(new URL(`../../src/${path}`, import.meta.url), 'utf8');
	const block = await read('shared/failure-state.vue');
	const template = block.slice(0, block.indexOf('<script'));

	assert.doesNotMatch(template, /<button\b|<input\b|<a\b/);
	assert.match(template, /<v-info\b/);
	assert.match(template, /<v-notice\b/);
	assert.match(template, /<v-button[\s\S]*?:href="url"/);
	assert.match(template, /v-if="url"/);

	const interfaceSource = await read('interface/interface.vue');
	assert.match(interfaceSource, /<failure-state[\s\S]*?@retry="retryPreview"/);
	const sidebar = await read('layout/pdf-sidebar.vue');
	assert.match(sidebar, /<failure-state[\s\S]*?@exclude="downloadOthers"/);
	for (const source of [interfaceSource, sidebar]) assert.match(source, /:to="configurationLink"/);
});

test('S30: a busy engine offers retry to everyone, without claiming a cause, and its details stay copyable', () => {
	const busy = failure('PDF_STUDIO_ENGINE_BUSY', { status: 503, message: 'Busy or too slow.' });

	for (const admin of [true, false]) {
		const result = plan({ failure: busy, admin });

		assert.equal(result.retry, true);
		assert.equal(result.titleKey, 'failure.busy.title');
		assert.equal(result.textKey, `failure.busy.${admin ? 'admin' : 'staff'}`);
		assert.deepEqual(result.links, []);
		for (const key of [result.titleKey, result.textKey]) assert.ok(enUS[key] && esMX[key], key);
	}

	assert.match(failureReport({ locale: 'en-US', failure: busy, collection: 'invoices', ids: ['a'], page: '/p' }), /^PDF Studio · PDF_STUDIO_ENGINE_BUSY \(503\)\nBusy or too slow\.\n/);
});

test('S25: a batch-limit refusal offers no retry', () => {
	assert.equal(plan({ failure: failure('PDF_STUDIO_BATCH_TOO_LARGE') }).retry, false);
});
