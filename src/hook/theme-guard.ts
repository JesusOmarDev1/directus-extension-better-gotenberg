import { ERROR_CODES, PdfStudioError } from '../shared/errors.ts';
import { isReady } from '../shared/readiness.ts';

/**
 * The friendly message layer for theme deletion (S2).
 *
 * The authoritative invariant is the `pdf_templates.theme → pdf_themes` foreign key
 * with `ON DELETE RESTRICT`: it holds for concurrent deletes, for SQL that never
 * passes through this process, and for permission bypasses that skip hooks. It answers
 * with a raw database error, though, which the API reports as a generic
 * `500 INTERNAL_SERVER_ERROR` that says nothing actionable.
 *
 * This filter therefore never *enforces* anything: before the delete reaches the
 * database it reads whether any template references a selected theme and, when one
 * does, refuses the whole request with `PDF_STUDIO_THEME_IN_USE`. The database remains
 * the guard; this is only the sentence the administrator gets instead of the 500.
 *
 * Two consequences of that division are deliberate:
 *
 * - A closed readiness gate refuses the delete without reading. Initialization has not
 *   vouched for the collections or verified the owned `RESTRICT` foreign key yet, so the
 *   preflight has nothing trustworthy to query and an upgraded instance could still carry
 *   the legacy `SET NULL` behavior. Failing closed keeps theme references intact until
 *   initialization succeeds; the database FK stays the invariant.
 * - A failed preflight read is an error, never a silent delete: skipping the check
 *   would turn a broken read into a raw database failure instead of a diagnosis.
 */

type ServiceOptions = { knex?: unknown; accountability?: unknown; schema?: unknown };

type ItemsApi = {
	readByQuery(query: unknown): Promise<unknown[]>;
};

type ServicesLike = {
	ItemsService: new (collection: string, options: ServiceOptions) => ItemsApi;
};

/** What the guard needs from the host context the hook receives. */
export type ThemeGuardContext = {
	services: unknown;
	database: unknown;
	getSchema(options?: { bypassCache?: boolean }): Promise<unknown>;
};

/** The host event surface, narrowed to what the guard registers. */
export type FilterRegistrar = {
	filter(event: string, handler: (payload: unknown) => Promise<unknown>): void;
};

const TEMPLATES = 'pdf_templates';
const THEMES = 'pdf_themes';

/** Both single and bulk deletes are emitted as the selected keys. */
export const THEME_DELETE_EVENT = `${THEMES}.items.delete`;

/** The refusal shown when the database would answer with a raw FK error. */
export class ThemeInUseError extends PdfStudioError {
	/**
	 * Directus's API error handler recognizes a `@directus/errors` error by duck typing:
	 * `name === 'DirectusError'` plus `code`, `status` and `extensions`. It is not a
	 * dependency of this bundle, so the shape is built here instead of imported. Any
	 * other thrown error becomes `500 INTERNAL_SERVER_ERROR`, whose message only reaches
	 * administrators; this one reaches every caller as 409 with the code below.
	 */
	override name = 'DirectusError';

	readonly status = ERROR_CODES.PDF_STUDIO_THEME_IN_USE.status;
	readonly extensions = {};

	constructor() {
		super(
			'PDF_STUDIO_THEME_IN_USE',
			'This theme is used by one or more PDF templates, so it cannot be deleted. Select another theme for those templates first.',
		);
	}
}

/** The refusal while initialization has not vouched for the foreign key (S10). */
class ThemeGuardNotReadyError extends PdfStudioError {
	override name = 'DirectusError';

	readonly status = ERROR_CODES.PDF_STUDIO_NOT_READY.status;
	readonly extensions = {};

	constructor() {
		super('PDF_STUDIO_NOT_READY', 'PDF Studio is not ready, so themes cannot be deleted yet. See the [pdf-studio] line in the Directus log.');
	}
}

/** The refusal the guard throws instead of a raw database foreign-key error. */
export function themeInUse(): ThemeInUseError {
	return new ThemeInUseError();
}

/** Registers the delete preflight on the theme collection. */
export function registerThemeDeleteGuard(events: FilterRegistrar, context: ThemeGuardContext): void {
	events.filter(THEME_DELETE_EVENT, (keys) => assertThemesUnreferenced(keys, context));
}

/**
 * Refuses the whole selection when any selected theme is referenced, which is what the
 * database `RESTRICT` would do; otherwise returns the payload so Directus deletes it.
 */
async function assertThemesUnreferenced(payload: unknown, context: ThemeGuardContext): Promise<unknown> {
	const keys = selectedKeys(payload);

	if (keys.length === 0) return payload;
	// Fail closed while the gate is closed: before initialization verifies the owned FK it
	// may still be the legacy SET NULL, so the delete must not reach the database.
	if (!isReady()) throw new ThemeGuardNotReadyError();
	if (await anyTemplateReferences(keys, context)) throw themeInUse();

	return payload;
}

/** `items.delete` carries an array of keys; a bare key is tolerated as a one-key delete. */
function selectedKeys(payload: unknown): readonly unknown[] {
	if (Array.isArray(payload)) return payload;
	if (payload === null || payload === undefined) return [];

	return [payload];
}

/**
 * One system-accountability read: whether any template references the selection.
 *
 * A single row answers the question the guard asks — the request is refused as a whole
 * — so the preflight stays cheap however many templates exist. The read is privileged
 * on purpose: deleting a theme is a schema/configuration action whose refusal must not
 * depend on whether the caller can read `pdf_templates`.
 */
async function anyTemplateReferences(
	keys: readonly unknown[],
	context: ThemeGuardContext,
): Promise<boolean> {
	const services = context.services as ServicesLike;
	const templates = new services.ItemsService(TEMPLATES, {
		knex: context.database,
		accountability: null,
		schema: await context.getSchema(),
	});
	const rows = await templates.readByQuery({
		filter: { theme: { _in: keys } },
		fields: ['theme'],
		limit: 1,
	});

	return rows.length > 0;
}
