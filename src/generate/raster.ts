import { promisify } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { crc32, deflate } from 'node:zlib';

import { PDFiumLibrary } from '@hyzyla/pdfium';

import { readPdfiumWasm } from './pdfium-wasm.ts';

/**
 * One page of a PDF as a PNG, through PDFium. Only a draft preview imports this module, so
 * an instance that never previews never loads it. Drawing is synchronous and complex vector
 * content takes seconds, so each page is drawn in a worker thread that runs this very module.
 *
 * It imports nothing of the bundle: a lazy chunk that did would move the entry out of `api.js`.
 */

/** Pixels per point: 9px template text is about 10 pixels high. */
const SCALE = 1.5;
/** A model downscales anything larger; `@page` can declare any size. */
const MAX_SIDE = 1568;
const MAX_PIXELS = 1_200_000;

export type RasterPage = {
	/** Pages of the whole document. */
	pages: number;
	/** `null` when the document has fewer pages. */
	png: Buffer | null;
};

/** A page still being drawn after this is given up. */
const TIMEOUT_MS = 30_000;

export function rasterizePage(
	pdf: Uint8Array,
	page: number,
	{ signal, timeoutMs = TIMEOUT_MS }: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<RasterPage> {
	signal?.throwIfAborted();

	const worker = new Worker(new URL(import.meta.url), { workerData: { raster: { pdf, page } } });
	let timer: NodeJS.Timeout | undefined;
	let abort: (() => void) | undefined;

	return new Promise<RasterPage>((resolve, reject) => {
		worker.once('message', ({ pages, png, error }) => {
			if (error === undefined) resolve({ pages, png: png === null ? null : Buffer.from(png) });
			else reject(new Error(error));
		});
		worker.once('error', reject);
		// After a message this changes nothing; without one the worker died.
		worker.once('exit', () => reject(new Error('the drawing process stopped')));
		timer = setTimeout(() => reject(new Error(`the page was not drawn within ${timeoutMs / 1000} seconds`)), timeoutMs);
		abort = () => reject(signal!.reason);
		signal?.addEventListener('abort', abort, { once: true });
	}).finally(() => {
		clearTimeout(timer);
		signal?.removeEventListener('abort', abort!);

		// Ends the thread, also in the middle of a drawing, and frees PDFium's heap.
		return worker.terminate();
	});
}

async function drawPage(pdf: Uint8Array, page: number): Promise<RasterPage> {
	// A new instance per call: a WebAssembly heap grows and never shrinks.
	const library = await PDFiumLibrary.init({ wasmBinary: await readPdfiumWasm() });
	let bitmap: { width: number; height: number; data: Uint8Array };
	let pages: number;

	try {
		const document = await library.loadDocument(pdf);

		try {
			pages = document.getPageCount();

			if (page > pages) return { pages, png: null };

			const target = document.getPage(page - 1);
			const { originalWidth, originalHeight } = target.getOriginalSize();
			const [w, h] = [Math.max(originalWidth, 1), Math.max(originalHeight, 1)];
			const scale = Math.min(SCALE, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));

			bitmap = await target.render({ width: Math.max(Math.floor(w * scale), 1), height: Math.max(Math.floor(h * scale), 1) });
		} finally {
			document.destroy();
		}
	} finally {
		library.destroy();
	}

	return { pages, png: await encodePng(bitmap) };
}

/** RGB, no row filter; the page is painted on white, so there is no alpha to keep. */
async function encodePng({ width, height, data }: { width: number; height: number; data: Uint8Array }): Promise<Buffer> {
	const stride = 1 + width * 3;
	const raw = Buffer.alloc(stride * height);

	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const from = (y * width + x) * 4;

			raw.set(data.subarray(from, from + 3), y * stride + 1 + x * 3);
		}
	}

	const header = Buffer.alloc(13);

	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2], 8); // 8 bits per channel, RGB.

	return Buffer.concat([
		Buffer.from('89504e470d0a1a0a', 'hex'),
		chunk('IHDR', header),
		chunk('IDAT', await promisify(deflate)(raw)),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

function chunk(type: string, data: Buffer): Buffer {
	const out = Buffer.alloc(12 + data.length);

	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, 'latin1');
	data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);

	return out;
}

if (!isMainThread && workerData?.raster) {
	const { pdf, page } = workerData.raster as { pdf: Uint8Array; page: number };

	drawPage(pdf, page).then(
		(result) => parentPort!.postMessage(result),
		(error: unknown) => parentPort!.postMessage({ error: error instanceof Error ? error.message : 'unknown error' }),
	);
}
