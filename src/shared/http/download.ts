import { resolveLocale } from '../i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from './errors.ts';

/**
 * The one authenticated download the item interface and the collection sidebar share:
 * the request, its failure, the attachment filename and the browser download.
 */

export type ApiResponse = { data: unknown; headers?: Record<string, string> };
export type ApiClient = {
	get(url: string, config?: Record<string, unknown>): Promise<ApiResponse>;
};

/** A failed request; each caller turns it into its own error. */
export class DownloadError extends Error {
	readonly status: number | null;
	readonly serverMessage: string | null;

	constructor(status: number | null, serverMessage: string | null, cause: unknown) {
		super('download failed', { cause });
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

/** Requests a generated document as a Blob through the host's authenticated client (S3). */
export async function requestDownload(
	api: ApiClient,
	url: string,
	options: {
		/** The resolved UI locale, sent as `Directus-Locale` (S22). */
		locale?: string | null;
		/** Cancels the request, which also stops the server's work (S18). */
		signal?: AbortSignal;
	},
): Promise<ApiResponse> {
	const locale = resolveLocale(options.locale);

	try {
		return await api.get(url, {
			responseType: 'blob',
			headers: { 'Directus-Locale': locale },
			...(options.signal && { signal: options.signal }),
		});
	} catch (cause) {
		throw new DownloadError(apiFailureStatus(cause), await extractApiErrorMessage(cause), cause);
	}
}

/** Whether the server ran every optimizer pass because the stored ones could not be read. */
export function passesUnreadable(response: ApiResponse): boolean {
	return response.headers?.['x-pdf-studio-warning'] === 'optimize-passes-unreadable';
}

export function suggestedFilename(disposition: string | null): string {
	if (!disposition) return 'document.pdf';

	const extended = disposition.match(/filename\*\s*=\s*([^;]+)/i)?.[1]?.trim();
	let name: string | undefined;

	if (extended) {
		const encoded = extended.replace(/^"|"$/g, '').match(/^UTF-8'[^']*'(.*)$/i)?.[1];
		if (encoded) {
			try { name = decodeURIComponent(encoded); } catch { name = undefined; }
		}
	}

	if (!name) name = disposition.match(/filename\s*=\s*"?([^";]+)"?/i)?.[1]?.trim();
	if (!name || /[\\/\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..') return 'document.pdf';

	return name;
}

/** Gives the browser a native download for a URL. */
export function clickDownload(url: string, filename: string): void {
	const link = document.createElement('a');

	link.href = url;
	link.download = filename;
	// Never attached: the phone sidebar drawer's focus trap cancels clicks on links outside it.
	link.click();
}

/** Downloads a Blob and releases its object URL afterwards. */
export function triggerDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);

	clickDownload(url, filename);
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
