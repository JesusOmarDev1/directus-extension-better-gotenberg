import { t } from '../shared/i18n/index.ts';

/**
 * The collection-level template assignment (S1).
 *
 * `directus_collections.pdf_studio_template` stores one template id per collection and
 * the admin selector below is the only interface that edits it. The logic lives here,
 * away from the Vue component, so the listing, the labels and the value shape are
 * proven by tests without booting Studio.
 */

/** The interface id the schema assigns to the assignment field. */
export const INTERFACE_ID = 'pdf-studio-collection-template';

/** One readable template the administrator can assign to a collection. */
export type CollectionTemplateRow = { id: number; name: string | null };

/** The part of the host API client this module reads. */
export type TemplateListClient = {
	get(url: string, config?: Record<string, unknown>): Promise<{ data: unknown }>;
};

/** Templates per request; every page is followed, so the selector never cuts the list short. */
const PAGE_SIZE = 100;

/** The localized label of one template: its name, or `Template {id}` when it has none. */
export function templateOptionLabel(row: CollectionTemplateRow, locale: unknown): string {
	const name = row.name?.trim() ?? '';

	return name === '' ? t(locale, 'interface.template_option', { id: row.id }) : name;
}

/** The `v-select` items: numeric ids, so the saved value stays an integer. */
export function templateOptions(
	rows: readonly CollectionTemplateRow[],
	locale: unknown,
): { text: string; value: number }[] {
	return rows.map((row) => ({ text: templateOptionLabel(row, locale), value: row.id }));
}

/** A stored assignment as the schema holds it: a positive integer id, or null for none. */
export function normalizeTemplateValue(value: unknown): number | null {
	if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : null;
	if (typeof value !== 'string') return null;

	const trimmed = value.trim();

	if (!/^\d+$/.test(trimmed)) return null;

	const parsed = Number(trimmed);

	return parsed > 0 ? parsed : null;
}

/**
 * Every readable template, read page by page.
 *
 * Templates are not bound to a collection: an administrator assigns any readable
 * template to each collection. A first-page cutoff would silently hide templates on an
 * instance that has more than one page of them, and a partial list would offer an
 * incomplete choice. A list that cannot be read at all fails instead of looking like an
 * instance without templates.
 */
export async function fetchCollectionTemplates(
	api: TemplateListClient,
	pageSize: number = PAGE_SIZE,
): Promise<CollectionTemplateRow[]> {
	const rows: CollectionTemplateRow[] = [];
	let offset = 0;

	for (;;) {
		const response = await api.get('/items/pdf_templates', {
			params: {
				fields: ['id', 'name'],
				limit: pageSize,
				offset,
				meta: 'filter_count',
			},
		});
		const result = response?.data as { data?: unknown; meta?: { filter_count?: number | null } } | null;

		if (!result || !Array.isArray(result.data)) throw new Error('The readable PDF Studio templates could not be listed.');

		for (const row of result.data) {
			const entry = (row ?? {}) as { id?: unknown; name?: unknown };
			const id = normalizeTemplateValue(entry.id);

			if (id === null) continue;

			rows.push({ id, name: typeof entry.name === 'string' ? entry.name : null });
		}

		const total = typeof result.meta?.filter_count === 'number' ? result.meta.filter_count : null;

		if (result.data.length < pageSize) break;
		if (total !== null && offset + result.data.length >= total) break;

		offset += pageSize;
	}

	return rows;
}
