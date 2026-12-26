import { invalidConfiguration } from '../shared/errors.ts';
import { t } from '../shared/i18n/index.ts';
import { MAX_TIMEOUT_SECONDS } from '../shared/limits.ts';
import { assertGotenbergConvertRequest, assertGotenbergMergeRequest } from '../shared/validation.ts';
import { batchTooLargeMerged, engineBusy, engineFailed, engineTimeout } from './diagnostics.ts';
import type { DocumentAsset } from './document.ts';
import type { FontFile } from './fonts.ts';

/**
 * The Gotenberg contract this bundle consumes (T4 risk item 3).
 *
 * Conversion is `POST /forms/chromium/convert/html` as multipart form data: every
 * file, including the document and CSS assets, is sent under `files` and addressed
 * by name. `preferCssPageSize=true` lets template `@page` rules control print output.
 * Merging is `POST /forms/pdf/pipe` with a `stages` field; the engine orders its PDF
 * inputs by filename, which is why the internal names are zero padded.
 *
 * The URL, the timeout and every header come from this module, never from template
 * content. The engine's trace id is reported on failure and on timeout.
 */

export type HttpResponse = {
	status: number;
	ok: boolean;
	/** `Gotenberg-Trace`, when the engine returns one. */
	traceId: string | null;
	bytes: Uint8Array;
	/** A short engine supplied failure text, never the request body. */
	message: string;
};

export type HttpRequest = {
	url: string;
	form: FormData;
	signal: AbortSignal;
};

export type HttpPort = (request: HttpRequest) => Promise<HttpResponse>;

/** Seconds, when `pdf_settings.timeout_seconds` is empty or not positive. */
export const DEFAULT_TIMEOUT_SECONDS = 30;

/** The error name the HTTP adapter gives an answer over its size bound. */
export const RESPONSE_TOO_LARGE = 'ResponseTooLargeError';

/** The longest engine supplied failure text kept in an error message. */
const MAX_ENGINE_MESSAGE = 200;

const PDF_MAGIC = '%PDF-';

/** The base URL from `pdf_settings`, validated and without a trailing slash. */
export function resolveBaseUrl(raw: string | null | undefined, locale?: string | null): string {
	const value = (raw ?? '').trim();

	if (value === '') throw invalidConfiguration(t(locale, 'settings.gotenberg_url_empty'));

	let parsed: URL;

	try {
		parsed = new URL(value);
	} catch {
		throw invalidConfiguration(t(locale, 'settings.gotenberg_url_invalid', { value }));
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw invalidConfiguration(t(locale, 'settings.gotenberg_url_scheme', { scheme: parsed.protocol }));
	}

	return value.replace(/\/+$/, '');
}

/** The client side timeout in milliseconds. */
export function requestTimeoutMs(seconds: number | null | undefined): number {
	const value = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_TIMEOUT_SECONDS;

	return Math.round(Math.min(value, MAX_TIMEOUT_SECONDS) * 1000);
}

export type ConvertInput = {
	http: HttpPort;
	baseUrl: string;
	timeoutMs: number;
	html: string;
	assets: readonly DocumentAsset[];
	/** The delivered font files (S13); each one is a binary part of its own. */
	fonts?: readonly FontFile[] | null;
	/**
	 * The JSON stage list the engine runs after conversion (S34): the optimizer and the
	 * color conversion, when the settings ask for them. Absent means no stage at all, so a
	 * run with default settings sends exactly the request it always sent.
	 */
	stages?: string | null;
	/** Gotenberg 9 `nativeTaggedPdf`; sent only when true. */
	tagged?: boolean;
	/** Gotenberg 9 `nativeBookmarks`, the outline built from the headings; sent only when true. */
	bookmarks?: boolean;
	/** Named in diagnostics, for example `record 42`. */
	label?: string;
	/** The requester's locale for diagnostics (S11); absent means `en-US`. */
	locale?: string | null;
	/** Cancels the in-flight request when the caller disconnects or the run stops. */
	signal?: AbortSignal;
};

