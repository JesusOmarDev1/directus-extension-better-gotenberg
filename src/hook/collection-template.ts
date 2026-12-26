import { COLLECTION_TEMPLATE_FIELD, LEGACY_COLLECTION_TEMPLATE_FIELD, templateAssignmentId } from '../shared/template-assignment.ts';
import type { FilterRegistrar } from './theme-guard.ts';

/**
 * Saving the PDF Template field, with a template or empty, writes the same assignment to the
 * integer an earlier release reads (S18). An emptied field therefore stays unassigned, and
 * going back to that release keeps every assignment.
 *
 * Directus 12 emits `collections.update` with the collection's flat `meta` changes, and
 * writes what the filter returns in one statement. A save that does not carry the field
 * leaves the integer alone; on an install without that column Directus drops the key.
 */
export function registerCollectionTemplateGuard({ filter }: FilterRegistrar): void {
	filter('collections.update', async (payload) => {
		const meta = payload as Record<string, unknown>;

		const value = meta[COLLECTION_TEMPLATE_FIELD];

		return value === undefined ? meta : { ...meta, [LEGACY_COLLECTION_TEMPLATE_FIELD]: templateAssignmentId(value) };
	});
}
