import { createAccountableDataPort, loadSettingsAsSystem } from '../generate/accountable.ts';
import type { DataPort } from '../generate/types.ts';

/**
 * The `DataPort` the endpoint hands to the shared pipeline.
 *
 * The accountability rule lives once, in `../generate/accountable.ts`: exactly one
 * read is privileged — `pdf_settings`, administrator-owned operational configuration
 * (S3) — and every other read (records, templates, themes, related items) carries the
 * accountability Directus resolved for the request, so a record, template or theme
 * that is not readable is refused instead of silently rendered. See that module for
 * the full reasoning, including the observed failures that motivated the split.
 *
 * This wrapper only exists to keep the endpoint's import surface local; the operation
 * consumes the shared port through `../operation/data.ts` the same way.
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
