import { COLLECTION_TEMPLATE_FIELD, LEGACY_COLLECTION_TEMPLATE_FIELD } from '../shared/template-assignment.ts';
import type { FilterRegistrar } from './theme-guard.ts';

/**
 * Saving the PDF Template field, with a template or empty, retires the integer an earlier
 * release stored (S18). Without this, an assignment the startup migration could not move
 * would come back after an administrator emptied the field.
 *
 * Directus 12 emits `collections.update` with the collection's flat `meta` changes, and
 * writes what the filter returns in one statement. A save that does not carry the field
 * leaves the old value alone.
 */
export function registerCollectionTemplateGuard({ filter }: FilterRegistrar): void {
	filter('collections.update', async (payload) => {
		const meta = payload as Record<string, unknown>;

		return meta[COLLECTION_TEMPLATE_FIELD] === undefined ? meta : { ...meta, [LEGACY_COLLECTION_TEMPLATE_FIELD]: null };
	});
}
