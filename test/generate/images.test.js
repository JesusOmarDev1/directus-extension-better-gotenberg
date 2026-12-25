import test from 'node:test';
import assert from 'node:assert/strict';

import { describeFailure } from '../../src/endpoint/handler.ts';
import { createDataPort } from '../../src/generate/directus.ts';
import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { MAX_DOCUMENT_IMAGE_BYTES, MAX_IMAGE_BYTES, MAX_RUN_IMAGE_BYTES } from '../../src/shared/limits.ts';
import { JPEG_BYTES, PNG_BASE64, PNG_BYTES, emptyFonts, fakeDataPort, fakeHttp, inLocale, partText } from './support.js';

const ID = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';
const OTHER = '11111111-2222-4333-8444-555555555555';
const PNG_URI = `data:image/png;base64,${PNG_BASE64}`;

const png = (size) => {
	const bytes = new Uint8Array(size);
	bytes.set(PNG_BYTES.subarray(0, 8));

	return bytes;
};
const asset = (bytes = PNG_BYTES, type = 'image/png') => ({ state: 'ok', bytes, type });

function setup({ html = '{{image $photo width=200}}', records = [{ id: 'r1', photo: ID }], images = { [ID]: asset() } } = {}) {
	const reads = [];
	const data = fakeDataPort({
		collectionTemplate: { state: 'assigned', templateId: 7 },
		templatesById: { 7: { id: 7, html, theme: 3, css: '' } },
		themesById: { 3: { id: 3, name: 'T', css: '' } },
		records,
	});

	data.readImageById = async (id, size) => {
		reads.push([id, size.width, size.height]);

		return images[id] ?? { state: 'unreadable' };
	};

	const transport = fakeHttp();

	return {
		reads,
		data,
		calls: transport.calls,
		preview: () => previewHtml({ collection: 'c', id: records[0].id }, data),
		run: (overrides = {}, signal) =>
			generate(
				{ collection: 'c', ids: records.map((record) => record.id), ...overrides },
				{ data, http: transport.http, fonts: emptyFonts(), signal },
			),
	};
}

const htmlOf = (call) => partText(call.parts.find((part) => part.filename === 'index.html'));

test('S11: preview, PDF, merged and ZIP embed the image and read each file and size once', async () => {
	const records = [{ id: 'r1', photo: ID }, { id: 'r2', photo: ID }];
	const html = '{{image $photo width=200}}{{image $photo width=200}}{{image $photo}}';

	for (const output of ['zip', 'merged']) {
		const studio = setup({ records, html });
		await studio.run({ output });

		assert.deepEqual(studio.reads, [[ID, 200, null], [ID, null, null]]);
		const documents = studio.calls.filter((call) => call.parts.some((part) => part.filename === 'index.html'));
		assert.equal(documents.length, 2);
		for (const call of documents) assert.equal(htmlOf(call).split(PNG_URI).length - 1, 3);
	}

	const single = setup();
	await single.run();
	assert.ok(htmlOf(single.calls[0]).includes(PNG_URI));
	assert.ok((await setup().preview()).includes(PNG_URI));
});

test('S11: an untaken branch reads nothing, even for an unreadable file', async () => {
	const studio = setup({ html: '<p>{{#if $show}}{{image $photo}}{{/if}}</p>', records: [{ id: 'r1', show: false, photo: OTHER }] });

	await studio.run();
	await studio.preview();
	assert.deepEqual(studio.reads, []);
});

test('S12: the five types pass when the signature matches', async () => {
	const text = (value) => [...value].map((char) => char.charCodeAt(0));
	const samples = {
		'image/png': PNG_BYTES,
		'image/jpeg': JPEG_BYTES,
		'image/gif': Uint8Array.from(text('GIF89a....')),
		'image/webp': Uint8Array.from(text('RIFF....WEBPVP8 ')),
		'image/avif': Uint8Array.from([0, 0, 0, 24, ...text('ftypmif1'), 0, 0, 0, 0, ...text('avifmiaf')]),
	};

	for (const [type, bytes] of Object.entries(samples)) {
		const html = await setup({ images: { [ID]: asset(bytes, type) } }).preview();

		assert.ok(html.includes(`data:${type};base64,`), type);
	}
});

test('S12: every failure is PDF_STUDIO_ASSET_INVALID naming the marker, before the engine', async () => {
	const cases = [
		[{ state: 'unreadable' }, /not found or you may not read it/],
		[{ state: 'too-large' }, /larger than 4 MiB/],
		[{ state: 'unprocessable' }, /could not resize/],
		[asset(new TextEncoder().encode('<svg/>'), 'image/svg+xml'), /not a PNG, JPEG, GIF, WEBP or AVIF/],
		[asset(PNG_BYTES, 'image/jpeg'), /not a PNG, JPEG, GIF, WEBP or AVIF/],
		[asset(new Uint8Array(0)), /not a PNG, JPEG, GIF, WEBP or AVIF/],
		[asset(png(MAX_IMAGE_BYTES + 1)), /larger than 4 MiB/],
	];

	for (const [value, expected] of cases) {
		const studio = setup({ html: '<p>a</p>\n{{image $photo}}', images: { [ID]: value } });

		for (const run of [studio.run, studio.preview]) {
			await assert.rejects(run(), (error) => {
				assert.equal(error.code, 'PDF_STUDIO_ASSET_INVALID');
				assert.match(error.message, expected);
				assert.match(error.message, /record r1.*html.*line 2, column 1/);
				assert.ok(!error.message.includes(ID));
				assert.equal(describeFailure(error, 'en-US').status, 500);
				assert.match(inLocale(error, 'es-MX').message, /línea 2, columna 1/);

				return true;
			});
		}

		assert.equal(studio.calls.length, 0);
	}
});

