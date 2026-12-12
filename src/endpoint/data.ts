import { createDataPort } from '../generate/directus.ts';
import type { DataPort, RecordRow, SettingsRow } from '../generate/types.ts';

/**
 * The `DataPort` the endpoint hands to the shared pipeline.
 *
 * Exactly one read is privileged, and it is named here so it cannot be confused with
 * the rest:
 *
 * - `pdf_settings` is administrator-owned (S3) and holds operational configuration —
 *   the Gotenberg URL, the timeout, the batch cap and the filename prefix. It is not
 *   user data and the requester never sees it. Reading it with the requester's
 *   accountability would force every editor to be granted read on it, so the editor
 *   path would either leak the instance's configuration to all editors or break for
 *   every one of them (the observed `You don't have permission to access collection
 *   "pdf_settings"` when a content editor asked for a document). It is therefore read
 *   as system.
 * - Everything else stays with the requester: records, templates, themes and the
 *   related items reached through `*.*` are read with the accountability Directus
 *   resolved for the request, so a record, template or theme that is not readable is
 *   still refused instead of silently rendered.
 *
 * The privileged values are only ever used to call the engine and to build a
 * filename; no diagnostic here adds them to a response.
 */

export type DataContextLike = {
	services: unknown;
	database: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
};

export function endpointDataPort(context: DataContextLike, accountability: unknown): DataPort {
	// One schema lookup per request, shared by both ports, so the privileged read
	// costs no extra schema fetch.
	let overview: Promise<unknown> | null = null;
	const getSchema = (): Promise<unknown> => (overview ??= context.getSchema());

	const system = createDataPort({ ...context, getSchema, accountability: null });
	const requester = createDataPort({ ...context, getSchema, accountability });

	return {
		/** The one privileged read: operational configuration, never user data. */
		readSettings(): Promise<SettingsRow | null> {
			return loadSettingsAsSystem(system);
		},
		readTemplateById: (id) => requester.readTemplateById(id),
		readTemplatesForCollection: (collection) => requester.readTemplatesForCollection(collection),
		readThemeById: (id) => requester.readThemeById(id),
		readRecords: (collection, ids): Promise<readonly (RecordRow | null)[]> =>
			requester.readRecords(collection, ids),
	};
}

/**
 * Reads `pdf_settings` with system accountability.
 *
 * Kept as its own function so the privileged read is one line to find, review and
 * test, and so nothing else can accidentally be routed through it.
 */
export function loadSettingsAsSystem(system: Pick<DataPort, 'readSettings'>): Promise<SettingsRow | null> {
	return system.readSettings();
}
