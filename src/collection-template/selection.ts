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
 * Theme names per template id, for the picker's captions only. It is a separate read so
 * a role that may not read themes keeps the list and the selection.
 */
export async function fetchTemplateThemes(api: TemplateListClient): Promise<Map<number, string>> {
	const themes = new Map<number, string>();

	try {
		const response = await api.get('/items/pdf_templates', { params: { fields: ['id', 'theme.name'], limit: -1 } });
		const rows = (response?.data as { data?: unknown } | null)?.data;

		for (const row of Array.isArray(rows) ? rows : []) {
			const entry = (row ?? {}) as { id?: unknown; theme?: { name?: unknown } | null };
			const id = normalizeTemplateValue(entry.id);

			if (id !== null) themes.set(id, typeof entry.theme?.name === 'string' ? entry.theme.name : '');
		}
	} catch {
		// Captions are optional.
	}

	return themes;
}

/** The templates whose label contains the search text, whatever its case. */
export function filterTemplates(
	options: readonly { text: string; value: number }[],
	query: string,
): { text: string; value: number }[] {
	const needle = query.trim().toLocaleLowerCase();

	return options.filter((option) => option.text.toLocaleLowerCase().includes(needle));
}

/**
 * Every readable template, read page by page.
 *
 * Templates are not bound to a collection: an administrator assigns any readable
 * template to each collection. A first-page cutoff would silently hide templates on an
 * instance that has more than one page of them, and a partial list would offer an
 * incomplete choice. A list that cannot be read at all fails instead of looking like an
 * instance without templates.
 *
 * A known `filter_count` decides whether more pages remain even when the host caps a
 * page below the requested limit, so the next offset advances by the rows actually
 * returned. An empty page, or one that brings no new template id, ends the walk
 * instead of repeating the same page forever.
 */
export async function fetchCollectionTemplates(
	api: TemplateListClient,
	pageSize: number = PAGE_SIZE,
): Promise<CollectionTemplateRow[]> {
	const rows: CollectionTemplateRow[] = [];
	const seenIds = new Set<number>();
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
		if (result.data.length === 0) break;

		let added = 0;

		for (const row of result.data) {
			const entry = (row ?? {}) as { id?: unknown; name?: unknown };
			const id = normalizeTemplateValue(entry.id);

			if (id === null || seenIds.has(id)) continue;

			seenIds.add(id);
			rows.push({ id, name: typeof entry.name === 'string' ? entry.name : null });
			added += 1;
		}

		if (added === 0) break;

		const received = result.data.length;
		const rawTotal = result.meta?.filter_count;
		const total = typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? rawTotal : null;

		if (total !== null) {
			if (offset + received >= total) break;
		} else if (received < pageSize) {
			break;
		}

		offset += received;
	}

	return rows;
}