test('S12: a forbidden and a missing file read the same', async () => {
	const messages = [];

	for (const images of [{ [ID]: { state: 'unreadable' } }, {}]) {
		await assert.rejects(setup({ images }).run(), (error) => messages.push(error.message) > 0);
	}

	assert.equal(messages[0], messages[1]);
});

test('S12: images are bounded per document and per run, counting every copy', async () => {
	const images = { [ID]: asset(png(MAX_IMAGE_BYTES)) };
	const perDocument = MAX_DOCUMENT_IMAGE_BYTES / MAX_IMAGE_BYTES;
	const one = setup({ images, html: '{{image $photo}}'.repeat(perDocument + 1) });

	await assert.rejects(one.run(), /images of record r1 add up to more than 16 MiB/);

	const records = Array.from({ length: MAX_RUN_IMAGE_BYTES / MAX_IMAGE_BYTES + 1 }, (_, index) => ({ id: `r${index}`, photo: ID }));
	const run = setup({ images, records, html: '{{image $photo}}' });

	await assert.rejects(run.run(), /images of this request add up to more than 64 MiB/);
	assert.equal(run.calls.length, 0);
});

test('S12: reads are bounded in flight and stop when the request is aborted', async () => {
	const ids = Array.from({ length: 10 }, (_, index) => `00000000-0000-4000-8000-00000000000${index}`);
	const studio = setup({ html: '{{#each $p}}{{image @item.f}}{{/each}}', records: [{ id: 'r1', p: ids.map((f) => ({ f })) }] });
	let active = 0;
	let peak = 0;

	studio.data.readImageById = async () => {
		peak = Math.max(peak, (active += 1));
		await new Promise((resolve) => setImmediate(resolve));
		active -= 1;

		return asset();
	};
	await studio.run();
	assert.equal(peak, 4);

	const controller = new AbortController();
	let count = 0;

	studio.data.readImageById = async () => {
		count += 1;
		controller.abort();

		return asset();
	};
	await assert.rejects(studio.run({}, controller.signal), { name: 'AbortError' });
	assert.equal(count, 1);
});

function host({ accountability = { user: 'u' }, getAsset }) {
	const created = [];
	const calls = [];
	class AssetsService {
		constructor(options) {
			created.push(options);
		}

		async getAsset(...args) {
			calls.push(args);

			return getAsset();
		}
	}

	return {
		created,
		calls,
		port: createDataPort({
			services: { AssetsService },
			database: {},
			accountability,
			getSchema: async () => ({ collections: {}, relations: [] }),
		}),
	};
}

async function* bytes() {
	yield PNG_BYTES;
}

test('S12: the adapter reads under the requester and asks Directus to fit the image inside twice the box', async () => {
	const studio = host({ getAsset: () => ({ stream: bytes(), file: { type: 'image/png' } }) });

	assert.deepEqual(await studio.port.readImageById(ID, { width: 200, height: null }), asset());
	await studio.port.readImageById(ID, { width: null, height: null });
	assert.equal(studio.created[0].accountability.user, 'u');
	assert.deepEqual(studio.calls[0], [ID, { transformationParams: { width: 400, fit: 'inside', withoutEnlargement: true } }]);
	assert.deepEqual(studio.calls[1][1].transformationParams, { width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
});

test('S12: the adapter never reads as system, and tells a refusal from a failed resize', async () => {
	const anonymous = host({ accountability: null, getAsset: () => assert.fail('read') });
	const size = { width: null, height: null };
	const fail = (code) => host({ getAsset: () => { throw Object.assign(new Error('x'), { code }); } }).port.readImageById(ID, size);

	assert.deepEqual(await anonymous.port.readImageById(ID, size), { state: 'unreadable' });
	assert.equal(anonymous.created.length, 0);
	assert.deepEqual(await fail('FORBIDDEN'), { state: 'unreadable' });
	assert.deepEqual(await fail('ILLEGAL_ASSET_TRANSFORMATION'), { state: 'unprocessable' });
});

test('L8: over the run budget, reading stops and the first failure in template order answers', async () => {
	const count = 40;
	const ids = Array.from({ length: count }, (_, index) => `${String(index).padStart(8, '0')}-1111-4222-8333-444444444444`);
	const full = asset(png(MAX_IMAGE_BYTES));
	const studio = setup({ html: ids.map((id) => `{{image "${id}"}}`).join(''), records: ids.slice(0, 1).map((id) => ({ id })) });
	let reads = 0;

	// The first file is refused, but answers after the others have filled the run budget.
	studio.data.readImageById = async (id) => {
		reads += 1;

		if (id !== ids[0]) return full;

		await new Promise((resolve) => setTimeout(resolve, 20));

		return { state: 'unreadable' };
	};

	await assert.rejects(studio.run(), /not found or you may not read it/);
	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(reads <= MAX_RUN_IMAGE_BYTES / MAX_IMAGE_BYTES + 4, `${reads} reads`);
});

test('L8: a failure other than a refusal is logged', async () => {
	const warnings = [];
	const port = createDataPort({
		accountability: { user: 'u' },
		database: {},
		getSchema: async () => ({ collections: {}, relations: [] }),
		logger: { warn: (message) => warnings.push(message) },
		services: {
			AssetsService: class {
				async getAsset(id) {
					throw Object.assign(new Error(id === OTHER ? 'denied' : 'sharp exploded'), { code: id === OTHER ? 'FORBIDDEN' : 'X' });
				}
			},
		},
	});

	assert.deepEqual(await port.readImageById(ID, { width: null, height: null }), { state: 'unprocessable' });
	assert.deepEqual(await port.readImageById(OTHER, { width: null, height: null }), { state: 'unreadable' });
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], /sharp exploded/);
});
