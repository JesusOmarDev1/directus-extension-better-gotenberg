import test from 'node:test';
import assert from 'node:assert/strict';

import { describeFailure } from '../../src/endpoint/handler.ts';
import { themeInUse } from '../../src/hook/theme-guard.ts';
import { PDF_STUDIO_CODES, PdfStudioError } from '../../src/shared/errors.ts';
import { failurePlan, failureReport } from '../../src/shared/failure.ts';

// Code (without the PDF_STUDIO_ prefix): status, kind, admin link, retry, message copied into the details.
const EXPECTED = {
	NOT_READY: [503, 'other', null, true, false],
	REQUEST_INVALID: [400, 'other', null, true, true],
	UNIDENTIFIED_REQUEST: [401, 'other', null, true, false],
	NO_RECORDS: [400, 'other', null, true, false],
	BATCH_TOO_LARGE: [413, 'other', null, false, true],
	RECORD_UNREADABLE: [403, 'access', '/settings/policies', false, true],
	THEME_UNAVAILABLE: [403, 'template', '/content/pdf_templates/7', false, true],
	TEMPLATE_INVALID: [500, 'template', '/content/pdf_templates/7', false, true],
	FIELD_UNAVAILABLE: [500, 'template', '/content/pdf_templates/7', false, false],
	PASSWORD_EMPTY: [422, 'other', null, true, true],
	REMOTE_RESOURCE: [500, 'template', '/content/pdf_templates/7', false, false],
	ASSET_MISSING: [500, 'template', '/content/pdf_templates/7', false, false],
	ASSET_INVALID: [500, 'template', '/content/pdf_templates/7', false, false],
	FONT_CONFLICT: [500, 'other', null, true, false],
	THEME_IN_USE: [409, 'other', null, true, false],
	INVALID_CONFIGURATION: [500, 'configuration', '/settings/data-model/invoices', false, false],
	SETTINGS_INVALID: [500, 'configuration', '/content/pdf_settings', false, false],
	PAYLOAD_INVALID: [500, 'other', null, true, false],
	ENGINE_FAILED: [502, 'engine', '/content/pdf_settings', true, false],
	ENGINE_TIMEOUT: [504, 'timeout', '/content/pdf_settings', true, true],
	ENGINE_BUSY: [503, 'busy', null, true, true],
	TEMPLATE_SYNTAX: [500, 'template', '/content/pdf_templates/7', false, false],
	TEMPLATE_VALUE: [500, 'template', '/content/pdf_templates/7', false, false],
	MCP_OFF: [403, 'other', null, false, true],
	MCP_REFUSED: [403, 'other', null, false, true],
	INTERNAL_ERROR: [500, 'other', null, true, true],
};

test('S1: every code keeps its status, kind, link, retry and message policy', () => {
	assert.deepEqual(PDF_STUDIO_CODES, Object.keys(EXPECTED).map((name) => `PDF_STUDIO_${name}`));

	for (const [name, [status, kind, link, retry, copied]] of Object.entries(EXPECTED)) {
		const code = `PDF_STUDIO_${name}`;
		const response = describeFailure(new PdfStudioError(code, 'The message.'));
		const failure = { code, status, message: 'The message.', records: [], at: '' };
		const plan = failurePlan({ failure, admin: true, collection: 'invoices', templateId: 7, selected: [] });
		const report = failureReport({ locale: 'en-US', failure, collection: 'invoices', ids: [], page: '/p' });

		assert.deepEqual(response, { status, body: { errors: [{ message: 'The message.', extensions: { code } }] } }, code);
		assert.equal(plan.titleKey, `failure.${kind}.title`, code);
		assert.equal(plan.textKey, `failure.${kind}.admin`, code);
		assert.deepEqual(plan.links.map((entry) => entry.to), link ? [link] : [], code);
		assert.equal(plan.retry, retry, code);
		assert.equal(report.includes('The message.'), copied, code);
	}
});

test('S1: unexpected errors and the theme guard keep their status and message', () => {
	assert.deepEqual(describeFailure(new Error('secret')), {
		status: 500,
		body: { errors: [{ message: 'PDF Studio could not complete the request. Check the Directus log for the details.', extensions: { code: 'PDF_STUDIO_INTERNAL_ERROR' } }] },
	});
	assert.equal(themeInUse().status, 409);
	assert.equal(themeInUse().message, 'This theme is used by one or more PDF templates, so it cannot be deleted. Select another theme for those templates first.');
});
