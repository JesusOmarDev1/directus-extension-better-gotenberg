import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from 'valibot';

import { describeFailure } from '../../src/endpoint/handler.ts';
import { convertHtml } from '../../src/generate/gotenberg.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { runFlowOperation } from '../../src/operation/handler.ts';
import { PdfStudioError } from '../../src/shared/errors.ts';
import { markReady, resetReadiness } from '../../src/shared/readiness.ts';
import {
	gotenbergConvertRequestSchema,
	parseOperationOptions,
	parsePdfSettings,
} from '../../src/shared/validation.ts';
import { fakeDataPort, fakeHttp, settings } from '../generate/support.js';

/**
 * S12: Valibot guards the three boundaries where untyped values enter the bundle —
 * the `pdf_settings` row, the operation options, and the payload handed to Gotenberg.
 * Each failure is a bundle diagnostic that names the offending field; a raw library
 * error never reaches a response or a Flow log.
 */

const TEMPLATE = { id: 7, collection: 'invoices', html: '<h1>{{ $title }}</h1>', css: null, theme: null };

test('S12: a valid pdf_settings row passes validation unchanged', () => {
	assert.deepEqual(parsePdfSettings(settings()), {
		gotenberg_url: 'http://gotenberg:3000',
		filename_prefix: 'acme-',
		batch_size: null,
		timeout_seconds: null,
	});

	assert.deepEqual(
		parsePdfSettings(settings({ gotenberg_url: 'https://g.example/', batch_size: 10, timeout_seconds: 45 })),
		{
			gotenberg_url: 'https://g.example/',
			filename_prefix: 'acme-',
			batch_size: 10,
			timeout_seconds: 45,
		},
	);
});

test('S12: an invalid settings value is rejected with the field path named, never a raw library error', () => {
	const cases = [
		[{ gotenberg_url: 'gotenberg:3000' }, 'gotenberg_url'],
		[{ gotenberg_url: 'ftp://g.example' }, 'gotenberg_url'],
		[{ batch_size: -1 }, 'batch_size'],
		[{ batch_size: 2.5 }, 'batch_size'],
		[{ timeout_seconds: 0 }, 'timeout_seconds'],
		[{ filename_prefix: 'x'.repeat(65) }, 'filename_prefix'],
	];

	for (const [overrides, field] of cases) {
		assert.throws(
			() => parsePdfSettings(settings(overrides)),
			(error) => {
				assert.equal(error.code, 'PDF_STUDIO_SETTINGS_INVALID', field);
				assert.match(error.message, new RegExp(`pdf_settings\\.${field}`));
				assert.doesNotMatch(error.message, /Invalid type|Invalid length|Expected|valibot/i, 'no raw library text');
				return true;
			},
		);
	}

	assert.equal(describeFailure(new PdfStudioError('PDF_STUDIO_SETTINGS_INVALID', 'a neutral message')).status, 500);
});

test('S12: a generation with an invalid settings row reads nothing, calls nothing and answers 500', async () => {
	const data = fakeDataPort({
		settings: settings({ gotenberg_url: 'not-a-url' }),
		templatesForCollection: [TEMPLATE],
		records: [{ id: 'r1', title: 'Uno' }],
	});
	const transport = fakeHttp();

	await assert.rejects(() => generate({ collection: 'invoices', ids: ['r1'] }, { data, http: transport.http }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_SETTINGS_INVALID');
		assert.match(error.message, /pdf_settings\.gotenberg_url/);
		assert.equal(describeFailure(error).status, 500);
		return true;
	});

	assert.deepEqual(data.calls.templatesForCollection, [], 'no template is read for an unusable configuration');
	assert.deepEqual(data.calls.records, []);
	assert.deepEqual(transport.calls, [], 'the engine is never called with a malformed URL');
});

test('S12: valid operation options are normalized and preserve the documented shapes', () => {
	assert.deepEqual(parseOperationOptions({}), {
		collection: null,
		ids: undefined,
		template: null,
		output: null,
		filename_suffix: null,
		locale: null,
		persist: null,
	});

	const parsed = parseOperationOptions({
		collection: 'invoices',
		ids: ['r1', 'r2'],
		template: '7',
		output: 'merged',
		filename_suffix: 'contrato',
		locale: 'es-MX',
	});

	assert.equal(parsed.output, 'merged');
	assert.equal(parsed.locale, 'es-MX');
	assert.equal(parsed.persist, null);
	assert.deepEqual(parsed.ids, ['r1', 'r2']);

	assert.deepEqual(parseOperationOptions({ ids: '{"collection":"invoices","ids":["r1"]}' }).ids, '{"collection":"invoices","ids":["r1"]}');
	assert.deepEqual(parseOperationOptions({ ids: { collection: 'invoices', keys: ['r1'] } }).ids, { collection: 'invoices', keys: ['r1'] });
	assert.equal(parseOperationOptions({ output: 'zip' }).output, 'zip');
});

