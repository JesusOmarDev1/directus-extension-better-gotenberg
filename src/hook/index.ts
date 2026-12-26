import { defineHook } from '@directus/extensions-sdk';

import { markFailed } from '../shared/readiness.ts';
import { initializeSchema } from '../shared/schema/index.ts';
import { registerCollectionTemplateGuard } from './collection-template.ts';
import { registerThemeDeleteGuard } from './theme-guard.ts';

/**
 * Schema initialization runs from the hook rather than from a Studio module, so it
 * happens on startup and on extension reload. The readiness gate it produces is what
 * keeps the endpoint failing closed until the schema matches, and a failure is
 * recorded there instead of interrupting the Directus start.
 *
 * The theme delete guard is registered here too, but it never enforces the invariant:
 * the database FK uses `RESTRICT` and stays authoritative for concurrent deletes and
 * bypasses. The filter only replaces the raw `500 INTERNAL_SERVER_ERROR` that the FK
 * produces with an actionable `PDF_STUDIO_THEME_IN_USE` refusal (S2).
 */
export default defineHook(({ init, filter }, context) => {
	registerThemeDeleteGuard({ filter }, context);
	registerCollectionTemplateGuard({ filter });

	init('app.after', async () => {
		try {
			await initializeSchema(context);
		} catch (error) {
			// `initializeSchema` records its own failures; this guard only covers a
			// defect in the bundle itself, which must not take the process down either.
			const detail = error instanceof Error ? error.message : String(error);

			markFailed(detail);
			context.logger.error(`[pdf-studio] schema initialization failed unexpectedly: ${detail}`);
		}
	});
});
