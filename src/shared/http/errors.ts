/**
 * Reads the localized diagnostic out of a failed Directus API response (S22).
 *
 * The same failure reaches the app extension in different shapes depending on the
 * request: a parsed JSON object for a normal request, a JSON string when a client
 * decoded the body itself, and a Blob when a failed download was requested as a Blob.
 * This helper accepts every shape (including a bare error body) asynchronously and
 * returns `null` for anything that does not carry `errors[0].message`, so a network
 * or non-JSON failure falls back to the caller's localized generic message.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlobLike(value: unknown): value is Blob {
	return typeof Blob !== 'undefined' && value instanceof Blob;
}

/** The HTTP status of a failed API call, when the client exposed one. */
export function apiFailureStatus(error: unknown): number | null {
	if (!isRecord(error)) return null;

	const response = isRecord(error.response) ? error.response : null;
	const status = response?.status ?? error.status;

	return typeof status === 'number' && Number.isFinite(status) ? status : null;
}

/** The response body carried by the error, whether wrapped or passed directly. */
function responseBody(error: unknown): unknown {
	if (isRecord(error)) {
		if (isRecord(error.response) && 'data' in error.response) return error.response.data;
		if ('errors' in error) return error;
		if ('data' in error) return error.data;
	}

	return error;
}

async function parseBody(body: unknown): Promise<unknown> {
	if (isBlobLike(body)) {
		try {
			return JSON.parse(await body.text());
		} catch {
			return null;
		}
	}

	if (typeof body === 'string') {
		try {
			return JSON.parse(body);
		} catch {
			return null;
		}
	}

	return body;
}

/** The first error entry of a failed API call, or `null` for a network or non-JSON failure. */
export async function extractApiErrorBody(error: unknown): Promise<Record<string, unknown> | null> {
	const parsed = await parseBody(responseBody(error));
	const first = isRecord(parsed) && Array.isArray(parsed.errors) ? parsed.errors[0] : null;

	return isRecord(first) ? first : null;
}

/** Extracts `errors[0].message` from one response body (object, JSON string or Blob). */
export async function extractErrorMessageFromBody(body: unknown): Promise<string | null> {
	const parsed = await parseBody(body);

	if (!isRecord(parsed) || !Array.isArray(parsed.errors)) return null;

	const first = parsed.errors[0];

	if (!isRecord(first) || typeof first.message !== 'string') return null;

	const message = first.message.trim();

	return message === '' ? null : message;
}

/** Extracts the server's localized message from a failed API call, or `null`. */
export async function extractApiErrorMessage(error: unknown): Promise<string | null> {
	return extractErrorMessageFromBody(responseBody(error));
}