/** Converts one composed document and returns the PDF bytes. */
export async function convertHtml(input: ConvertInput): Promise<Uint8Array> {
	const fonts = input.fonts ?? [];
	// The parts are what the engine addresses by name, so the payload is parsed before
	// anything is sent (S12): a name the engine cannot address would fail the whole
	// request after the document was already built.
	const parts = [
		{ name: 'index.html', contentType: 'text/html', text: input.html },
		...input.assets.map((asset) => ({ name: asset.name, contentType: asset.contentType, text: asset.text })),
	];

	assertGotenbergConvertRequest([...parts.map((part) => ({ name: part.name })), ...fonts.map((font) => ({ name: font.name }))]);

	const form = new FormData();

	form.append('files', new Blob([parts[0].text], { type: parts[0].contentType }), parts[0].name);
	form.append('preferCssPageSize', 'true');
	if (input.tagged) form.append('nativeTaggedPdf', 'true');
	if (input.bookmarks) form.append('nativeBookmarks', 'true');

	// The engine only receives a stage list when the settings asked for one (S34).
	if (input.stages !== undefined && input.stages !== null && input.stages !== '') {
		form.append('stages', input.stages);
	}

	for (const part of parts.slice(1)) {
		form.append('files', new Blob([part.text], { type: part.contentType }), part.name);
	}

	// A font is bytes, not text: it is appended after the stylesheets, in the same order.
	for (const font of fonts) {
		form.append('files', new Blob([exactBuffer(font.bytes)], { type: font.contentType }), font.name);
	}

	return post({
		http: input.http,
		url: `${input.baseUrl}/forms/chromium/convert/html`,
		form,
		timeoutMs: input.timeoutMs,
		label: input.label ?? 'the document',
		locale: input.locale,
		signal: input.signal,
	});
}

export type ScreenshotInput = {
	http: HttpPort;
	baseUrl: string;
	timeoutMs: number;
	html: string;
	assets: readonly DocumentAsset[];
	fonts?: readonly FontFile[] | null;
	/** The viewport, in CSS pixels; the image is clipped to it. */
	width: number;
	height: number;
	locale?: string | null;
	signal?: AbortSignal;
};

/** Takes one JPEG of a composed document through the engine's screenshot route (S31). */
export async function screenshotHtml(input: ScreenshotInput): Promise<Uint8Array> {
	const fonts = input.fonts ?? [];
	const names = [{ name: 'index.html' }, ...input.assets, ...fonts].map((part) => ({ name: part.name }));

	assertGotenbergConvertRequest(names);

	const form = new FormData();

	form.append('files', new Blob([input.html], { type: 'text/html' }), 'index.html');
	for (const asset of input.assets) form.append('files', new Blob([asset.text], { type: asset.contentType }), asset.name);
	for (const font of fonts) form.append('files', new Blob([exactBuffer(font.bytes)], { type: font.contentType }), font.name);
	form.append('format', 'jpeg');
	form.append('quality', '80');
	form.append('width', String(input.width));
	form.append('height', String(input.height));
	form.append('clip', 'true');

	return post({
		http: input.http,
		url: `${input.baseUrl}/forms/chromium/screenshot/html`,
		form,
		timeoutMs: input.timeoutMs,
		label: 'the thumbnail',
		locale: input.locale,
		signal: input.signal,
		accepts: isJpeg,
	});
}

export type MergeInput = {
	http: HttpPort;
	baseUrl: string;
	timeoutMs: number;
	/** In selection order; the internal names carry that order to the engine. */
	files: readonly { name: string; bytes: Uint8Array }[];
	/**
	 * The full JSON stage list (S34): the merge stage the engine needs plus the settings
	 * stages. Absent keeps the merge-only list, which is what the bundle always sent.
	 */
	stages?: string | null;
	/** The requester's locale for diagnostics (S11); absent means `en-US`. */
	locale?: string | null;
	/** Cancels the in-flight merge when the caller disconnects. */
	signal?: AbortSignal;
};

/** Merges the converted PDFs in one document through the engine's merge stage. */
export async function mergePdfs(input: MergeInput): Promise<Uint8Array> {
	const stages = input.stages ?? JSON.stringify([{ op: 'merge' }]);

	// Same boundary as the conversion: the merge payload is parsed before the fetch (S12).
	assertGotenbergMergeRequest(input.files, stages);

	const form = new FormData();

	for (const file of input.files) {
		form.append('files', new Blob([exactBuffer(file.bytes)], { type: 'application/pdf' }), file.name);
	}

	form.append('stages', stages);

	return post({
		http: input.http,
		url: `${input.baseUrl}/forms/pdf/pipe`,
		form,
		timeoutMs: input.timeoutMs,
		label: 'the merge',
		locale: input.locale,
		signal: input.signal,
		tooLarge: () => batchTooLargeMerged(input.locale),
	});
}

type PostInput = {
	http: HttpPort;
	url: string;
	form: FormData;
	timeoutMs: number;
	label: string;
	locale?: string | null;
	signal?: AbortSignal;
	/** Recognizes the expected answer body; a PDF unless said otherwise. */
	accepts?: (bytes: Uint8Array) => boolean;
	/** The diagnostic for an answer over the size bound, when it is not an engine failure. */
	tooLarge?: () => Error;
};

