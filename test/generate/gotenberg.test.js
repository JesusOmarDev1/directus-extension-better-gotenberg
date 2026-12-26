import test from 'node:test';
import assert from 'node:assert/strict';

import { convertHtml, mergePdfs, requestTimeoutMs, resolveBaseUrl } from '../../src/generate/gotenberg.ts';
import { createHttpPort } from '../../src/generate/http.ts';
import { loadFonts } from '../../src/generate/fonts.ts';
import { encoder, fakeFontTree, fakeHttp, filenames, partText, pdfBytes, inLocale } from './support.js';

const PARTS = {
	html: '<!DOCTYPE html>\n<html>\n<head>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n',
	assets: [
		{ name: 'template.css', contentType: 'text/css', text: 'p{}' },
		{ name: 'theme.css', contentType: 'text/css', text: ':root{}' },
	],
};

function convert(http, overrides = {}) {
	return convertHtml({ http, baseUrl: 'http://gotenberg:3000', timeoutMs: 30000, html: PARTS.html, assets: PARTS.assets, ...overrides });
}

function thrown(run) {
	try {
		run();
	} catch (error) {
		return error;
	}

	assert.fail('the call was expected to fail');
}

async function rejection(run) {
	try {
		await run();
	} catch (error) {
		return error;
	}

	assert.fail('the run was expected to fail');
}

test('S4: the engine URL is what pdf_settings holds, normalized and validated', () => {
	assert.equal(resolveBaseUrl('http://gotenberg:3000'), 'http://gotenberg:3000');
	assert.equal(resolveBaseUrl('http://gotenberg:3000/'), 'http://gotenberg:3000');
	assert.equal(resolveBaseUrl(' https://g.example/ '), 'https://g.example');

	for (const invalid of [null, undefined, '', '   ', 'gotenberg:3000', 'ftp://g.example', 'javascript:alert(1)']) {
		assert.throws(() => resolveBaseUrl(invalid), (error) => {
			assert.equal(error.code, 'PDF_STUDIO_INVALID_CONFIGURATION');
			assert.match(error.message, /gotenberg_url/);
			return true;
		});
	}
});

test('S4: the timeout comes from pdf_settings with a documented default', () => {
	assert.equal(requestTimeoutMs(45), 45000);
	assert.equal(requestTimeoutMs(1), 1000);
	assert.equal(requestTimeoutMs(null), 30000);
	assert.equal(requestTimeoutMs(undefined), 30000);
	assert.equal(requestTimeoutMs(0), 30000);
	assert.equal(requestTimeoutMs(-5), 30000);
});

test('S14: the engine URL diagnostics follow the requester locale', () => {
	// The three refusals of the same field: empty, not absolute, wrong scheme.
	const cases = [
		{
			invalid: '',
			english: /^pdf_settings\.gotenberg_url is empty\. Set the base URL of the Gotenberg service, for example http:\/\/gotenberg:3000\.$/,
			spanish: /pdf_settings\.gotenberg_url está vacío\. Define la URL base del servicio de Gotenberg, por ejemplo http:\/\/gotenberg:3000\./,
		},
		{
			invalid: 'http://',
			english: /^pdf_settings\.gotenberg_url is not an absolute URL: "http:\/\/".$/,
			spanish: /pdf_settings\.gotenberg_url no es una URL absoluta: "http:\/\/"/,
		},
		{
			invalid: 'ftp://g.example',
			english: /^pdf_settings\.gotenberg_url must use http or https, not "ftp:"\.$/,
			spanish: /pdf_settings\.gotenberg_url debe usar http o https, no "ftp:"/,
		},
	];

	for (const { invalid, english, spanish } of cases) {
		const plain = thrown(() => resolveBaseUrl(invalid));
		const mexican = inLocale(thrown(() => resolveBaseUrl(invalid)), 'es-MX');
		const unknown = inLocale(thrown(() => resolveBaseUrl(invalid)), 'fr-FR');

		assert.equal(plain.code, 'PDF_STUDIO_INVALID_CONFIGURATION', String(invalid));
		assert.match(plain.message, english, String(invalid));
		assert.equal(mexican.code, plain.code, `${invalid}: the code never changes with the locale`);
		assert.match(mexican.message, spanish, String(invalid));
		assert.doesNotMatch(mexican.message, english, `${invalid}: the Spanish message is not the English one`);
		assert.equal(unknown.message, plain.message, `${invalid}: an unsupported locale falls back to en-US`);
	}
});

