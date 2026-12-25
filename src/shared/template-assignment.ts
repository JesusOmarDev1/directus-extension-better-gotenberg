/**
 * The collection's template assignment as Directus's native `collection-item-dropdown`
 * stores it: `{ key, collection }` in a json field of `directus_collections`.
 */

export const COLLECTION_TEMPLATE_FIELD = 'pdf_studio_template_ref';
/** The integer column earlier releases wrote. Its values are moved to the field above and it is never dropped. */
export const LEGACY_COLLECTION_TEMPLATE_FIELD = 'pdf_studio_template';

const TEMPLATES = 'pdf_templates';

/** A positive integer template id from a number or its decimal string; null for anything else. */
export function normalizeTemplateId(value: unknown): number | null {
	if (value === null || value === undefined || value === '') return null;

	const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;

	return Number.isInteger(number) && number > 0 ? number : null;
}

/** The assigned template id, or null ("not assigned") when the stored value is absent or malformed. */
export function templateAssignmentId(value: unknown): number | null {
	let stored = value;

	if (typeof stored === 'string') {
		try {
			stored = JSON.parse(stored);
		} catch {
			return null;
		}
	}

	if (stored === null || typeof stored !== 'object') return null;

	const { key, collection } = stored as { key?: unknown; collection?: unknown };

	return collection === TEMPLATES ? normalizeTemplateId(key) : null;
}

/**
 * The template a collection's metadata assigns. The earlier integer counts only while the
 * new value is empty, so an assignment the startup migration could not move keeps working.
 * The hook clears it whenever the new field is saved, so emptying the field unassigns.
 */
export function collectionTemplateId(meta: unknown): number | null {
	if (meta === null || typeof meta !== 'object') return null;

	const config = meta as Record<string, unknown>;
	const current = config[COLLECTION_TEMPLATE_FIELD];

	return current === null || current === undefined
		? normalizeTemplateId(config[LEGACY_COLLECTION_TEMPLATE_FIELD])
		: templateAssignmentId(current);
}

export function templateAssignmentValue(id: number): { key: number; collection: string } {
	return { key: id, collection: TEMPLATES };
}
