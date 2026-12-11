import test from 'node:test';
import assert from 'node:assert/strict';

import { createZip } from '../../src/generate/zip.ts';
import { decoder, encoder } from './support.js';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

/**
 * A minimal reader for the archive the pipeline writes: it walks the end of central
 * directory, then the central directory, then each local header. Nothing from the
 * implementation is reused, so a wrong offset or size shows up here.
 */
function readZip(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

	let end = -1;

	for (let offset = bytes.length - 22; offset >= 0; offset -= 1) {
		if (view.getUint32(offset, true) === END) {
			end = offset;
			break;
		}
	}

	assert.ok(end >= 0, 'an end-of-central-directory record is present');
	assert.equal(view.getUint16(end + 4, true), 0, 'this disk');
	assert.equal(view.getUint16(end + 6, true), 0, 'disk with the central directory');

	const count = view.getUint16(end + 10, true);
	const directorySize = view.getUint32(end + 12, true);
	const directoryOffset = view.getUint32(end + 16, true);

	assert.equal(view.getUint16(end + 8, true), count, 'entry counts agree');
	assert.equal(view.getUint16(end + 20, true), 0, 'no archive comment');

	const entries = [];
	let offset = directoryOffset;

	for (let index = 0; index < count; index += 1) {
		assert.equal(view.getUint32(offset, true), CENTRAL, `central header ${index}`);

		const method = view.getUint16(offset + 10, true);
		const crc = view.getUint32(offset + 16, true);
		const size = view.getUint32(offset + 20, true);
		const nameLength = view.getUint16(offset + 28, true);
		const extraLength = view.getUint16(offset + 30, true);
		const commentLength = view.getUint16(offset + 32, true);
		const localOffset = view.getUint32(offset + 42, true);
		const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));

		assert.equal(view.getUint32(localOffset, true), LOCAL, `local header for ${name}`);
		const localNameLength = view.getUint16(localOffset + 26, true);
		const localExtraLength = view.getUint16(localOffset + 28, true);
		const start = localOffset + 30 + localNameLength + localExtraLength;

		assert.equal(decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)), name);
		assert.equal(view.getUint32(localOffset + 14, true), crc, `local crc for ${name}`);
		assert.equal(view.getUint32(localOffset + 22, true), size, `local size for ${name}`);

		entries.push({ name, method, crc, size, data: bytes.subarray(start, start + size) });

		offset += 46 + nameLength + extraLength + commentLength;
	}

	assert.equal(offset, directoryOffset + directorySize, 'the central directory ends where it says it does');

	return entries;
}

function crc32(bytes) {
	let crc = 0xffffffff;

	for (const byte of bytes) {
		crc ^= byte;

		for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}

	return (crc ^ 0xffffffff) >>> 0;
}

test('S4: two stored PDFs are readable back from the archive byte for byte', () => {
	const first = encoder.encode('%PDF-1.7\nprimero\n');
	const second = encoder.encode('%PDF-1.7\nsegundo\n');

	const entries = readZip(createZip([{ name: '0001.pdf', bytes: first }, { name: '0002.pdf', bytes: second }]));

	assert.deepEqual(
		entries.map((entry) => entry.name),
		['0001.pdf', '0002.pdf'],
	);
	assert.deepEqual(
		entries.map((entry) => [...entry.data]),
		[[...first], [...second]],
	);
	assert.deepEqual(
		entries.map((entry) => entry.size),
		[first.length, second.length],
	);
	assert.ok(
		entries.every((entry) => entry.method === 0),
		'entries are stored, not deflated',
	);
});

test('S4: the recorded CRC is the standard CRC-32 of the stored bytes', () => {
	const [entry] = readZip(createZip([{ name: 'hello.txt', bytes: encoder.encode('hello') }]));

	assert.equal(entry.crc, 0x3610a686);
});

test('S4: the writer is deterministic and carries no clock', () => {
	const files = [{ name: '0001.pdf', bytes: encoder.encode('%PDF-1.7\na\n') }];

	assert.deepEqual([...createZip(files)], [...createZip(files)]);
});

test('S4: an archive of many entries keeps selection order and stays consistent', () => {
	const files = Array.from({ length: 12 }, (unused, index) => ({
		name: `${String(index + 1).padStart(4, '0')}.pdf`,
		bytes: encoder.encode(`%PDF-1.7\n${index}\n`),
	}));

	const entries = readZip(createZip(files));

	assert.deepEqual(
		entries.map((entry) => entry.name),
		files.map((file) => file.name),
	);
	assert.ok(entries.every((entry) => entry.crc === crc32(entry.data)));
});