test('S14: an engine failure follows the requester locale and keeps the engine detail', async () => {
	const answer = { status: 422, ok: false, traceId: 'trace-abc123', bytes: new Uint8Array(), message: 'invalid form data' };
	const respond = () => answer;

	const english = await rejection(() => convert(fakeHttp(respond).http, { label: 'record 1' }));
	const spanish = inLocale(await rejection(() => convert(fakeHttp(respond).http, { label: 'record 1' })), 'es-MX');
	const unknown = inLocale(await rejection(() => convert(fakeHttp(respond).http, { label: 'record 1' })), 'zh-CN');

	assert.equal(english.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.match(english.message, /^Gotenberg rejected record 1: status 422\. invalid form data\. \(trace id: trace-abc123\)$/);
	assert.equal(spanish.code, english.code, 'the code never changes with the locale');
	assert.match(spanish.message, /^PDF Studio no pudo completar la conversión: /, 'the frame is in Spanish');
	assert.match(spanish.message, /status 422/, 'the engine status is quoted as it arrived');
	assert.match(spanish.message, /invalid form data/, 'the engine text is quoted as it arrived');
	assert.match(spanish.message, /trace id: trace-abc123/, 'the trace id survives the translation');
	assert.doesNotMatch(spanish.message, /<!DOCTYPE html>/);
	assert.equal(unknown.message, english.message, 'an unsupported locale falls back to en-US');
});

test('S14: a timed out conversion is reported in the requester locale', async () => {
	const { http } = fakeHttp(() => Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }));

	const english = await rejection(() => convert(http, { timeoutMs: 45000, label: 'record 1' }));
	const spanish = inLocale(await rejection(() => convert(http, { timeoutMs: 45000, label: 'record 1' })), 'es-MX');

	assert.equal(english.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
	assert.match(english.message, /^Gotenberg did not answer within 45 seconds while converting record 1\./);
	assert.equal(spanish.code, english.code);
	assert.match(spanish.message, /^Gotenberg no respondió en 45 segundos al convertir record 1\./);
});

test('S4: html conversion is a multipart POST to the chromium endpoint with index.html and its CSS', async () => {
	const { calls, http } = fakeHttp();

	const bytes = await convert(http);

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, 'http://gotenberg:3000/forms/chromium/convert/html');
	assert.deepEqual(filenames(calls[0].parts), ['index.html', '', 'template.css', 'theme.css']);
	assert.equal(partText(calls[0].parts[1]), 'true', 'CSS page-size preference is enabled');
	assert.ok(
		calls[0].parts.filter((part) => part.filename !== '').every((part) => part.name === 'files'),
		'every file is sent under the files form field',
	);
	assert.deepEqual(
		calls[0].parts.filter((part) => part.filename !== '').map((part) => part.type),
		['text/html', 'text/css', 'text/css'],
	);
	assert.equal(partText(calls[0].parts[0]), PARTS.html);
	assert.equal(partText(calls[0].parts[2]), 'p{}');
	assert.ok(calls[0].signal instanceof AbortSignal, 'the request carries the timeout signal');
	assert.deepEqual([...bytes], [...pdfBytes('out')]);
});

test('S1: merging uses the PDF pipe merge stage and preserves ordered filenames', async () => {
	const { calls, http } = fakeHttp();

	const first = { name: '0001.pdf', bytes: pdfBytes('one') };
	const second = { name: '0002.pdf', bytes: pdfBytes('two') };

	const bytes = await mergePdfs({ http, baseUrl: 'http://gotenberg:3000', timeoutMs: 30000, files: [first, second] });

	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, 'http://gotenberg:3000/forms/pdf/pipe');
	assert.deepEqual(filenames(calls[0].parts).filter(Boolean), ['0001.pdf', '0002.pdf']);
	assert.deepEqual(calls[0].parts.filter((part) => part.name === 'stages').map(partText), ['[{"op":"merge"}]']);
	assert.ok(calls[0].parts.filter((part) => part.filename !== '').every((part) => part.name === 'files' && part.type === 'application/pdf'));
	assert.deepEqual([...calls[0].parts[0].bytes], [...first.bytes]);
	assert.deepEqual([...bytes], [...pdfBytes('out')]);
});

