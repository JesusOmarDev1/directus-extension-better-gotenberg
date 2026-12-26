import test from 'node:test';
import assert from 'node:assert/strict';

import { describeFailure } from '../../src/endpoint/handler.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { loadTemplate } from '../../src/generate/template.ts';
import { MAX_LOGO_BYTES } from '../../src/shared/limits.ts';
import {
	JPEG_BYTES,
	PNG_BASE64,
	PNG_BYTES,
	emptyFonts,
	fakeDataPort,
	fakeHttp,
	logoAsset,
	partText,
	inLocale,
} from './support.js';

const LOGO_ID = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';
const THEME = { id: 3, name: 'Test', css: '' };
const ASSIGNED = { collectionTemplate: { state: 'assigned', templateId: 7 } };
const PNG_DATA_URI = `data:image/png;base64,${PNG_BASE64}`;
const JPEG_DATA_URI = `data:image/jpeg;base64,${Buffer.from(JPEG_BYTES).toString('base64')}`;

const TEMPLATE = {
	id: 7,
	html: '<h1>{{ $title }}</h1>',
	header_html: null,
	footer_html: null,
	css: 'h1{}',
	theme: 3,
	logo: null,
};

function templateData(template, { logos = {}, records = [{ id: 'r1', title: 'Uno' }], error } = {}) {
	return fakeDataPort({
		...ASSIGNED,
		templatesById: { 7: template },
		themesById: { 3: THEME },
		logos,
		records,
		...(error === undefined ? {} : { settings: error }),
	});
}

function pipeline(template, { logos = {}, records = [{ id: 'r1', title: 'Uno' }] } = {}) {
	const data = templateData(template, { logos, records });
	const transport = fakeHttp();

	return {
		data,
		http: transport.http,
		calls: transport.calls,
		run: (overrides = {}) =>
			generate(
				{ collection: 'invoices', ids: records.map((record) => record.id), ...overrides },
				{ data, http: transport.http, fonts: emptyFonts() },
			),
	};
}

function filePart(parts, name) {
	return parts.find((part) => part.filename === name);
}

function htmlOf(call) {
	return partText(filePart(call.parts, 'index.html'));
}

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

test('S2: loadTemplate reads the configured logo once and keeps a template without a logo unchanged', async () => {
	const withLogo = await loadTemplate(
		templateData({ ...TEMPLATE, logo: LOGO_ID }, { logos: { [LOGO_ID]: logoAsset() } }),
		{ collection: 'invoices' },
	);

	assert.deepEqual(withLogo.logo, {
		contentType: 'image/png',
		dataUri: PNG_DATA_URI,
		byteLength: PNG_BYTES.length,
	});
	assert.equal(withLogo.logo.dataUri, PNG_DATA_URI, 'the data URI carries the exact base64 bytes');

	const withoutLogoData = templateData({ ...TEMPLATE, logo: null });
	const withoutLogo = await loadTemplate(withoutLogoData, { collection: 'invoices' });

	assert.equal(withoutLogo.logo, null);
	assert.deepEqual(withoutLogoData.calls.logos, [], 'no logo is read when the template has none');

	const legacyData = templateData({ ...TEMPLATE });
	const legacy = await loadTemplate(legacyData, { collection: 'invoices' });

	assert.equal(legacy.logo, null, 'a row without the logo field behaves like no logo');
	assert.deepEqual(legacyData.calls.logos, []);
});

test('S2: a JPEG logo is accepted with its declared type and exact bytes', async () => {
	const data = templateData(
		{ ...TEMPLATE, logo: LOGO_ID },
		{ logos: { [LOGO_ID]: { state: 'ok', bytes: JPEG_BYTES, type: 'image/jpeg' } } },
	);
	const template = await loadTemplate(data, { collection: 'invoices' });

	assert.equal(template.logo.contentType, 'image/jpeg');
	assert.equal(template.logo.dataUri, JPEG_DATA_URI);
});

