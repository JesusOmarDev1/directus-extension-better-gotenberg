import { createAccountableDataPort, loadSettingsAsSystem } from '../generate/accountable.ts';
import type { DataPort } from '../generate/types.ts';

/**
 * The `DataPort` the endpoint hands to the shared pipeline.
 *
 * The accountability rule lives once, in `../generate/accountable.ts`: exactly two
 * reads are privileged configuration — `pdf_settings`, administrator-owned operational
 * configuration (S3), and the collection's template assignment key
 * (`directus_collections.meta.pdf_studio_template`, S2), which returns the assigned
 * template id alone. Every other read (records, templates, themes, related items)
 * carries the accountability Directus resolved for the request, so a record, template
 * or theme that is not readable is refused instead of silently rendered. See that
 * module for the full reasoning, including the observed failures that motivated the
 * split.
 *
 * This wrapper only exists to keep the endpoint's import surface local.
 */
export type DataContextLike = {
	services: unknown;
	database: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
};

export function endpointDataPort(context: DataContextLike, accountability: unknown): DataPort {
	return createAccountableDataPort(context, accountability);
}

export { loadSettingsAsSystem };