test('S4: an engine failure reports the status, the trace id and nothing of the payload', async () => {
	const { http } = fakeHttp(() => ({ status: 422, ok: false, traceId: 'trace-abc123', bytes: new Uint8Array(), message: 'invalid form data' }));

	await assert.rejects(() => convert(http, { label: 'record 1' }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.match(error.message, /status 422/);
		assert.match(error.message, /trace id: trace-abc123/);
		assert.match(error.message, /record 1/);
		assert.match(error.message, /invalid form data/);
		assert.doesNotMatch(error.message, /<!DOCTYPE html>/);
		assert.doesNotMatch(error.message, /--form/);
		return true;
	});
});

test('S4: a 200 answer that is not a PDF fails instead of being delivered', async () => {
	const { http } = fakeHttp(() => ({ status: 200, ok: true, bytes: encoder.encode('<html>oops</html>') }));

	await assert.rejects(() => convert(http), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.match(error.message, /not a PDF/);
		return true;
	});
});

test('S4: a timed out conversion is reported as a timeout, not as a template error', async () => {
	for (const name of ['AbortError', 'TimeoutError']) {
		const { http } = fakeHttp(() => Object.assign(new Error('The operation was aborted'), { name }));

		await assert.rejects(() => convert(http, { timeoutMs: 45000 }), (error) => {
			assert.equal(error.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
			assert.match(error.message, /45 seconds/);
			return true;
		});
	}
});

test('S4: an unreachable engine reports the cause without the request body', async () => {
	const { http } = fakeHttp(() => new Error('connect ECONNREFUSED 127.0.0.1:3000'));

	await assert.rejects(() => convert(http), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.doesNotMatch(error.message, /ECONNREFUSED/);
		assert.match(error.name, /ECONNREFUSED/);
		assert.doesNotMatch(error.message, /index\.html/);
		return true;
	});
});

test('S4: the merge stage is reported with its own label', async () => {
	const { http } = fakeHttp(() => ({ status: 500, ok: false, traceId: null, bytes: new Uint8Array(), message: 'unavailable' }));

	await assert.rejects(
		() => mergePdfs({ http, baseUrl: 'http://gotenberg:3000', timeoutMs: 30000, files: [{ name: '0001.pdf', bytes: pdfBytes() }] }),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
			assert.match(error.message, /merge/);
			return true;
		},
	);
});

test('S13: font binaries are sent as their own parts, after the stylesheets', async () => {
	const fonts = await loadFonts(fakeFontTree({ inter: ['inter-variable.ttf'] }));
	const { calls, http } = fakeHttp();

	await convert(http, { fonts });

	assert.deepEqual(filenames(calls[0].parts), ['index.html', '', 'template.css', 'theme.css', 'inter-variable.ttf']);

	const font = calls[0].parts.at(-1);

	assert.equal(font.name, 'files', 'a font travels under the same form field');
	assert.equal(font.type, 'font/ttf');
	assert.deepEqual([...font.bytes], [...fonts[0].bytes], 'the bytes are sent exactly');
});

test('S34: a conversion carries a stages field only when the caller supplies one', async () => {
	const withoutStages = fakeHttp();

	await convert(withoutStages.http);

	assert.equal(
		withoutStages.calls[0].parts.some((part) => part.name === 'stages'),
		false,
		'a conversion with no settings stages keeps today\'s request shape',
	);

	const withStages = fakeHttp();
	const stages = JSON.stringify([{ op: 'convert-colors', target: 'gray' }]);

	await convert(withStages.http, { stages });

	assert.deepEqual(withStages.calls[0].parts.filter((part) => part.name === 'stages').map(partText), [stages]);
	assert.deepEqual(filenames(withStages.calls[0].parts).filter(Boolean), ['index.html', 'template.css', 'theme.css']);
});