test('S2: the declared MIME is normalized and still must match the image signature', async () => {
	const upper = templateData(
		{ ...TEMPLATE, logo: LOGO_ID },
		{ logos: { [LOGO_ID]: { state: 'ok', bytes: PNG_BYTES, type: ' IMAGE/PNG ' } } },
	);

	assert.equal((await loadTemplate(upper, { collection: 'invoices' })).logo.contentType, 'image/png');
});

test('S2: the configured logo is validated once even when the template has no {{logo}} marker', async () => {
	const valid = templateData({ ...TEMPLATE, logo: LOGO_ID }, { logos: { [LOGO_ID]: logoAsset() } });
	const template = await loadTemplate(valid, { collection: 'invoices' });

	assert.equal(template.logo.dataUri, PNG_DATA_URI);
	assert.deepEqual(valid.calls.logos, [LOGO_ID], 'the asset is read once without a marker');

	const invalid = templateData({ ...TEMPLATE, logo: LOGO_ID });
	const error = await rejection(() => loadTemplate(invalid, { collection: 'invoices' }));

	assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.deepEqual(invalid.calls.logos, [LOGO_ID]);
});

test('S2: an unreadable logo is a localized configuration diagnostic in both locales', async () => {
	const englishData = templateData({ ...TEMPLATE, logo: LOGO_ID });
	const english = await rejection(() => loadTemplate(englishData, { collection: 'invoices' }));

	assert.equal(english.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.equal(describeFailure(english).status, 500);
	assert.match(english.message, /pdf_templates\.logo was not found or is not readable/);
	assert.doesNotMatch(english.message, new RegExp(LOGO_ID), 'the assigned file id is not echoed');

	const spanishData = templateData({ ...TEMPLATE, logo: LOGO_ID });
	const spanish = inLocale(await rejection(() => loadTemplate(spanishData, { collection: 'invoices' })), 'es-MX');

	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.match(spanish.message, /El logo asignado en pdf_templates\.logo no se encontró o no es legible/);
	assert.doesNotMatch(spanish.message, /was not found or is not readable/);

	const unknown = inLocale(await rejection(() =>
		loadTemplate(templateData({ ...TEMPLATE, logo: LOGO_ID }), { collection: 'invoices' }),
	), 'fr-FR');

	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
});

test('S2: the 512 KiB logo bound is enforced at the boundary and in the validation', async () => {
	const atLimit = new Uint8Array(MAX_LOGO_BYTES);
	atLimit.set(PNG_BYTES.subarray(0, 8), 0);

	const accepted = await loadTemplate(
		templateData(
			{ ...TEMPLATE, logo: LOGO_ID },
			{ logos: { [LOGO_ID]: { state: 'ok', bytes: atLimit, type: 'image/png' } } },
		),
		{ collection: 'invoices' },
	);

	assert.equal(accepted.logo.byteLength, MAX_LOGO_BYTES, 'exactly 512 KiB is accepted');

	const overBoundary = new Uint8Array(MAX_LOGO_BYTES + 1);
	overBoundary.set(PNG_BYTES.subarray(0, 8), 0);

	const tooLargeBytes = await rejection(() =>
		loadTemplate(
			templateData(
				{ ...TEMPLATE, logo: LOGO_ID },
				{ logos: { [LOGO_ID]: { state: 'ok', bytes: overBoundary, type: 'image/png' } } },
			),
			{ collection: 'invoices' },
		),
	);

	assert.equal(tooLargeBytes.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.match(tooLargeBytes.message, /pdf_templates\.logo is larger than 512 KiB/);

	const tooLargePort = await rejection(() =>
		loadTemplate(
			templateData({ ...TEMPLATE, logo: LOGO_ID }, { logos: { [LOGO_ID]: { state: 'too-large' } } }),
			{ collection: 'invoices' },
		),
	);

	assert.equal(tooLargePort.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.match(tooLargePort.message, /larger than 512 KiB/);

	const spanish = inLocale(await rejection(() =>
		loadTemplate(
			templateData({ ...TEMPLATE, logo: LOGO_ID }, { logos: { [LOGO_ID]: { state: 'too-large' } } }),
			{ collection: 'invoices' },
		),
	), 'es-MX');

	assert.equal(spanish.code, tooLargePort.code);
	assert.match(spanish.message, /supera los 512 KiB/);
});

test('S2: unsupported types and signature mismatches are refused with localized diagnostics', async () => {
	const cases = [
		{
			label: 'svg type',
			asset: { state: 'ok', bytes: new TextEncoder().encode('<svg></svg>'), type: 'image/svg+xml' },
			english: /pdf_templates\.logo must point to a PNG or JPEG image/,
			spanish: /pdf_templates\.logo debe apuntar a una imagen PNG o JPEG/,
		},
		{
			label: 'missing declared type',
			asset: { state: 'ok', bytes: PNG_BYTES, type: null },
			english: /must point to a PNG or JPEG image/,
			spanish: /debe apuntar a una imagen PNG o JPEG/,
		},
		{
			label: 'PNG bytes declared as JPEG',
			asset: { state: 'ok', bytes: PNG_BYTES, type: 'image/jpeg' },
			english: /pdf_templates\.logo is not a usable PNG or JPEG image/,
			spanish: /pdf_templates\.logo no es una imagen PNG o JPEG válida/,
		},
		{
			label: 'JPEG bytes declared as PNG',
			asset: { state: 'ok', bytes: JPEG_BYTES, type: 'image/png' },
			english: /not a usable PNG or JPEG image/,
			spanish: /no es una imagen PNG o JPEG válida/,
		},
		{
			label: 'HTML bytes declared as PNG',
			asset: { state: 'ok', bytes: new TextEncoder().encode('<script>alert(1)</script>'), type: 'image/png' },
			english: /not a usable PNG or JPEG image/,
			spanish: /no es una imagen PNG o JPEG válida/,
		},
		{
			label: 'empty logo bytes',
			asset: { state: 'ok', bytes: new Uint8Array(0), type: 'image/png' },
			english: /not a usable PNG or JPEG image/,
			spanish: /no es una imagen PNG o JPEG válida/,
		},
	];

	for (const { label, asset, english, spanish } of cases) {
		const englishError = await rejection(() =>
			loadTemplate(
				templateData({ ...TEMPLATE, logo: LOGO_ID }, { logos: { [LOGO_ID]: asset } }),
				{ collection: 'invoices' },
			),
		);
		const spanishError = inLocale(await rejection(() =>
			loadTemplate(
				templateData({ ...TEMPLATE, logo: LOGO_ID }, { logos: { [LOGO_ID]: asset } }),
				{ collection: 'invoices' },
			),
		), 'es-MX');

		assert.equal(englishError.code, 'PDF_STUDIO_INVALID_CONFIGURATION', label);
		assert.match(englishError.message, english, label);
		assert.equal(spanishError.code, englishError.code, label);
		assert.match(spanishError.message, spanish, label);
		assert.doesNotMatch(englishError.message, /<svg|<script|image\/svg/, `${label}: no content or type is echoed`);
	}
});

test('S2: generation renders the logo marker in body, header and footer from one read', async () => {
	const template = {
		...TEMPLATE,
		logo: LOGO_ID,
		html: '<p class="brand">{{logo}}</p><h1>{{ $title }}</h1>',
		header_html: '<header>{{logo}}</header>',
		footer_html: '<footer>{{logo}}</footer>',
	};
	const { data, calls, run } = pipeline(template, { logos: { [LOGO_ID]: logoAsset() } });

	const result = await run();

	assert.equal(result.count, 1);
	assert.deepEqual(data.calls.logos, [LOGO_ID], 'the logo is read once per request');
	const html = htmlOf(calls[0]);

	assert.equal(html.split('<img class="pdf-logo"').length - 1, 3, 'body, header and footer each get the logo');
	assert.ok(html.includes(`<img class="pdf-logo" src="${PNG_DATA_URI}" alt="">`));
	assert.match(html, /<div class="pdf-studio-header">\s*<header><img class="pdf-logo"/);
	assert.match(html, /<div class="pdf-studio-footer">\s*<footer><img class="pdf-logo"/);
	assert.deepEqual(
		calls[0].parts.filter((part) => part.filename).map((part) => part.filename),
		['index.html', 'global.css', 'template.css'],
		'the logo travels as a validated data URI, not a new part',
	);
});

test('S2: an absent logo renders the marker empty and never reads an asset', async () => {
	const template = { ...TEMPLATE, logo: null, html: '{{logo}}<h1>{{ $title }}</h1>' };
	const { data, calls, run } = pipeline(template);

	const result = await run();

	assert.equal(result.count, 1);
	assert.deepEqual(data.calls.logos, []);
	assert.equal(htmlOf(calls[0]).includes('<h1>Uno</h1>'), true);
	assert.doesNotMatch(htmlOf(calls[0]), /pdf-logo|<img/);
});

test('S2: a configured logo without a marker still validates once and leaves the layout unchanged', async () => {
	const marked = pipeline({ ...TEMPLATE, logo: null, html: '<h1>{{ $title }}</h1>' });
	const configured = pipeline({ ...TEMPLATE, logo: LOGO_ID, html: '<h1>{{ $title }}</h1>' }, { logos: { [LOGO_ID]: logoAsset() } });

	await marked.run();
	await configured.run();

	assert.deepEqual(configured.data.calls.logos, [LOGO_ID], 'the configured asset is validated even without a marker');
	assert.equal(htmlOf(configured.calls[0]), htmlOf(marked.calls[0]), 'the document layout is unchanged');

	const invalid = pipeline({ ...TEMPLATE, logo: LOGO_ID, html: '<h1>{{ $title }}</h1>' });

	const error = await rejection(() => invalid.run());

	assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.deepEqual(invalid.data.calls.logos, [LOGO_ID]);
	assert.deepEqual(invalid.data.calls.records, [], 'the asset is validated before any record is read');
	assert.deepEqual(invalid.calls, [], 'nothing reaches the engine');
});

test('S2: one logo read is shared by every record of a ZIP and a merged PDF', async () => {
	const records = [
		{ id: 'r1', title: 'Uno' },
		{ id: 'r2', title: 'Dos' },
	];
	const template = { ...TEMPLATE, logo: LOGO_ID, html: '<p>{{logo}}</p><h1>{{ $title }}</h1>' };

	const zipped = pipeline(template, { logos: { [LOGO_ID]: logoAsset() }, records });
	const zipResult = await zipped.run();

	assert.equal(zipResult.contentType, 'application/zip');
	assert.deepEqual(zipped.data.calls.logos, [LOGO_ID], 'the ZIP batch reads the logo once');
	assert.equal(zipped.calls.length, 2);
	assert.ok(zipped.calls.every((call) => htmlOf(call).includes(PNG_DATA_URI)));

	const merged = pipeline(template, { logos: { [LOGO_ID]: logoAsset() }, records });
	const mergedResult = await merged.run({ output: 'merged' });

	assert.equal(mergedResult.contentType, 'application/pdf');
	assert.deepEqual(merged.data.calls.logos, [LOGO_ID], 'the merged batch reads the logo once');
	assert.equal(merged.calls.length, 3, 'two conversions and one merge');
	assert.ok(merged.calls.slice(0, 2).every((call) => htmlOf(call).includes(PNG_DATA_URI)));
});

test('S2: a failing logo is reported in the requester locale during generation', async () => {
	const { data, calls, run } = pipeline(
		{ ...TEMPLATE, logo: LOGO_ID },
		{ logos: { [LOGO_ID]: { state: 'ok', bytes: JPEG_BYTES, type: 'image/png' } } },
	);

	const english = await rejection(() => run());
	const spanish = inLocale(await rejection(() => run()), 'es-MX');

	assert.equal(english.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
	assert.match(english.message, /not a usable PNG or JPEG image/);
	assert.equal(spanish.code, english.code);
	assert.match(spanish.message, /no es una imagen PNG o JPEG válida/);
	assert.equal(data.calls.logos.length, 2, 'each request reads the configured asset once before failing');
	assert.deepEqual(data.calls.records, [], 'no record is read when the logo is invalid');
	assert.deepEqual(calls, [], 'nothing is converted');
});
