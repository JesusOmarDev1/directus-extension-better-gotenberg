import { suggestedFilename } from '../interface/actions.ts';

export type CollectionDocumentOutput = 'merged' | 'zip';

export type CollectionApiClient = {
	get(url: string, config?: Record<string, unknown>): Promise<{ data: unknown; headers?: Record<string, string> }>;
};

/** Builds the authenticated collection endpoint URL for the selected records. */
export function collectionDocumentUrl(
	collection: string,
	ids: readonly (string | number)[],
	output: CollectionDocumentOutput,
): string {
	const selection = ids.map((id) => encodeURIComponent(String(id))).join(',');
	const query = `id=${selection}&output=${encodeURIComponent(output)}`;

	return `/pdf-studio/document/${encodeURIComponent(collection)}?${query}`;
}

/** Requests a batch document as a Blob and keeps the server-provided filename. */
export async function requestCollectionDocument(
	api: CollectionApiClient,
	input: { collection: string; ids: readonly (string | number)[]; output: CollectionDocumentOutput },
): Promise<{ blob: Blob; filename: string }> {
	const url = collectionDocumentUrl(input.collection, input.ids, input.output);
	const response = await api.get(url, { responseType: 'blob' });

	if (!(response.data instanceof Blob)) {
		throw new Error('The document response is not a Blob.');
	}

	return {
		blob: response.data,
		filename: suggestedFilename(response.headers?.['content-disposition'] ?? null),
	};
}

/** Gives the browser a native download for an object URL and releases it afterwards. */
export function triggerDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');

	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
