import { RESPONSE_TOO_LARGE } from './gotenberg.ts';
import type { HttpResponse, HttpPort } from './gotenberg.ts';

/**
 * The production `HttpPort`.
 *
 * Everything the pipeline needs from a request is expressed in `HttpResponse`, so the
 * port is pure data and the test doubles never touch the network. This adapter is the
 * only place a socket is opened, and it deliberately never throws on a non-2xx
 * answer: the status, the trace id and a short engine message are the pipeline's
 * input for its own diagnostics.
 *
 * Engine answers are read as bounded streams: a PDF may not exceed the fixed maximum,
 * and a failed answer only contributes a small prefix to its diagnostic. Readers are
 * cancelled as soon as the bound is reached so an oversized answer is not buffered.
 */

type ResponseReader = {
	read(): Promise<{ done: boolean; value?: unknown }>;
	cancel(reason?: unknown): Promise<void> | void;
	releaseLock?(): void;
};

export type FetchLike = (
	input: string,
	init: { method: string; body: FormData; signal: AbortSignal },
) => Promise<Response>;

/** The engine message kept in a diagnostic, so a large HTML error page is not copied. */
const MAX_MESSAGE = 200;

/** Enough UTF-8 for `MAX_MESSAGE` characters, never a whole error page. */
const MAX_ERROR_BYTES = 1024;

/** Conservative upper bound for one PDF the engine may return. */
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const MAX_PDF_SIZE = '64 MiB';

export function createHttpPort(fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike): HttpPort {
	return async ({ url, form, signal }): Promise<HttpResponse> => {
		const response = await fetchImpl(url, { method: 'POST', body: form, signal });
		const traceId = response.headers.get('Gotenberg-Trace') ?? response.headers.get('gotenberg-trace');

		if (!response.ok) {
			return {
				status: response.status,
				ok: false,
				traceId,
				bytes: new Uint8Array(0),
				message: await readErrorMessage(response),
			};
		}

		return {
			status: response.status,
			ok: true,
			traceId,
			bytes: await readPdfBytes(response),
			message: '',
		};
	};
}

async function readErrorMessage(response: Response): Promise<string> {
	const body = response.body;

	if (body === null || body === undefined) return '';
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;

			const chunk = toBytes(value);
			if (chunk.byteLength === 0) continue;

			const remaining = MAX_ERROR_BYTES - total;

			if (chunk.byteLength > remaining) {
				chunks.push(chunk.slice(0, remaining));
				total += remaining;
				await cancelReader(reader);
				break;
			}

			chunks.push(chunk);
			total += chunk.byteLength;

			if (total >= MAX_ERROR_BYTES) {
				await cancelReader(reader);
				break;
			}
		}
	} catch (error) {
		await cancelReader(reader);
		throw error;
	} finally {
		releaseReader(reader);
	}

	return new TextDecoder().decode(concatBytes(chunks, total)).slice(0, MAX_MESSAGE);
}

async function readPdfBytes(response: Response): Promise<Uint8Array> {
	const declared = contentLength(response.headers.get('content-length'));
	const body = response.body;

	if (body === null || body === undefined) return new Uint8Array(0);
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;

	try {
		if (declared !== null && declared > MAX_PDF_BYTES) throw responseTooLarge();

		while (true) {
			const { done, value } = await reader.read();
			if (done) break;

			const chunk = toBytes(value);
			if (chunk.byteLength === 0) continue;

			total += chunk.byteLength;

			if (total > MAX_PDF_BYTES) throw responseTooLarge();

			chunks.push(chunk);
		}
	} catch (error) {
		await cancelReader(reader);
		throw error;
	} finally {
		releaseReader(reader);
	}

	return concatBytes(chunks, total);
}

function contentLength(value: string | null): number | null {
	if (value === null) return null;

	const trimmed = value.trim();

	if (!/^\d+$/.test(trimmed)) return null;

	const parsed = Number(trimmed);

	return Number.isSafeInteger(parsed) ? parsed : null;
}

function responseTooLarge(): Error {
	return Object.assign(new Error(`Gotenberg response exceeded the maximum allowed size of ${MAX_PDF_SIZE}`), { name: RESPONSE_TOO_LARGE });
}

async function cancelReader(reader: ResponseReader): Promise<void> {
	try {
		await reader.cancel();
	} catch {
		// Cancelling is best effort; the overflow or read error decides the result.
	}
}

function releaseReader(reader: ResponseReader): void {
	try {
		reader.releaseLock?.();
	} catch {
		// Releasing the lock is best effort; the read result is already decided.
	}
}

function concatBytes(chunks: readonly Uint8Array[], total: number): Uint8Array {
	const bytes = new Uint8Array(total);
	let offset = 0;

	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}

	return bytes;
}

function toBytes(value: unknown): Uint8Array {
	if (value === undefined || value === null) return new Uint8Array(0);
	if (typeof value === 'string') return new TextEncoder().encode(value);
	if (value instanceof Uint8Array) return value;
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

	throw new TypeError('unsupported response chunk');
}