test('S34: mergePdfs sends the full stage list it is given', async () => {
	const { calls, http } = fakeHttp();
	const stages = JSON.stringify([
		{ op: 'merge' },
		{ op: 'convert-colors', target: 'gray' },
		{ op: 'optimize', objectStreams: true, dedup: true, recompressImages: true, compressStreams: true, subsetFonts: true },
	]);

	await mergePdfs({
		http,
		baseUrl: 'http://gotenberg:3000',
		timeoutMs: 30000,
		files: [{ name: '0001.pdf', bytes: pdfBytes('one') }],
		stages,
	});

	assert.deepEqual(calls[0].parts.filter((part) => part.name === 'stages').map(partText), [stages]);
});

test('S34: a merge stage list that is not a list of operations is refused before the fetch', async () => {
	const { calls, http } = fakeHttp();

	await assert.rejects(
		() =>
			mergePdfs({
				http,
				baseUrl: 'http://gotenberg:3000',
				timeoutMs: 30000,
				files: [{ name: '0001.pdf', bytes: pdfBytes() }],
				stages: 'not json',
			}),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_PAYLOAD_INVALID');
			assert.match(error.message, /merge stages/);
			return true;
		},
	);

	assert.deepEqual(calls, []);
});

test('S13: a font part name the engine cannot address is refused before the fetch', async () => {
	const transport = fakeHttp();

	await assert.rejects(
		() =>
			convertHtml({
				http: transport.http,
				baseUrl: 'http://gotenberg:3000',
				timeoutMs: 30000,
				html: '<!DOCTYPE html><html><body><p>x</p></body></html>',
				assets: [],
				fonts: [{ name: '../escape.ttf', contentType: 'font/ttf', bytes: encoder.encode('x') }],
			}),
		(error) => {
			assert.equal(error.code, 'PDF_STUDIO_PAYLOAD_INVALID');
			assert.match(error.message, /escape\.ttf/);
			return true;
		},
	);

	assert.deepEqual(transport.calls, []);
});

test('S1: the HTTP adapter streams a valid engine PDF into the conversion result', async () => {
	const bytes = pdfBytes('streamed');
	const chunks = [bytes.subarray(0, 4), bytes.subarray(4)];
	let index = 0;
	const http = createHttpPort(async () => ({
		ok: true,
		status: 200,
		headers: { get: () => null },
		body: {
			getReader: () => ({
				async read() {
					if (index >= chunks.length) return { done: true, value: undefined };

					return { done: false, value: chunks[index++] };
				},
				async cancel() {},
				releaseLock() {},
			}),
		},
	}));

	const result = await convert(http);

	assert.deepEqual([...result], [...bytes]);
});

test('S1: an external signal reaches the engine request and cancels without becoming a timeout', async () => {
	const controller = new AbortController();
	let seen;
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});

	const http = ({ signal }) => {
		seen = signal;
		markStarted();

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('external signal was not propagated')), 50);

			signal.addEventListener(
				'abort',
				() => {
					clearTimeout(timer);
					reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
				},
				{ once: true },
			);
		});
	};

	const pending = rejection(() => convert(http, { signal: controller.signal }));

	await started;
	controller.abort();

	const error = await pending;

	assert.equal(seen.aborted, true, 'the engine request receives the caller abort signal');
	assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
	assert.doesNotMatch(error.message, /did not answer within|seconds/, 'caller cancellation is not reported as a timeout');
});

test('S1: the per-call timeout still fires with an external signal attached', async () => {
	const controller = new AbortController();
	const http = ({ signal }) =>
		new Promise((resolve, reject) => {
			signal.addEventListener(
				'abort',
				() => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })),
				{ once: true },
			);
		});

	const error = await rejection(() => convert(http, { timeoutMs: 25, signal: controller.signal }));

	assert.equal(error.code, 'PDF_STUDIO_ENGINE_TIMEOUT');
});

