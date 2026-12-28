import { createDataPort } from './directus.ts';
import type { DataPort, RecordRow, SettingsRow } from './types.ts';

/**
 * The accountable `DataPort` the endpoint hands to the shared pipeline (S7, S2).
 *
 * These reads are privileged configuration, named here so they cannot be confused
 * with user data:
 *
 * - `pdf_settings` is administrator-owned (S3) and holds operational configuration —
 *   the Gotenberg URL, the timeout, the batch cap and the filename prefix. It is not
 *   user data and the requester never sees it. Reading it with the requester's
 *   accountability would force every editor and every non-admin flow to be granted
 *   read on it, so that path would either leak the instance's configuration to all of
 *   them or break for all of them (the observed `You don't have permission to access
 *   collection "pdf_settings"` when a content editor asked for a document, and the
 *   same refusal from a flow triggered by a non-admin user). It is therefore read as
 *   system.
 * - The collection's template assignment is the single configuration key
 *   `directus_collections.meta.pdf_studio_template_ref` (S1, S2). `directus_collections`
 *   is granted to app-access roles only, so a caller-scoped read broke every API-only
 *   caller that does hold template, theme and record permissions (and turned a record
 *   denial into a 500). The lookup is therefore read as system like `pdf_settings`,
 *   and it returns the assigned template id alone: no other collection metadata is
 *   read into a response, a diagnostic or a log line.
 * - A template's `pdf_password_field`, `pdf_watermark` and `pdf_password` (S4, S8) are read
 *   as system by `readTemplateById`, only after the requester has read that template, so a role's
 *   field permissions cannot drop protection or watermark.
 * - Everything else stays with the requester: records, templates, themes, the
 *   template logo and image files and the related items reached through `*.*` are read with the
 *   accountability the host resolved for the request or for the flow trigger, so a
 *   record, template, theme or logo that is not readable is still refused instead of
 *   silently rendered.
 *
 * The privileged settings values are only ever used to call the engine and to build a
 * filename; no diagnostic here or in `./diagnostics.ts` adds them to an error.
 */

/** What a composed port needs from the host context; it carries no accountability. */
export type DataContextLike = {
	services: unknown;
	database: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
	logger?: unknown;
};

export function createAccountableDataPort(context: DataContextLike, accountability: unknown): DataPort {
	// One schema lookup per call, shared by both ports, so the privileged read costs no
	// extra schema fetch.
	let overview: Promise<unknown> | null = null;
	const getSchema = (): Promise<unknown> => (overview ??= context.getSchema());

	const system = createDataPort({ ...context, getSchema, accountability: null });
	const requester = createDataPort({ ...context, getSchema, accountability });

	return {
		/** The privileged read: operational configuration, never user data. */
		readSettings(): Promise<SettingsRow | null> {
			return loadSettingsAsSystem(system);
		},
		/** The privileged configuration lookup: the assigned template id only (S2). */
		readCollectionTemplate: (collection) => system.readCollectionTemplate(collection),
		listTemplates: () => requester.listTemplates(),
		readTemplateById: (id) => requester.readTemplateById(id),
		readThemeById: (id) => requester.readThemeById(id),
		describeFields: (collection) => requester.describeFields(collection),
		firstRecordId: (collection) => requester.firstRecordId(collection),
		readLogoById: (id) => requester.readLogoById(id),
		readImageById: (id, size) => requester.readImageById(id, size),
		readChoices: (collection, paths, languages) => requester.readChoices(collection, paths, languages),
		readLanguages: (collection, key) => requester.readLanguages(collection, key),
		readTranslations: (collection, paths) => requester.readTranslations(collection, paths),
		readRecords: (collection, ids, reads): Promise<readonly (RecordRow | null)[]> =>
			requester.readRecords(collection, ids, reads),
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
