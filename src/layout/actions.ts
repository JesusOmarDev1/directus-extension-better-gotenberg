import { resolveLocale } from '../shared/i18n/index.ts';
import { apiFailureStatus, extractApiErrorMessage } from '../shared/http/errors.ts';
import { MAX_BATCH_RECORDS } from '../shared/limits.ts';
import { fetchAllTemplatePages, suggestedFilename } from '../interface/actions.ts';
import type { TemplateRow } from '../interface/actions.ts';

export type CollectionDocumentOutput = 'merged' | 'zip';

export type CollectionApiClient = {
	get(url: string, config?: Record<string, unknown>): Promise<{ data: unknown; headers?: Record<string, string> }>;
};

/** Builds the authenticated collection endpoint URL for the selected records. */
export function collectionDocumentUrl(
	collection: string,
	ids: readonly (string | number)[],
	output: CollectionDocumentOutput,
	templateId?: string | number | null,
): string {
	const selection = ids.map((id) => encodeURIComponent(String(id))).join(',');
	let query = `id=${selection}&output=${encodeURIComponent(output)}`;
	const template = templateId === null || templateId === undefined ? '' : String(templateId).trim();

	if (template !== '') query += `&template=${encodeURIComponent(template)}`;

	return `/pdf-studio/document/${encodeURIComponent(collection)}?${query}`;
}

/** The template option the sidebar opens with: the only template, or a still-readable choice. */
export function collectionTemplateSelection(
	rows: readonly Pick<TemplateRow, 'id'>[],
	selectedId: string | number | null | undefined,
): string {
	if (rows.length === 1) return String(rows[0]!.id);
	if (rows.length === 0) return '';

	const normalized = selectedId === null || selectedId === undefined ? '' : String(selectedId);

	return rows.some((row) => String(row.id) === normalized) ? normalized : '';
}

/** Whether a selection is above the hard batch ceiling (S23). */
export function exceedsBatchCeiling(count: number, ceiling = MAX_BATCH_RECORDS): boolean {
	return count > ceiling;
}

function isTemplateRow(value: unknown): value is TemplateRow {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;

	const row = value as Record<string, unknown>;

	return (typeof row.id === 'string' || typeof row.id === 'number') && typeof row.collection === 'string';
}

/** Fetches the readable templates for one collection, paginated and filtered client-side (S21). */
export async function fetchCollectionTemplates(api: CollectionApiClient, collection: string): Promise<TemplateRow[]> {
	return fetchAllTemplatePages(async (offset, limit) => {
		const response = await api.get('/items/pdf_templates', { params: {
			filter: { collection: { _eq: collection } },
			fields: ['id', 'name', 'collection'], limit, offset, meta: 'filter_count',
		} });
		const result = response.data as { data?: unknown; meta?: { filter_count?: number | null } };
		if (!Array.isArray(result?.data)) throw new Error('The readable PDF templates could not be listed.');

		const rows = result.data
			.filter((row): row is TemplateRow => isTemplateRow(row) && row.collection === collection)
			.map((row) => ({ id: row.id, name: typeof row.name === 'string' ? row.name : null, collection: row.collection }));

		return { data: rows, totalCount: result?.meta?.filter_count };
	}, 100, 100);
}

/** A failed collection document request, keeping both the status and the localized cause (S22). */
export class CollectionDocumentError extends Error {
	readonly status: number | null;
	readonly serverMessage: string | null;

	constructor(status: number | null, serverMessage: string | null) {
		super(serverMessage ?? 'The collection document could not be generated.');
		this.name = 'CollectionDocumentError';
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

/** Requests a batch document as a Blob and keeps the server-provided filename. */
export async function requestCollectionDocument(
	api: CollectionApiClient,
	input: {
		collection: string;
		ids: readonly (string | number)[];
		output: CollectionDocumentOutput;
		templateId?: string | number | null;
		locale?: string | null;
	},
): Promise<{ blob: Blob; filename: string }> {
	const url = collectionDocumentUrl(input.collection, input.ids, input.output, input.templateId);
	const locale = resolveLocale(input.locale);
	let response: { data: unknown; headers?: Record<string, string> };

	try {
		response = await api.get(url, {
			responseType: 'blob',
			headers: { 'Directus-Locale': locale },
		});
	} catch (cause) {
		throw new CollectionDocumentError(apiFailureStatus(cause), await extractApiErrorMessage(cause));
	}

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