test('S1: merge requests honor the external signal too', async () => {
	const controller = new AbortController();
	let seen;
	let markStarted;
	const started = new Promise((resolve) => {
		markStarted = resolve;
	});
	const http = ({ signal }) => {
		seen = signal;
		markStarted();

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error('external signal was not propagated')), 50);

			signal.addEventListener(
				'abort',
				() => {
					clearTimeout(timer);
					reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
				},
				{ once: true },
			);
		});
	};

	const pending = rejection(() =>
		mergePdfs({
			http,
			baseUrl: 'http://gotenberg:3000',
			timeoutMs: 30000,
			files: [{ name: '0001.pdf', bytes: pdfBytes('one') }],
			signal: controller.signal,
		}),
	);

	await started;
	controller.abort();

	const error = await pending;

	assert.equal(seen.aborted, true);
	assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
});

test('S1: an engine answer over the 64 MiB bound becomes a neutral engine failure from the HTTP adapter', async () => {
	let reads = 0;
	let cancelled = 0;
	const http = createHttpPort(async () => ({
		ok: true,
		status: 200,
		headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(64 * 1024 * 1024 + 1) : null) },
		body: {
			getReader: () => ({
				async read() {
					reads += 1;

					return { done: false, value: encoder.encode('%PDF-1.7\nBODY-MARKER') };
				},
				async cancel() {
					cancelled += 1;
				},
				releaseLock() {},
			}),
		},
	}));

	await assert.rejects(() => convert(http), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.match(error.message, /maximum|64 MiB/i);
		assert.doesNotMatch(error.message, /BODY-MARKER/);
		return true;
	});

	assert.equal(reads, 0, 'the declared size is refused before reading the body');
	assert.equal(cancelled, 1, 'the reader is cancelled on overflow');
});

test('S30: a 429 or 503 answer is a distinct retryable failure that quotes nothing from the engine or settings', async () => {
	const baseUrl = 'http://user:SECRET@engine.internal:3000';

	for (const status of [429, 503]) {
		const answer = () => ({ status, ok: false, traceId: 'trace-busy', bytes: new Uint8Array(), message: 'queue full at /srv/engine' });
		const merge = () => mergePdfs({ http: fakeHttp(answer).http, baseUrl, timeoutMs: 1000, files: [{ name: '0001.pdf', bytes: pdfBytes('a') }] });

		for (const run of [() => convert(fakeHttp(answer).http, { baseUrl }), merge]) {
			const english = await rejection(() => run());
			const spanish = inLocale(await rejection(() => run()), 'es-MX');

			assert.equal(english.code, 'PDF_STUDIO_ENGINE_BUSY', String(status));
			assert.equal(english.message, 'The PDF generator is busy or the document took too long. No file was generated. Try again in a moment.');
			assert.equal(spanish.code, english.code);
			assert.equal(spanish.message, 'El generador de PDF está ocupado o el documento tardó demasiado. No se generó ningún archivo. Vuelve a intentarlo en unos momentos.');
			// Only the server log keeps what identifies the engine's answer.
			assert.equal(english.name, `PdfStudioError [engine:${status} trace:trace-busy]`);
		}
	}
});

test('S15: a merged answer over 64 MiB is a batch too large, not a transport failure', async () => {
	const http = createHttpPort(async () => new Response('%PDF-1.7', { headers: { 'content-length': String(64 * 1024 * 1024 + 1) } }));

	await assert.rejects(() => mergePdfs({ http, baseUrl: 'http://gotenberg:3000', timeoutMs: 30000, files: [{ name: '0001.pdf', bytes: pdfBytes() }] }), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_BATCH_TOO_LARGE');
		assert.match(error.message, /merged PDF is larger than 64 MiB/);
		return true;
	});
});

test('S16: a stored huge timeout is clamped to 3600 seconds', () => {
	assert.equal(requestTimeoutMs(2200000), 3600000);
	assert.equal(requestTimeoutMs(3600), 3600000);
});

test('S26: transport error details stay out of the message and go to the logged error name', async () => {
	const http = async () => { throw new Error('connect ECONNREFUSED 10.0.0.7:3000'); };

	await assert.rejects(() => convert(http), (error) => {
		assert.equal(error.code, 'PDF_STUDIO_ENGINE_FAILED');
		assert.match(error.message, /failed before an answer arrived/);
		assert.doesNotMatch(error.message, /ECONNREFUSED|10\.0\.0\.7/);
		assert.match(error.name, /ECONNREFUSED/);
		return true;
	});
});
