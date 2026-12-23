import test from 'node:test';
import assert from 'node:assert/strict';

import { createHttpPort } from '../../src/generate/http.ts';

const encoder = new TextEncoder();
const PDF = encoder.encode('%PDF-1.7\nstreamed\n');
const REQUEST = {
	url: 'http://gotenberg:3000/forms/chromium/convert/html',
	form: new FormData(),
	signal: AbortSignal.timeout(1000),
};

function fakeBody(chunks) {
	const state = { reads: 0, cancelled: 0, released: 0 };
	let index = 0;

	const reader = {
		async read() {
			if (index >= chunks.length) return { done: true, value: undefined };

			state.reads += 1;

			return { done: false, value: chunks[index++] };
		},
		async cancel() {
			state.cancelled += 1;
		},
		releaseLock() {
			state.released += 1;
		},
	};

	return { body: { getReader: () => reader }, state };
}

function fakeResponse({ status = 200, headers = {}, body = null } = {}) {
	const values = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (name) => values.get(name.toLowerCase()) ?? null },
		body,
	};
}

function rejectWith(run) {
	return assert.rejects(run, (error) => {
		assert.match(error.message, /maximum|64 MiB/i);
		assert.doesNotMatch(error.message, /BODY-MARKER/);
		return true;
	});
}

test('S1: a streamed PDF answer is returned byte for byte', async () => {
	const stream = fakeBody([PDF.subarray(0, 5), PDF.subarray(5)]);
	const http = createHttpPort(async () => fakeResponse({ body: stream.body }));

	const answer = await http(REQUEST);

	assert.equal(answer.ok, true);
	assert.equal(answer.status, 200);
	assert.deepEqual([...answer.bytes], [...PDF]);
	assert.equal(answer.message, '');
	assert.equal(stream.state.reads, 2);
	assert.equal(stream.state.cancelled, 0);
	assert.equal(stream.state.released, 1);
});

test('S1: a declared answer over 64 MiB is refused before a chunk is read and its reader is cancelled', async () => {
	const stream = fakeBody([PDF]);
	const http = createHttpPort(async () =>
		fakeResponse({
			headers: { 'content-length': String(64 * 1024 * 1024 + 1) },
			body: stream.body,
		}),
	);

	await rejectWith(() => http(REQUEST));

	assert.equal(stream.state.reads, 0, 'no body chunk is read after the declared bound is exceeded');
	assert.equal(stream.state.cancelled, 1, 'the stream is cancelled');
	assert.equal(stream.state.released, 1, 'the reader lock is released');
});

test('S1: a streamed answer over 64 MiB without a usable length is cut off and its reader is cancelled', async () => {
	for (const headers of [{}, { 'content-length': '10' }]) {
		const piece = new Uint8Array(1024 * 1024);
		piece.set(encoder.encode('%PDF-1.7\nBODY-MARKER'));

		const chunks = new Array(65).fill(piece);
		const stream = fakeBody(chunks);
		const http = createHttpPort(async () => fakeResponse({ headers, body: stream.body }));

		await rejectWith(() => http(REQUEST));

		assert.equal(stream.state.reads, 65, 'reading stops on the first chunk past the bound');
		assert.equal(stream.state.cancelled, 1, 'the stream is cancelled at the bound');
		assert.equal(stream.state.released, 1, 'the reader lock is released');
	}
});

test('S1: an error response keeps only a small prefix and cancels the rest of its body', async () => {
	const prefix = 'engine failure '.repeat(20);
	const tail = 'TAIL-BODY-MARKER '.repeat(200);
	const chunks = [encoder.encode(prefix), ...Array.from({ length: 20 }, () => encoder.encode(tail))];
	const stream = fakeBody(chunks);
	const http = createHttpPort(async () =>
		fakeResponse({
			status: 500,
			headers: { 'Gotenberg-Trace': 'trace-keep' },
			body: stream.body,
		}),
	);

	const answer = await http(REQUEST);

	assert.equal(answer.ok, false);
	assert.equal(answer.status, 500);
	assert.equal(answer.traceId, 'trace-keep');
	assert.equal(answer.bytes.length, 0);
	assert.equal(answer.message, prefix.slice(0, 200));
	assert.ok(answer.message.length <= 200, 'the error message stays bounded');
	assert.ok(stream.state.reads <= 2, 'reading stops near the small error prefix bound');
	assert.equal(stream.state.cancelled, 1, 'the rest of the error body is cancelled');
	assert.equal(stream.state.released, 1, 'the reader lock is released');
});

test('S1: a short error response is still reported in full with its trace id', async () => {
	const text = encoder.encode('invalid form data');
	const stream = fakeBody([text]);
	const http = createHttpPort(async () =>
		fakeResponse({
			status: 422,
			headers: { 'gotenberg-trace': 'trace-422' },
			body: stream.body,
		}),
	);

	const answer = await http(REQUEST);

	assert.equal(answer.ok, false);
	assert.equal(answer.status, 422);
	assert.equal(answer.traceId, 'trace-422');
	assert.equal(answer.message, 'invalid form data');
	assert.equal(stream.state.reads, 1);
	assert.equal(stream.state.cancelled, 0);
	assert.equal(stream.state.released, 1);
});

test('S1: a bodyless response is empty and never calls the buffering methods', async () => {
	let bufferReads = 0;
	const ok = createHttpPort(async () => ({
		...fakeResponse({ body: null }),
		arrayBuffer: async () => {
			bufferReads += 1;
			return PDF;
		},
	}));
	const success = await ok(REQUEST);

	assert.equal(success.ok, true);
	assert.deepEqual([...success.bytes], []);
	assert.equal(bufferReads, 0, 'no body means empty without arrayBuffer()');

	let textReads = 0;
	const failed = createHttpPort(async () => ({
		...fakeResponse({ status: 400, body: null }),
		text: async () => {
			textReads += 1;
			return 'x'.repeat(1000);
		},
	}));
	const failure = await failed(REQUEST);

	assert.equal(failure.ok, false);
	assert.equal(failure.message, '');
	assert.equal(failure.bytes.length, 0);
	assert.equal(textReads, 0, 'no body means empty without text()');
});

test('S1: a transport error from fetch is propagated unchanged', async () => {
	const timeout = Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' });
	const http = createHttpPort(async () => {
		throw timeout;
	});

	await assert.rejects(() => http(REQUEST), (error) => error === timeout);
});
