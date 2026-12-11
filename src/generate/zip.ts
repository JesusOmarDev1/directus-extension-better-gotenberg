/**
 * The smallest ZIP writer that satisfies the batch shape (S4).
 *
 * Entries are stored, not deflated: PDFs are already compressed, and a stored entry
 * keeps the writer free of a compression dependency. The timestamps are fixed, so the
 * same input always produces the same archive and a test can compare bytes.
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;

/** DOS version 2.0, the minimum for a directory-aware reader. */
const VERSION = 20;
/** Bit 11: filenames are UTF-8. */
const UTF8_FLAG = 0x0800;
/** Method 0: stored. */
const STORED = 0;
/** 1980-01-01 00:00, the earliest representable DOS timestamp. */
const DOS_TIME = 0;
const DOS_DATE = 0x21;

export type ZipEntry = {
	name: string;
	bytes: Uint8Array;
};

const CRC_TABLE = buildCrcTable();

export function createZip(entries: readonly ZipEntry[]): Uint8Array {
	const names = entries.map((entry) => new TextEncoder().encode(entry.name));
	const crcs = entries.map((entry) => crc32(entry.bytes));

	const localSize = entries.reduce((total, entry, index) => total + 30 + names[index].length + entry.bytes.length, 0);
	const centralSize = entries.reduce((total, unused, index) => total + 46 + names[index].length, 0);
	const bytes = new Uint8Array(localSize + centralSize + 22);
	const view = new DataView(bytes.buffer);

	let offset = 0;
	const localOffsets: number[] = [];

	entries.forEach((entry, index) => {
		localOffsets.push(offset);

		view.setUint32(offset, LOCAL_HEADER, true);
		view.setUint16(offset + 4, VERSION, true);
		view.setUint16(offset + 6, UTF8_FLAG, true);
		view.setUint16(offset + 8, STORED, true);
		view.setUint16(offset + 10, DOS_TIME, true);
		view.setUint16(offset + 12, DOS_DATE, true);
		view.setUint32(offset + 14, crcs[index], true);
		view.setUint32(offset + 18, entry.bytes.length, true);
		view.setUint32(offset + 22, entry.bytes.length, true);
		view.setUint16(offset + 26, names[index].length, true);
		view.setUint16(offset + 28, 0, true);

		bytes.set(names[index], offset + 30);
		bytes.set(entry.bytes, offset + 30 + names[index].length);

		offset += 30 + names[index].length + entry.bytes.length;
	});

	const centralOffset = offset;

	entries.forEach((entry, index) => {
		view.setUint32(offset, CENTRAL_HEADER, true);
		view.setUint16(offset + 4, VERSION, true);
		view.setUint16(offset + 6, VERSION, true);
		view.setUint16(offset + 8, UTF8_FLAG, true);
		view.setUint16(offset + 10, STORED, true);
		view.setUint16(offset + 12, DOS_TIME, true);
		view.setUint16(offset + 14, DOS_DATE, true);
		view.setUint32(offset + 16, crcs[index], true);
		view.setUint32(offset + 20, entry.bytes.length, true);
		view.setUint32(offset + 24, entry.bytes.length, true);
		view.setUint16(offset + 28, names[index].length, true);
		view.setUint16(offset + 30, 0, true);
		view.setUint16(offset + 32, 0, true);
		view.setUint16(offset + 34, 0, true);
		view.setUint16(offset + 36, 0, true);
		view.setUint32(offset + 38, 0, true);
		view.setUint32(offset + 42, localOffsets[index], true);

		bytes.set(names[index], offset + 46);

		offset += 46 + names[index].length;
	});

	view.setUint32(offset, END_OF_CENTRAL_DIRECTORY, true);
	view.setUint16(offset + 4, 0, true);
	view.setUint16(offset + 6, 0, true);
	view.setUint16(offset + 8, entries.length, true);
	view.setUint16(offset + 10, entries.length, true);
	view.setUint32(offset + 12, offset - centralOffset, true);
	view.setUint32(offset + 16, centralOffset, true);
	view.setUint16(offset + 20, 0, true);

	return bytes;
}

function buildCrcTable(): Uint32Array {
	const table = new Uint32Array(256);

	for (let index = 0; index < 256; index += 1) {
		let value = index;

		for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;

		table[index] = value >>> 0;
	}

	return table;
}

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;

	for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);

	return (crc ^ 0xffffffff) >>> 0;
}
