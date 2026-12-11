import test from 'node:test';
import assert from 'node:assert/strict';

import { getFailure, isReady, markFailed, markReady, resetReadiness } from '../../src/shared/readiness.ts';
import { notReady } from '../../src/shared/errors.ts';

test('S3: the gate starts closed and reports that initialization has not completed', () => {
	resetReadiness();

	assert.equal(isReady(), false);
	assert.match(getFailure(), /has not completed/);
});

test('S3: a completed pass opens the gate', () => {
	resetReadiness();

	markReady();

	assert.equal(isReady(), true);
});

test('S3: a recorded failure keeps the gate closed and reports the exact text', () => {
	resetReadiness();
	markReady();

	markFailed('pdf_settings.timeout_seconds: the existing field is type "text"');

	assert.equal(isReady(), false);
	assert.equal(getFailure(), 'pdf_settings.timeout_seconds: the existing field is type "text"');
});

test('S3: notReady(getFailure()) is the closed gate the operation and the endpoint use', () => {
	resetReadiness();
	markFailed('pdf_templates.html: expected interface "input-code"');

	assert.throws(
		() => {
			if (!isReady()) throw notReady(getFailure());
		},
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			assert.match(error.message, /pdf_templates\.html: expected interface "input-code"/);
			return true;
		},
	);
});
