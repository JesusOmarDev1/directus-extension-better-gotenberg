import test from 'node:test';
import assert from 'node:assert/strict';

import operationApp from '../../src/operation/app.ts';
import operationApi from '../../src/operation/api.ts';
import { resetReadiness } from '../../src/shared/readiness.ts';

test('S1: the operation entry keeps its id and exposes a handler', () => {
	assert.equal(operationApi.id, 'pdf-studio-generate');
	assert.equal(typeof operationApi.handler, 'function');
});

test('S4: the option surface keeps template and output and adds the run-time values', () => {
	assert.deepEqual(
		operationApp.options.map((option) => option.field),
		['collection', 'ids', 'template', 'output', 'filename_suffix', 'locale', 'persist'],
	);

	const template = operationApp.options.find((option) => option.field === 'template');
	const output = operationApp.options.find((option) => option.field === 'output');

	assert.equal(template?.meta?.interface, 'input', 'the template stays an optional free-text id');
	assert.deepEqual(
		output?.meta?.options?.choices.map((choice) => choice.value),
		['zip', 'merged'],
		'both previous output choices survive',
	);

	const overview = operationApp.overview({ collection: null, template: null, output: 'zip', filename_suffix: null });

	assert.deepEqual(
		overview.map((row) => row.text),
		[
			'From the trigger payload',
			'From the record collection',
			'Separate PDFs in a ZIP',
			'From the title, description or record id',
		],
	);
});

test('S11: the operation offers a message language per run, defaulting to en-US', () => {
	const locale = operationApp.options.find((option) => option.field === 'locale');

	assert.equal(locale?.type, 'string');
	assert.deepEqual(
		locale?.meta?.options?.choices.map((choice) => choice.value),
		['en-US', 'es-MX'],
		'exactly the bundled locales are selectable',
	);
	assert.match(locale?.meta?.note, /Defaults to en-US/);
});

test('S4: the notes document the payload a 12.2 manual trigger actually sends', () => {
	const collection = operationApp.options.find((option) => option.field === 'collection');
	const ids = operationApp.options.find((option) => option.field === 'ids');

	assert.match(collection?.meta?.note, /\{\{ \$trigger\.body\.collection \}\}/);
	assert.match(ids?.meta?.note, /\{\{ \$trigger\.body\.keys \}\}/);
	assert.equal(ids?.meta?.options?.template, '{{ $trigger.body.keys }}');
	assert.doesNotMatch(ids?.meta?.note, /\{\{ \$trigger \}\}/, 'the bare trigger token is not the working example');
});

test('S3: the entry fails closed before the host services are touched', async () => {
	resetReadiness();

	// No services are supplied: any host access here would throw a TypeError instead.
	await assert.rejects(
		() => operationApi.handler({ collection: 'invoices', ids: ['r1'] }, {}),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_NOT_READY');
			return true;
		},
	);
});