async function post(input: PostInput): Promise<Uint8Array> {
	const combined = combineSignals(input.timeoutMs, input.signal);
	const { signal, timeoutSignal } = combined;

	try {
		let response: HttpResponse;

		try {
			if (input.signal?.aborted === true) throw abortError();
			response = await input.http({ url: input.url, form: input.form, signal });
		} catch (error) {
			const cancelled = input.signal?.aborted === true && !timeoutSignal.aborted;

			throw transportFailure(error, input, timeoutSignal.aborted, cancelled);
		}

		if (response.status === 429 || response.status === 503) {
			const trace = response.traceId ? ` trace:${response.traceId}` : '';

			throw engineBusy(`${response.status}${trace}`, input.locale);
		}

		if (!response.ok) throw engineFailed(describeRejection(response, input.label), input.locale);

		if (!(input.accepts ?? isPdf)(response.bytes)) {
			throw engineFailed(
				`Gotenberg answered ${input.label} with status ${response.status} but the body is not a PDF.${traceSuffix(response.traceId)}`,
				input.locale,
			);
		}

		return response.bytes;
	} finally {
		combined.release();
	}
}

type CombinedSignals = {
	signal: AbortSignal;
	timeoutSignal: AbortSignal;
	release(): void;
};

/** Combines the per-call timeout with an optional caller cancellation signal. */
function combineSignals(timeoutMs: number, external?: AbortSignal): CombinedSignals {
	const timeoutSignal = AbortSignal.timeout(timeoutMs);

	if (external === undefined) {
		return { signal: timeoutSignal, timeoutSignal, release: () => {} };
	}

	const controller = new AbortController();
	const abort = (): void => controller.abort();

	if (timeoutSignal.aborted || external.aborted) controller.abort();
	else {
		timeoutSignal.addEventListener('abort', abort, { once: true });
		external.addEventListener('abort', abort, { once: true });
	}

	let released = false;

	return {
		signal: controller.signal,
		timeoutSignal,
		release: () => {
			if (released) return;

			released = true;
			timeoutSignal.removeEventListener('abort', abort);
			external.removeEventListener('abort', abort);
		},
	};
}

function abortError(): Error {
	return Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
}

function describeRejection(response: HttpResponse, label: string): string {
	const detail = response.message.trim().replace(/\s+/g, ' ').slice(0, MAX_ENGINE_MESSAGE);

	return `Gotenberg rejected ${label}: status ${response.status}.${detail === '' ? '' : ` ${detail}.`}${traceSuffix(response.traceId)}`;
}

function traceSuffix(traceId: string | null): string {
	return traceId === null || traceId === '' ? '' : ` (trace id: ${traceId})`;
}

function transportFailure(error: unknown, input: PostInput, timedOut: boolean, cancelled: boolean): Error {
	const name = error instanceof Error ? error.name : '';

	// A timeout is the one failure the operator can fix from pdf_settings, so it never
	// gets reported as a generic engine error. Cancellation by the caller is not a timeout.
	if (timedOut || (!cancelled && (name === 'AbortError' || name === 'TimeoutError'))) {
		return engineTimeout(input.timeoutMs / 1000, input.label, input.locale);
	}

	// `fetch` says only "fetch failed"; what actually went wrong is its cause.
	const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
	const detail = `${error instanceof Error ? error.message : String(error)}${cause}`.trim().slice(0, MAX_ENGINE_MESSAGE);

	// Our own size refusal is safe to quote; it is not a transport detail.
	if (name === RESPONSE_TOO_LARGE) {
		return input.tooLarge?.() ?? engineFailed(`The Gotenberg request for ${input.label} failed: ${detail}.`, input.locale);
	}

	// A transport error may name internal hosts, so it is only logged, through the error name (S26).
	const failure = engineFailed(`The Gotenberg request for ${input.label} failed before an answer arrived. The Directus log has the details.`, input.locale);
	failure.name = `PdfStudioError [transport:${detail}]`;

	return failure;
}

/**
 * A `Blob` needs an `ArrayBuffer`, while a `Uint8Array` may be a view into a larger or
 * shared buffer. This copies exactly the bytes the caller means to send.
 */
function exactBuffer(bytes: Uint8Array): ArrayBuffer {
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function isJpeg(bytes: Uint8Array): boolean {
	return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isPdf(bytes: Uint8Array): boolean {
	if (bytes.length < PDF_MAGIC.length) return false;

	for (let index = 0; index < PDF_MAGIC.length; index += 1) {
		if (String.fromCharCode(bytes[index] ?? 0) !== PDF_MAGIC[index]) return false;
	}

	return true;
}
