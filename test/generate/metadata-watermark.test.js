import test from 'node:test';
import assert from 'node:assert/strict';

import { generate } from '../../src/generate/pipeline.ts';
import { previewHtml } from '../../src/generate/record.ts';
import { emptyFonts, fakeDataPort, fakeHttp, partText } from './support.js';

const TEMPLATE = { id: 7, html: '<p>{{ $title }}</p>', css: '', theme: 3 };
const THEME = { 3: { id: 3, name: 'Test', css: '' } };
const WATERMARK = { op: 'stamp-text', position: 'center', rotation: 45, opacity: 0.2, color: '#808080', fontSize: 48 };

function setup(template = {}, records = [{ id: 'r1', title: 'One' }, { id: 'r2', title: 'Two' }]) {
	const data = fakeDataPort({ themesById: THEME, templatesForCollection: [{ ...TEMPLATE, ...template }], records });
	const transport = fakeHttp();

	return { dependencies: { data, http: transport.http, fonts: emptyFonts() }, calls: transport.calls };
}

const stages = (call) => JSON.parse(partText(call.parts.find((part) => part.name === 'stages')));
const run = (dependencies, ids, output) => generate({ collection: 'invoices', ids, output }, dependencies);

test('S3: a single PDF carries its download filename, without extension, as title', async () => {
	const { dependencies, calls } = setup();
	const result = await run(dependencies, ['r1']);

	assert.equal(result.filename, 'acme-One.pdf');
	assert.deepEqual(stages(calls[0]), [{ op: 'set-metadata', title: 'acme-One' }]);
});

test('S3: ZIP entries are titled per record and a merged PDF by its download filename', async () => {
	const zip = setup();
	await run(zip.dependencies, ['r1', 'r2']);

	assert.deepEqual(zip.calls.map((call) => stages(call)[0].title).sort(), ['acme-One', 'acme-Two']);

	const merged = setup({ pdf_watermark: 'DRAFT' });
	await run(merged.dependencies, ['r1', 'r2'], 'merged');
	const pipe = merged.calls.find((call) => call.url.endsWith('/forms/pdf/pipe'));

	// The pages were stamped at conversion, so the merge never stamps again.
	assert.deepEqual(stages(pipe), [{ op: 'merge' }, { op: 'set-metadata', title: 'acme-2-documents' }]);
});

test('S3: the watermark renders each record as data, after the title', async () => {
	const { dependencies, calls } = setup(
		{ pdf_watermark: 'COPY {{ $title }} %p' },
		[{ id: 'r1', title: '<a & "b"> {{ $id }} \\n' }],
	);
	await run(dependencies, ['r1']);

	const list = stages(calls[0]);

	assert.deepEqual(list.map((stage) => stage.op), ['set-metadata', 'stamp-text']);
	// No HTML escaping and no second expansion of markers inside the value.
	assert.deepEqual(list[1], { ...WATERMARK, text: 'COPY <a & "b"> {{ $id }} \\n %p' });
});

test('S3: an empty watermark, or one that renders blank, adds no stage', async () => {
	for (const pdf_watermark of [null, '', '  ', '{{ $note }}', ' {{ $note }} ']) {
		const { dependencies, calls } = setup({ pdf_watermark }, [{ id: 'r1', title: 'One', note: null }]);
		await run(dependencies, ['r1']);

		assert.deepEqual(stages(calls[0]).map((stage) => stage.op), ['set-metadata'], String(pdf_watermark));
	}
});

test('S3: a watermark field the requester cannot read fails closed before the engine', async () => {
	const { dependencies, calls } = setup({ pdf_watermark: '{{ $hidden }}' });

	await assert.rejects(run(dependencies, ['r1']), { code: 'PDF_STUDIO_FIELD_UNAVAILABLE' });
	assert.equal(calls.length, 0);
});

test('S3: a malformed watermark is refused with its field named, and the HTML preview ignores a valid one', async () => {
	const broken = setup({ pdf_watermark: '{{#if $title}}' });

	await assert.rejects(run(broken.dependencies, ['r1']), { code: 'PDF_STUDIO_TEMPLATE_INVALID', message: /pdf_templates\.pdf_watermark/ });

	const stamped = setup({ pdf_watermark: 'WATERMARK-TEXT' });
	const html = await previewHtml({ collection: 'invoices', id: 'r1' }, stamped.dependencies.data);

	assert.doesNotMatch(html, /WATERMARK-TEXT/);
});
