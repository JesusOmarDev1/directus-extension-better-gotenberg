import test from 'node:test';
import assert from 'node:assert/strict';

import {
	documentFilename,
	internalName,
	readableSuffix,
	sanitizeSegment,
} from '../../src/generate/naming.ts';
import { contentDisposition } from '../../src/endpoint/handler.ts';

test('S4: the configured prefix is fixed and the readable suffix comes from the title', () => {
	assert.equal(
		documentFilename({
			prefix: 'acme-',
			record: { id: 'r1', title: 'Factura 2024/05' },
			count: 1,
			contentType: 'application/pdf',
		}),
		'acme-Factura-2024-05.pdf',
	);
});

test('S4: the suffix falls back to the description and then to the record id', () => {
	assert.equal(
		documentFilename({ prefix: 'acme-', record: { id: 'r1', description: 'Nota interna' }, count: 1, contentType: 'application/pdf' }),
		'acme-Nota-interna.pdf',
	);
	assert.equal(
		documentFilename({ prefix: 'acme-', record: { id: 'r1' }, count: 1, contentType: 'application/pdf' }),
		'acme-r1.pdf',
	);
});

test('S4: an empty title is empty-permitted and does not become the filename', () => {
	assert.equal(
		documentFilename({ prefix: 'acme-', record: { id: 'r1', title: '   ', description: 'Nota' }, count: 1, contentType: 'application/pdf' }),
		'acme-Nota.pdf',
	);
	assert.equal(readableSuffix({ id: 'r1', title: '', description: '' }), 'r1');
});

test('S4/S24: a batch zip and a multi-record merged pdf use the count contract while a single pdf keeps its readable suffix', () => {
	assert.equal(
		documentFilename({ prefix: 'acme-', record: { id: 'r1', title: 'Factura' }, count: 3, contentType: 'application/zip' }),
		'acme-3-documents.zip',
	);
	assert.equal(
		documentFilename({ prefix: 'acme-', record: { id: 'r1', title: 'Factura' }, count: 3, contentType: 'application/pdf' }),
		'acme-3-documents.pdf',
	);
	assert.equal(
		documentFilename({ prefix: 'acme-', record: { id: 'r1', title: 'Factura' }, count: 1, contentType: 'application/pdf' }),
		'acme-Factura.pdf',
	);
});

test('S4: a filename never carries a path and is never empty', () => {
	assert.equal(sanitizeSegment('../../etc/passwd'), 'etc-passwd');
	assert.equal(sanitizeSegment('..'), '');
	assert.equal(sanitizeSegment('Informe: "Q1" <borrador>'), 'Informe-Q1-borrador');
	assert.equal(sanitizeSegment('Añó 2024'), 'Añó-2024');
	assert.equal(documentFilename({ prefix: null, record: null, count: 1, contentType: 'application/pdf' }), 'document.pdf');
	assert.equal(
		documentFilename({ prefix: '', record: { id: '' }, count: 1, contentType: 'application/pdf' }),
		'document.pdf',
	);
	assert.ok(sanitizeSegment('x'.repeat(200)).length <= 80);
});

test('S4: internal names are zero padded so lexical order is selection order', () => {
	assert.deepEqual([internalName(1, 3), internalName(2, 3), internalName(3, 3)], ['0001.pdf', '0002.pdf', '0003.pdf']);
	assert.deepEqual([internalName(1, 12000), internalName(2, 12000)], ['00001.pdf', '00002.pdf']);

	const names = Array.from({ length: 12 }, (unused, index) => internalName(index + 1, 12));

	assert.deepEqual(
		[...names].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
		names,
	);
});

test('S4: internal names stay separate from the operator facing filename', () => {
	const filename = documentFilename({ prefix: '', record: { id: 'a', title: 'Factura' }, count: 2, contentType: 'application/zip' });

	assert.equal(filename, '2-documents.zip');
	assert.notEqual(internalName(1, 2), filename);
});

test('S4: a long name is cut between characters, so the download header can be built', () => {
	const cases = [
		[{ title: `${'a'.repeat(79)}\u{20000}b` }, `${'a'.repeat(79)}\u{20000}.pdf`],
		[{ title: 'a\ud840b' }, 'a-b.pdf'],
	];

	for (const [record, expected] of cases) {
		const filename = documentFilename({ prefix: '', record, count: 1, contentType: 'application/pdf' });

		assert.equal(filename, expected);
		assert.match(contentDisposition(filename), /filename\*=UTF-8''a/);
	}
});
