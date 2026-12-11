import type { HttpResponse, HttpPort } from './gotenberg.ts';

/**
 * The production `HttpPort`.
 *
 * Everything the pipeline needs from a request is expressed in `HttpResponse`, so the
 * port is pure data and the test doubles never touch the network. This adapter is the
 * only place a socket is opened, and it deliberately never throws on a non-2xx
 * answer: the status, the trace id and a short engine message are the pipeline's
 * input for its own diagnostics.
 */

type FetchResponse = {
	ok: boolean;
	status: number;
	headers: { get(name: string): string | null };
	arrayBuffer(): Promise<ArrayBuffer>;
	text(): Promise<string>;
};

export type FetchLike = (
	input: string,
	init: { method: string; body: FormData; signal: AbortSignal },
) => Promise<FetchResponse>;

/** The engine message kept in a diagnostic, so a large HTML error page is not copied. */
const MAX_MESSAGE = 200;

export function createHttpPort(fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike): HttpPort {
	return async ({ url, form, signal }): Promise<HttpResponse> => {
		const response = await fetchImpl(url, { method: 'POST', body: form, signal });
		const traceId = response.headers.get('Gotenberg-Trace') ?? response.headers.get('gotenberg-trace');

		if (!response.ok) {
			const text = await response.text();

			return {
				status: response.status,
				ok: false,
				traceId,
				bytes: new Uint8Array(0),
				message: text.slice(0, MAX_MESSAGE),
			};
		}

		return {
			status: response.status,
			ok: true,
			traceId,
			bytes: new Uint8Array(await response.arrayBuffer()),
			message: '',
		};
	};
}
