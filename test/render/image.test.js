import test from 'node:test';
import assert from 'node:assert/strict';

import { compileTemplate, renderTemplate, templateReads, validateTemplate } from '../../src/render/index.ts';

const ID = 'b0f7f8a4-7d4e-4a2e-8a2e-1f7b3c2d4e5f';
const OTHER = '11111111-2222-4333-8444-555555555555';

/** Renders with a source that records what was asked and answers a marker per file. */
function render(source, record = {}, options = {}) {
	const asked = [];
	const html = renderTemplate(source, record, {
		...options,
		image: (request) => {
			asked.push(request);

			return `data:image/png;base64,${request.id.slice(0, 4)}`;
		},
	});

	return { html, asked };
}

test('S11: a file field, bare or expanded, prints one img with a data source', () => {
	for (const photo of [ID, { id: ID, filename_download: 'a.jpg' }]) {
		const { html, asked } = render('<p>{{image $photo}}</p>', { photo });

		assert.equal(html, '<p><img class="pdf-image" src="data:image/png;base64,b0f7" alt="" style="max-width:100%"></p>');
		assert.deepEqual(asked, [{ id: ID, width: null, height: null, line: 1, column: 4 }]);
	}
});

test('S11: width, height and alt', () => {
	assert.equal(
		render('{{image $photo width=200}}', { photo: ID }).html,
		'<img class="pdf-image" src="data:image/png;base64,b0f7" alt="" style="width:200px;height:auto">',
	);
	assert.equal(
		render('{{image $photo height=80 alt="A &amp; <b>"}}', { photo: ID }).html,
		'<img class="pdf-image" src="data:image/png;base64,b0f7" alt="A &amp; &lt;b&gt;" style="width:auto;height:80px">',
	);
	assert.equal(
		render('{{image $photo height=80 width=200}}', { photo: ID }).html,
		'<img class="pdf-image" src="data:image/png;base64,b0f7" alt="" style="width:200px;height:80px;object-fit:contain">',
	);
});

test('S11: a fixed file, a loop row and a relation', () => {
	const record = { lines: [{ photo: ID }, { photo: null }, { photo: OTHER }], product: { photo: OTHER } };
	const { asked } = render(
		`{{image "${OTHER}" width=120}}{{#each $lines}}{{image @item.photo}}{{/each}}{{image $product.photo}}`,
		record,
	);

	assert.deepEqual(asked.map((request) => request.id), [OTHER, ID, OTHER, OTHER]);
});

test('S11: an empty field prints nothing and asks for nothing', () => {
	for (const photo of [null, '']) {
		assert.deepEqual(render('a{{image $photo}}b', { photo }), { html: 'ab', asked: [] });
	}
});

test('S11: only an evaluated marker asks for its file', () => {
	const { asked } = render('{{#if $show}}{{image $photo}}{{/if}}', { show: false, photo: ID });

	assert.deepEqual(asked, []);
});

test('S11: without an image source, and in plain text, nothing is printed', () => {
	assert.equal(renderTemplate('a{{image $photo}}b', { photo: ID }), 'ab');
	assert.deepEqual(render('a{{image $photo}}b', { photo: ID }, { plain: true }), { html: 'ab', asked: [] });
});

test('S11: a missing field or a value that is no file is a value error', () => {
	for (const record of [{}, { photo: 'a.jpg' }, { photo: 7 }, { photo: [ID] }, { photo: { title: 'x' } }]) {
		assert.throws(() => render('{{image $photo}}', record), { code: 'PDF_STUDIO_TEMPLATE_VALUE' }, JSON.stringify(record));
	}
});

test('S11: structural mistakes are rejected before any record', () => {
	const rejected = [
		'<img src="{{image $photo}}">',
		'<style>{{image $photo}}</style>',
		'{{image}}',
		'{{image "logo.png"}}',
		'{{image photo}}',
		'{{image $photo width=0}}',
		'{{image $photo width=2001}}',
		'{{image $photo width=1.5}}',
		'{{image $photo width=10 width=10}}',
		'{{image $photo size=10}}',
		'{{image $photo alt=name}}',
		'{{image $photo 200}}',
		'{{image @item.photo}}',
	];

	for (const source of rejected) {
		assert.throws(() => validateTemplate(source), (error) => /PDF_STUDIO_TEMPLATE_SYNTAX/.test(error.code), source);
	}

	validateTemplate('{{image $photo width=2000 height=1}}');
});

test('S11: image paths are part of the record query', () => {
	const reads = templateReads([compileTemplate('{{image $a.b.c}}{{#each $lines}}{{image @item.photo}}{{/each}}')]);

	assert.deepEqual(reads.paths, [['a', 'b', 'c'], ['lines'], ['lines', 'photo']]);
});