test('S12: an invalid operation option is a 400-style diagnostic naming the option', async () => {
	resetReadiness();
	markReady();

	const data = fakeDataPort({ templatesForCollection: [TEMPLATE], records: [{ id: 'r1' }] });

	for (const [options, option] of [
		[{ collection: 'invoices', ids: 5 }, 'ids'],
		[{ collection: 'invoices', ids: ['r1'], output: 'pdf' }, 'output'],
		[{ collection: 'invoices', ids: ['r1'], filename_suffix: 'x'.repeat(81) }, 'filename_suffix'],
	]) {
		await assert.rejects(
			() => runFlowOperation(options, {}, { data, http: fakeHttp().http, files: {} }),
			(error) => {
				assert.equal(error.code, 'PDF_STUDIO_OPTIONS_INVALID', option);
				assert.match(error.message, new RegExp(option));
				assert.doesNotMatch(error.message, /Invalid type|Invalid value|Expected|valibot/i);
				assert.equal(describeFailure(error).status, 400);
				return true;
			},
		);
	}

	assert.equal(data.calls.settings, 0, 'an invalid option is refused before any read');
});

test('S12: the Gotenberg conversion payload is parsed: index.html and safe part names only', () => {
	const accepted = v.safeParse(gotenbergConvertRequestSchema, {
		parts: [{ name: 'index.html' }, { name: 'global.css' }, { name: 'theme.css' }],
	});

	assert.equal(accepted.success, true);

	assert.equal(
		v.safeParse(gotenbergConvertRequestSchema, { parts: [{ name: 'global.css' }] }).success,
		false,
		'index.html is required',
	);
	// A part name is a bare file name: the converter writes every part under its basename,
	// so a separator could only address something that will not exist (L16).
	for (const name of ['bad name', 'fonts/inter/inter-variable.ttf', '../escape.css', '/absolute.css', '.', '..', '']) {
		assert.equal(
			v.safeParse(gotenbergConvertRequestSchema, { parts: [{ name: 'index.html' }, { name }] }).success,
			false,
			`${name} is not an addressable part name`,
		);
	}

	assert.equal(
		v.safeParse(gotenbergConvertRequestSchema, {
			parts: [{ name: 'index.html' }, { name: 'fonts.css' }, { name: 'inter-variable.ttf' }],
		}).success,
		true,
		'a delivered font is its bare file name (S13, L16)',
	);
	assert.equal(
		v.safeParse(gotenbergConvertRequestSchema, { parts: [] }).success,
		false,
		'a payload carries at least one part',
	);
});

test('S12: the stages field must parse to an array of operations with a string op', () => {
	assert.equal(v.safeParse(gotenbergConvertRequestSchema, { parts: [{ name: 'index.html' }], stages: '[{"op":"merge"}]' }).success, true);
	assert.equal(v.safeParse(gotenbergConvertRequestSchema, { parts: [{ name: 'index.html' }], stages: '[{"op":5}]' }).success, false);
	assert.equal(v.safeParse(gotenbergConvertRequestSchema, { parts: [{ name: 'index.html' }], stages: '{"op":"merge"}' }).success, false);
	assert.equal(v.safeParse(gotenbergConvertRequestSchema, { parts: [{ name: 'index.html' }], stages: 'not json' }).success, false);
});

test('S12: a conversion whose part name is unusable is refused before any fetch', async () => {
	const transport = fakeHttp();

	await assert.rejects(
		() =>
			convertHtml({
				http: transport.http,
				baseUrl: 'http://gotenberg:3000',
				timeoutMs: 30000,
				html: '<!DOCTYPE html><html><body><p>x</p></body></html>',
				assets: [{ name: '../escape.css', contentType: 'text/css', text: 'p{}' }],
			}),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_PAYLOAD_INVALID');
			assert.match(error.message, /escape\.css/);
			assert.equal(describeFailure(error).status, 500);
			return true;
		},
	);

	assert.deepEqual(transport.calls, [], 'the request is validated before it is sent');
});
